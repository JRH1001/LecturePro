import { FileSystemAdapter, Notice, Plugin, getLanguage } from "obsidian";
import { ExportModal, PickModal } from "./modals";
import { AiHook, Exporter } from "./exporter";
import { ActivityHub } from "./activity-modal";
import { LectureSettings } from "./settings-tab";
import { AI_KEY_ID, KEY_ID, PASS_ID } from "./secrets";
import { Candidate, ZoteroClient } from "./zotero";
import { AiError, makeChat, makeGenerate } from "./ai/providers";
import { obsidianHttp } from "./ai/http";
import { LocalT5, T5Spec, defaultPython } from "./ai/local-t5";
import { Cache } from "./ai/rewrite";
import { ExportCancelled } from "./ai/review";
import { loadAi } from "./ai/types";
import { parseTerms } from "./math";
import { Conn, DEFAULT_SETTINGS, Settings, loadExport, migrateRoles, toAnn } from "./core";
import { resolveLang, setLang, t } from "./i18n";
import { Job } from "./sections";
import { PdfFile } from "./pdf";
import t5ServerPy from "../tools/t5_server.py";

const notifyError = (e: any) => new Notice(String(e?.message ?? e), 10000);

export default class LecturePro extends Plugin {
	settings!: Settings;
	client = new ZoteroClient(() => this.conn());
	localT5 = new LocalT5(obsidianHttp); // supervises tools/t5_server.py (desktop only)
	readonly hub = new ActivityHub(this.app); // activity center: live AI run, history
	private aiCache: Cache = new Map(); // rewritten passages of this session (re-exports are instant)

	async onload() {
		await this.loadSettings();
		this.addRibbonIcon("graduation-cap", t("command"), () => this.start());
		this.addCommand({ id: "import", name: t("command"), callback: () => this.start() });
		this.addCommand({ id: "activity", name: t("cmdActivity"), callback: () => this.hub.show() });
		this.addSettingTab(new LectureSettings(this.app, this));
	}

	onunload() {
		this.localT5.stop();
	}

	save() {
		return this.saveData(this.settings);
	}

	/** Switches the UI/note language ("auto" follows Obsidian's language). */
	applyLanguage(pref: Settings["language"]) {
		setLang(resolveLang(pref, getLanguage()));
	}

	/** Settings plus secrets from the SecretStorage (for the Zotero client). */
	conn(): Conn {
		const secrets = this.app.secretStorage;
		return {
			...this.settings,
			apiKey: secrets.getSecret(KEY_ID) ?? "",
			davPass: secrets.getSecret(PASS_ID) ?? "",
			aiKey: secrets.getSecret(AI_KEY_ID) ?? "",
		};
	}

	private async loadSettings() {
		const saved = (await this.loadData()) ?? {};
		this.applyLanguage(saved.language ?? DEFAULT_SETTINGS.language);
		this.settings = {
			...DEFAULT_SETTINGS,
			...saved,
			tags: saved.tags ?? t("defaultTags"), // localized defaults apply on first start only
			folder: saved.folder ?? t("defaultFolder"),
			roles: migrateRoles(saved.roles), // upgrade the legacy mapping (magenta = title) to the current default
			export: loadExport(saved.export),
			ai: loadAi(saved.ai),
		};
		// Migration: move the API key from data.json into the secure storage
		if (saved.apiKey) this.app.secretStorage.setSecret(KEY_ID, saved.apiKey);
		delete (this.settings as Partial<Record<"apiKey", string>>).apiKey;
		await this.save();
	}

	/** Flow: pick a lecture → export dialog → write notes. */
	async start() {
		try {
			const items = await this.client.recentPdfs();
			if (!items.length) return void new Notice(t("noMarkings"));
			new PickModal(this.app, items, (c) => this.openExportDialog(c)).open();
		} catch (e) {
			notifyError(e);
		}
	}

	private async openExportDialog(c: Candidate) {
		try {
			const anns = (await this.client.annotationsOf(c.key)).map(toAnn);
			if (!anns.length) return void new Notice(t("noAnnsInPdf"));
			new ExportModal(
				this.app,
				this.settings,
				() => void this.save(),
				c,
				anns,
				() => this.client.pdfBytes(c.key),
				(jobs, pdf) => this.export(c, jobs, pdf)
			).open();
		} catch (e) {
			notifyError(e);
		}
	}

