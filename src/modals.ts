import { App, FuzzySuggestModal, Modal, Notice, Setting } from "obsidian";
import { PdfFile } from "./pdf";
import { Candidate } from "./zotero";
import { Ann, ExportOptions, Settings, fmtDate } from "./core";
import { Key, pageRange, t } from "./i18n";
import {
	Job,
	OutlineItem,
	Section,
	chaptersFromOutline,
	filterAnns,
	formatRanges,
	makeSection,
	maxOutlineLevel,
	parsePageRange,
	sectionsByTitle,
	titlesOf,
} from "./sections";

/** Pick the lecture (most recently edited first). */
export class PickModal extends FuzzySuggestModal<Candidate> {
	constructor(app: App, private items: Candidate[], private onPick: (c: Candidate) => void) {
		super(app);
		this.setPlaceholder(t("pickPlaceholder"));
	}
	getItems() {
		return this.items;
	}
	getItemText(c: Candidate) {
		const date = c.last ? `  ·  ${fmtDate(c.last)}` : "";
		return `${c.parentTitle ?? c.title}${c.parentTitle && c.title ? " – " + c.title : ""}${date}`;
	}
	onChooseItem(c: Candidate) {
		this.onPick(c);
	}
}

/** Image resolution = pixels per PDF point (1 pt = 1/72 inch, so dpi = 72 × factor). */
const IMAGE_QUALITY: [number, Key][] = [
	[2, "qLow"],
	[3, "qStandard"],
	[4, "qHigh"],
	[6, "qMax"],
];

const HINT = "setting-item-description";

/**
 * Export dialog. Enter = create right away with the defaults ("Everything" -> one note).
 * "Advanced -> Scope" decides what is created:
 *   Everything = one note · Pages = one note · Sections = one note per ticked section.
 */
export class ExportModal extends Modal {
	private mode: "all" | "pages" | "sections" = "all";
	private source: "titles" | "toc";
	private pagesInput = "";
	private level = 1;
	private outline: OutlineItem[] = [];
	private numPages = 0;
	private tocState: "idle" | "loading" | "done" = "idle";
	private tocNote = "";
	private pdf?: PdfFile;
	private sections: Section[] = [];
	private selected = new Set<number>();
	private readonly titles: string[];
	private readonly titleSections: Section[];
	private scopeEl!: HTMLElement;

	constructor(
		app: App,
		private settings: Settings,
		private save: () => void,
		private c: Candidate,
		private anns: Ann[],
		private loadPdf: () => Promise<ArrayBuffer>,
		private onGo: (jobs: Job[], pdf?: PdfFile) => void
	) {
		super(app);
		const roles = settings.roles;
		this.titles = titlesOf(anns, roles);
		this.titleSections = sectionsByTitle(anns, roles, t("preamble", c.parentTitle ?? c.title))
			.map((x) => makeSection(x.title, x.anns, roles))
			.filter((x) => x.count > 0 || this.titles.includes(x.title)); // hide an empty preamble
		this.source = this.titles.length ? "titles" : "toc";
	}

	// ---------- layout ----------

	onOpen() {
		const el = this.contentEl;
		el.empty();
		this.renderHeader(el);
		const details = el.createEl("details");
		details.createEl("summary", { text: t("advanced") });
		const box = details.createDiv();
		this.renderScopePicker(box);
		this.scopeEl = box.createDiv();
		this.renderOptions(box);

		const buttons = el.createDiv({ attr: { style: "display:flex;gap:.5em;justify-content:flex-end;margin-top:1em" } });
		buttons.createEl("button", { text: t("cancel") }).onclick = () => this.close();
		const go = buttons.createEl("button", { text: t("create"), cls: "mod-cta" });
		go.onclick = () => this.submit();
		go.focus();
	}

	onClose() {
		this.pdf?.destroy();
		this.pdf = undefined;
	}

	private renderHeader(el: HTMLElement) {
		const pages = this.anns.map((a) => a.pageIndex + 1);
		const titles = this.titles;
		el.createEl("h3", { text: this.c.parentTitle ?? this.c.title });
		el.createEl("p", { text: t("headerStats", this.anns.length, Math.min(...pages), Math.max(...pages)), cls: HINT });
		el.createEl("p", {
			cls: HINT,
			text:
				titles.length === 0
					? t("titleNone")
					: titles.length === 1
					? t("titleOne", titles[0])
					: t("titleMany", titles.length, `${titles.slice(0, 3).join(" · ")}${titles.length > 3 ? " …" : ""}`),
		});
	}

