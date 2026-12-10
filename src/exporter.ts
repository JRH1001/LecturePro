import { App, Notice, TFile } from "obsidian";
import { PdfFile } from "./pdf";
import { Candidate, ZoteroClient } from "./zotero";
import { Built, Settings, buildNodes, renderNote, safeName } from "./core";
import { latexNodes, parseTerms } from "./math";
import { t } from "./i18n";
import { ReviewOutcome, ReviewRequest, reviewRewritten } from "./ai/review";
import { liveRewrite } from "./ai/live";
import { countParagraphs } from "./ai/paragraphs";
import type { ParagraphSettings } from "./ai/paragraph-types";
import type { Chat } from "./ai/providers";
import type { ActivityRun } from "./activity";
import { Cache, Generate, RewriteOptions, countItems, rewriteNodes } from "./ai/rewrite";
import { Job, titlesOf } from "./sections";

/** Opens the PDF at most once (only when images are needed) and reports a failure only once. */
class LazyPdf {
	private failed = false;
	constructor(private load: () => Promise<ArrayBuffer>, private pdf?: PdfFile) {}

	async get(): Promise<PdfFile | undefined> {
		if (this.pdf || this.failed) return this.pdf;
		try {
			this.pdf = new PdfFile(await this.load());
			await this.pdf.open();
		} catch (e: any) {
			this.failed = true;
			this.pdf = undefined;
			new Notice(t("imagesFailed", e.message ?? e), 8000);
		}
		return this.pdf;
	}

	destroy() {
		this.pdf?.destroy();
	}
}

/** Optional AI rewriting step of an export. */
export interface AiHook {
	generate: Generate;
	options: RewriteOptions;
	cache: Cache;
	/** Runs before the first request, e.g. starts the local T5 server; a failure falls back to the originals. */
	prepare?: (onStatus: (message: string) => void) => Promise<void>;
	/** Shows the original next to the rewritten text before saving. Undefined = save the rewritten text directly. */
	review?: (request: ReviewRequest) => Promise<ReviewOutcome>;
	/** Activity center: shows the run live and lets the user edit results while the rest is still running. Replaces the progress notice and `review`. */
	live?: (run: ActivityRun, regenerate: ReviewRequest["regenerate"]) => Promise<ReviewOutcome>;
	/** Shown in the activity center, e.g. "ollama · gemma4:12b". */
	model?: string;
	/** Paragraph mode (needs `live`): sections are written as continuous text instead of rewriting every bullet. */
	paragraphs?: { chat: Chat; settings: ParagraphSettings };
}

/** Writes the notes (and images) of an export into the vault. */
export class Exporter {
	constructor(private app: App, private settings: Settings, private client: ZoteroClient, private ai?: AiHook) {}

	/** `pdf`: PDF already opened by the dialog (e.g. for the table of contents); released here. */
	async run(c: Candidate, jobs: Job[], pdf?: PdfFile): Promise<TFile[]> {
		const source = new LazyPdf(() => this.client.pdfBytes(c.key), pdf);
		const files: TFile[] = [];
		try {
			for (const job of jobs) {
				let built = buildNodes(job.anns, this.settings.roles, { splitBullets: this.settings.export.splitBullets });
				if (!built.nodes.length) continue;
				// formulas first (rule based, instant): the AI only gets what is left
				if (this.settings.export.latex) built = { ...built, nodes: latexNodes(built.nodes, parseTerms(this.settings.export.mathTerms)) };
				const title = safeName(this.noteName(c, job));
				if (this.ai) built = { ...built, nodes: await this.rewriteAndReview(built.nodes, title, this.ai) };
				const path = await this.freePath(title);
				const images = this.settings.export.images ? await this.saveImages(built, title, path, source) : new Map<string, string>();
				files.push(await this.app.vault.create(path, this.markdown(c, built, images)));
			}
		} finally {
			source.destroy();
		}
		return files;
	}