	/** t5_server.py is bundled in main.js and written next to it, so a plain plugin install needs no extra files. */
	private writeServerScript(): string {
		const adapter = this.app.vault.adapter;
		if (!(adapter instanceof FileSystemAdapter) || !this.manifest.dir) throw new Error(t("t5Desktop"));
		// eslint-disable-next-line @typescript-eslint/no-var-requires
		const [fs, path] = [require("fs") as typeof import("fs"), require("path") as typeof import("path")];
		const file = path.join(adapter.getBasePath(), this.manifest.dir, "t5_server.py");
		if (!fs.existsSync(file) || fs.readFileSync(file, "utf8") !== t5ServerPy) fs.writeFileSync(file, t5ServerPy, "utf8");
		return file;
	}

	/** Local T5 server settings, or undefined when the URL points to another machine (that server is the user's own business). */
	private t5Spec(): T5Spec | undefined {
		const { ai } = this.settings;
		const url = new URL(ai.urls.t5local);
		if (!["127.0.0.1", "localhost"].includes(url.hostname)) return undefined;
		return { python: ai.python.trim() || defaultPython(), model: ai.models.t5local.trim(), port: Number(url.port) || 80, script: this.writeServerScript() };
	}

	/** Starts (or reuses, or restarts for another model) the local T5 server. Throws a readable error. */
	async startLocalServer(onStatus?: (message: string) => void) {
		const spec = this.t5Spec();
		if (spec) await this.localT5.ensure(spec, onStatus);
	}

	/** Before an AI step: with the local T5 provider make sure its server is up (or, with auto-start off, already running). */
	async prepareAi(onStatus?: (message: string) => void) {
		if (this.settings.ai.provider !== "t5local") return;
		if (this.settings.ai.autoStart) return this.startLocalServer(onStatus);
		const spec = this.t5Spec();
		if (spec) await this.localT5.requireRunning(spec);
	}

	/** AI step for this export, or undefined when it is off or not configured (then the originals are exported). */
	private aiHook(): AiHook | undefined {
		const { ai } = this.settings;
		// LaTeX needs a chat model; the T5 models only paraphrase German/English text
		const chat = ai.provider !== "t5" && ai.provider !== "t5local";
		const rewrite = this.settings.export.aiRewrite;
		const paragraphMode = rewrite && ai.mode === "paragraphs";
		const math = this.settings.export.aiMath && chat;
		if (!rewrite && !math) return undefined;
		try {
			const conn = { ai, apiKey: this.conn().aiKey };
			const generate = paragraphMode ? async () => "" : makeGenerate(conn, obsidianHttp);
			const paragraphs = paragraphMode ? { chat: makeChat(conn, obsidianHttp), settings: ai.paragraph } : undefined; // throws for T5: those models cannot write paragraphs
			const options = { style: ai.style, targets: ai.targets, minWords: ai.minWords, concurrency: ai.concurrency, rewrite, math, terms: parseTerms(this.settings.export.mathTerms) };
			const prepare = ai.provider === "t5local" ? (onStatus: (m: string) => void) => this.prepareAi(onStatus) : undefined;
			const { aiReview, activityLive } = this.settings.export;
			const review = aiReview ? (req: Parameters<ActivityHub["review"]>[0]) => this.hub.review(req) : undefined;
			// paragraphs always run in the activity center: that is where their steps, findings and sources are shown
			const live = activityLive || paragraphs ? (run: Parameters<ActivityHub["live"]>[0], regenerate: Parameters<ActivityHub["live"]>[1]) => this.hub.live(run, regenerate, aiReview) : undefined;
			return { generate, options, cache: this.aiCache, prepare, review, live, paragraphs, model: `${ai.provider} · ${ai.models[ai.provider]}` };
		} catch (e) {
			if (!(e instanceof AiError)) throw e;
			new Notice(t("aiFailed", e.message), 10000);
			return undefined;
		}
	}

	private async export(c: Candidate, jobs: Job[], pdf?: PdfFile) {
		try {
			const files = await new Exporter(this.app, this.settings, this.client, this.aiHook()).run(c, jobs, pdf);
			if (!files.length) return void new Notice(t("nothingUsable"));
			if (this.settings.export.open) await this.app.workspace.getLeaf(false).openFile(files[0]);
			const folder = this.settings.folder.replace(/^\/+|\/+$/g, "") || "/";
			new Notice(files.length === 1 ? t("noteCreated", files[0].basename) : t("notesCreated", files.length, folder));
		} catch (e) {
			if (e instanceof ExportCancelled) return void new Notice(t("revCancelled"));
			notifyError(e);
		}
	}
}