	private renderScopePicker(box: HTMLElement) {
		new Setting(box)
			.setName(t("scopeName"))
			.setDesc(t("scopeDesc"))
			.addDropdown((d) =>
				d
					.addOption("all", t("scopeAll"))
					.addOption("pages", t("scopePages"))
					.addOption("sections", t("scopeSections"))
					.setValue(this.mode)
					.onChange((v) => {
						this.mode = v as typeof this.mode;
						if (this.mode === "sections") this.enterSections();
						else this.renderScope();
					})
			);
	}

	private renderOptions(box: HTMLElement) {
		const o = this.settings.export;
		const toggle = (name: Key, desc: Key, key: "images" | "footer" | "zoteroTags" | "open" | "aiRewrite" | "aiReview" | "splitBullets" | "latex" | "aiMath" | "activityLive") =>
			new Setting(box).setName(t(name)).setDesc(t(desc)).addToggle((tg) => tg.setValue(o[key]).onChange((v) => ((o[key] = v), this.save())));

		toggle("optSplit", "optSplitDesc", "splitBullets");
		toggle("optLatex", "optLatexDesc", "latex");
		toggle("optAiMath", "optAiMathDesc", "aiMath");
		toggle("optAi", "optAiDesc", "aiRewrite");
		toggle("optActLive", "optActLiveDesc", "activityLive");
		new Setting(box).setName(t("optAiStyle")).addDropdown((d) =>
			d
				.addOption("bullet", t("styleBullet"))
				.addOption("sentence", t("styleSentence"))
				.setValue(this.settings.ai.style)
				.onChange((v) => ((this.settings.ai.style = v as Settings["ai"]["style"]), this.save()))
		);
		new Setting(box).setName(t("optAiMode")).setDesc(t("modeDesc")).addDropdown((d) =>
			d
				.addOption("bullets", t("modeBullets"))
				.addOption("paragraphs", t("modeParagraphs"))
				.setValue(this.settings.ai.mode)
				.onChange((v) => ((this.settings.ai.mode = v as Settings["ai"]["mode"]), this.save()))
		);
		new Setting(box).setName(t("paraFormat")).setDesc(t("paraFormatDesc")).addDropdown((d) =>
			d
				.addOption("bullets", t("paraFormatBullets"))
				.addOption("prose", t("paraFormatProse"))
				.setValue(this.settings.ai.paragraph.format)
				.onChange((v) => ((this.settings.ai.paragraph.format = v as Settings["ai"]["paragraph"]["format"]), this.save()))
		);
		toggle("optAiReview", "optAiReviewDesc", "aiReview");
		toggle("optImages", "optImagesDesc", "images");
		new Setting(box)
			.setName(t("optQuality"))
			.setDesc(t("optQualityDesc"))
			.addDropdown((d) => {
				for (const [scale, label] of IMAGE_QUALITY) d.addOption(String(scale), t(label));
				d.setValue(String(o.imageScale)).onChange((v) => ((o.imageScale = Number(v)), this.save()));
			});
		new Setting(box)
			.setName(t("optPageLinks"))
			.setDesc(t("optPageLinksDesc"))
			.addDropdown((d) =>
				d
					.addOption("off", t("plOff"))
					.addOption("headings", t("plHeadings"))
					.addOption("all", t("plAll"))
					.setValue(o.pageLinks)
					.onChange((v) => ((o.pageLinks = v as ExportOptions["pageLinks"]), this.save()))
			);
		toggle("optFooter", "optFooterDesc", "footer");
		toggle("optTags", "optTagsDesc", "zoteroTags");
		new Setting(box).setName(t("optFolder")).addText((tx) =>
			tx.setValue(this.settings.folder).onChange((v) => ((this.settings.folder = v), this.save()))
		);
		toggle("optOpen", "optOpenDesc", "open");
	}

	// ---------- scope: pages / sections ----------

	private renderScope() {
		const el = this.scopeEl;
		el.empty();
		if (this.mode === "pages")
			new Setting(el)
				.setName(t("pagesName"))
				.setDesc(t("pagesDesc"))
				.addText((tx) => tx.setPlaceholder("1-5, 8, 12-").setValue(this.pagesInput).onChange((v) => (this.pagesInput = v)));
		else if (this.mode === "sections") this.renderSections(el);
	}

	private renderSections(el: HTMLElement) {
		if (this.titles.length)
			new Setting(el).setName(t("sectionsFrom")).addDropdown((d) =>
				d
					.addOption("titles", t("srcTitles", this.titles.length))
					.addOption("toc", t("srcToc"))
					.setValue(this.source)
					.onChange((v) => {
						this.source = v as typeof this.source;
						this.enterSections();
					})
			);
		if (this.source === "toc") {
			if (this.tocState !== "done") return void el.createDiv({ text: t("tocLoading"), cls: HINT });
			this.renderLevelPicker(el);
			if (this.tocNote) el.createDiv({ text: this.tocNote, cls: HINT });
		}
		if (!this.sections.length) return void el.createDiv({ text: t("noSections"), cls: HINT });
		this.renderSectionList(el);
	}