	/** Rewrite, then let the user compare, edit, "write again" or discard before anything is saved. */
	private async rewriteAndReview(nodes: Built["nodes"], title: string, ai: AiHook): Promise<Built["nodes"]> {
		if (ai.live) {
			const work = ai.paragraphs ? countParagraphs(nodes, ai.options, ai.paragraphs.settings) : countItems(nodes, ai.options);
			if (!work) return nodes;
			return liveRewrite(nodes, title, { generate: ai.generate, options: ai.options, cache: ai.cache, prepare: ai.prepare, show: ai.live, info: { model: ai.model }, paragraphs: ai.paragraphs });
		}
		return reviewRewritten(await this.rewrite(nodes, ai), title, ai);
	}

	/** AI rewriting of one note's bullets/headings; on failure the originals are exported. */
	private async rewrite(nodes: Built["nodes"], ai: AiHook): Promise<Built["nodes"]> {
		if (!countItems(nodes, ai.options)) return nodes; // nothing for the model: no progress notice, no server start
		const notice = new Notice(t("aiProgress", 0, "…"), 0);
		try {
			await ai.prepare?.((message) => notice.setMessage(message));
			const { nodes: out, stats } = await rewriteNodes(nodes, ai.generate, ai.options, ai.cache, (done, total) =>
				notice.setMessage(t("aiProgress", done, total))
			);
			if (stats.total) new Notice(t("aiDone", stats.rewritten, stats.kept, stats.failed), 6000);
			return out;
		} catch (e: any) {
			new Notice(t("aiFailed", e.message ?? e), 10000);
			return nodes;
		} finally {
			notice.hide();
		}
	}

	/** Name: section title > the only title highlight (h0) > PDF name (+ suffix). */
	private noteName(c: Candidate, job: Job): string {
		const fallback = c.parentTitle ?? c.title;
		const titles = titlesOf(job.anns, this.settings.roles);
		return job.title ?? (titles.length === 1 ? titles[0] : undefined) ?? (job.suffix ? `${fallback} (${job.suffix})` : fallback);
	}

	/** Target path in the target folder; an existing note gets a number (never overwritten). */
	private async freePath(title: string): Promise<string> {
		const { vault } = this.app;
		const folder = this.settings.folder.replace(/^\/+|\/+$/g, "");
		if (folder && !vault.getAbstractFileByPath(folder)) await vault.createFolder(folder);
		const dir = folder ? folder + "/" : "";
		let path = `${dir}${title}.md`;
		for (let i = 2; vault.getAbstractFileByPath(path); i++) path = `${dir}${title} ${i}.md`;
		return path;
	}

	/** Crops the image annotations from the PDF; returns annotation key -> embed link. */
	private async saveImages(built: Built, title: string, notePath: string, source: LazyPdf): Promise<Map<string, string>> {
		const links = new Map<string, string>();
		const images = built.nodes.flatMap((n) => (n.t === "image" && n.rect ? [n] : []));
		const pdf = images.length ? await source.get() : undefined;
		if (!pdf) return links;
		// all crops at once (pages in parallel, crops of one page share the parsed page); then name and save them in note order
		const crops = await pdf.cropMany(images.map((im) => ({ pageIndex: im.pageIndex, rect: im.rect! })), this.settings.export.imageScale);
		let n = 0;
		for (const [k, im] of images.entries()) {
			const png = crops[k];
			if (png instanceof Error) {
				console.error("Lecture Pro: image", png);
				continue;
			}
			try {
				const path = await this.app.fileManager.getAvailablePathForAttachment(`${title} S${im.pageIndex + 1}-${++n}.png`, notePath);
				links.set(im.key, `![[${(await this.app.vault.createBinary(path, png)).name}]]`);
			} catch (e) {
				console.error("Lecture Pro: image", e);
			}
		}
		return links;
	}

	private markdown(c: Candidate, built: Built, images: Map<string, string>): string {
		const o = this.settings.export;
		return renderNote(
			built,
			{
				tags: [...this.settings.tags.split(/\s+/), ...(o.zoteroTags ? c.tags : [])],
				attachmentKey: c.key,
				sourceLabel: c.title,
				footer: o.footer,
				pageLinks: o.pageLinks,
				keepOriginal: this.settings.ai.keepOriginal,
				paragraphSources: this.settings.ai.paragraph.sources,
			},
			images
		);
	}
}