	private renderLevelPicker(el: HTMLElement) {
		const max = Math.min(maxOutlineLevel(this.outline), 3);
		if (max <= 1) return;
		new Setting(el).setName(t("levelName")).setDesc(t("levelDesc")).addDropdown((d) => {
			for (let i = 1; i <= max; i++) d.addOption(String(i), t("levelN", i));
			d.setValue(String(this.level)).onChange((v) => {
				this.level = Number(v);
				this.computeSections();
				this.renderScope();
			});
		});
	}

	private renderSectionList(el: HTMLElement) {
		const bar = el.createDiv({ attr: { style: "display:flex;gap:.5em;margin:.4em 0" } });
		bar.createEl("button", { text: t("all") }).onclick = () => {
			this.sections.forEach((x, i) => x.count && this.selected.add(i));
			this.renderScope();
		};
		bar.createEl("button", { text: t("none") }).onclick = () => {
			this.selected.clear();
			this.renderScope();
		};
		const list = el.createDiv({
			attr: { style: "max-height:220px;overflow:auto;border:1px solid var(--background-modifier-border);border-radius:6px;padding:.3em .6em" },
		});
		this.sections.forEach((sec, i) => {
			const row = list.createEl("label", { attr: { style: `display:flex;gap:.5em;align-items:baseline;padding:.15em 0;${sec.count ? "" : "opacity:.5"}` } });
			const cb = row.createEl("input", { type: "checkbox" });
			cb.checked = this.selected.has(i);
			cb.disabled = !sec.count;
			cb.onchange = () => (cb.checked ? this.selected.add(i) : this.selected.delete(i));
			row.createSpan({ text: sec.title });
			row.createSpan({ text: t("sectionMeta", sec.label, sec.count), cls: HINT, attr: { style: "margin-left:auto;white-space:nowrap" } });
		});
	}

	/** On switching to "Sections" or changing the source: build the list (the table of contents loads the PDF). */
	private enterSections() {
		if (this.source === "toc" && this.tocState === "idle") void this.loadToc();
		else this.computeSections();
		this.renderScope();
	}

	private computeSections() {
		const roles = this.settings.roles;
		this.sections =
			this.source === "titles"
				? this.titleSections
				: chaptersFromOutline(this.outline, this.level, this.numPages).map((ch) =>
						makeSection(ch.title, filterAnns(this.anns, [ch]), roles, pageRange(ch.from + 1, ch.to + 1))
				  );
		// Preselect nothing – unless exactly one section has content.
		const withContent = this.sections.flatMap((x, i) => (x.count ? [i] : []));
		this.selected = new Set(withContent.length === 1 ? withContent : []);
	}

	private async loadToc() {
		this.tocState = "loading";
		this.renderScope();
		try {
			this.pdf = new PdfFile(await this.loadPdf());
			await this.pdf.open();
			this.numPages = this.pdf.numPages;
			this.outline = await this.pdf.outline();
			this.tocNote = this.outline.length ? "" : t("tocNone");
		} catch (e: any) {
			this.tocNote = t("tocFailed", e.message ?? e);
		}
		this.computeSections();
		this.tocState = "done";
		this.renderScope();
	}

	// ---------- create ----------

	private submit() {
		let jobs: Job[] = [{ anns: this.anns }];
		if (this.mode === "pages") {
			const ranges = parsePageRange(this.pagesInput);
			if (!ranges) return void new Notice(t("badPages"));
			jobs = [{ anns: filterAnns(this.anns, ranges), suffix: formatRanges(ranges) }];
		} else if (this.mode === "sections") {
			const picked = [...this.selected].sort((a, b) => a - b).map((i) => this.sections[i]);
			if (!picked.length) return void new Notice(t("pickOne"));
			jobs = picked.map((x) => ({ anns: x.anns, title: x.title }));
		}
		const pdf = this.pdf;
		this.pdf = undefined; // ownership passes to the exporter
		this.close();
		this.onGo(jobs, pdf);
	}
}

/** Pick a model name from a fetched list (Ollama tags / OpenAI-style model list). */
export class ModelPickModal extends FuzzySuggestModal<string> {
	constructor(app: App, private models: string[], private onPick: (m: string) => void) {
		super(app);
		this.setPlaceholder(t("aiBrowsePlaceholder"));
	}
	getItems() {
		return this.models;
	}
	getItemText(m: string) {
		return m;
	}
	onChooseItem(m: string) {
		this.onPick(m);
	}
}
