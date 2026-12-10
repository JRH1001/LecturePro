// Activity center: shows what the AI is doing (phase, time, progress), lists results as soon as they are ready and lets the
// user edit them by hand while the rest is still running. The same dialog is the review at the end. Logic: activity.ts.
import { App, Modal, Notice } from "obsidian";
import { ActivityEvent, ActivityRow, ActivityRun, HistoryEntry, formatDuration, historyEntry } from "./activity";
import type { Flag } from "./ai/ground";
import { ReviewItem, ReviewOutcome, ReviewRequest } from "./ai/review";
import { diffWords } from "./diff";
import { Key, t } from "./i18n";

const KIND: Record<ReviewItem["kind"], Key> = {
	heading: "kindHeading",
	fact: "kindFact",
	bold: "kindBold",
	definition: "kindDefinition",
	example: "kindExample",
	question: "kindQuestion",
	comment: "kindComment",
	note: "kindNote",
	paragraph: "kindParagraph",
};

const STAGE: Record<string, Key> = { plan: "actStagePlan", write: "actStageWrite", verify: "actStageVerify", revise: "actStageRevise" };

/** One finding of the fidelity checks as a sentence for the user. */
function flagText(f: Flag): string {
	switch (f.kind) {
		case "number":
			return t("flagNumber", f.text);
		case "formula":
			return t("flagFormula", f.text);
		case "novel":
			return f.hard ? t("flagNovelAll", f.detail ?? "", f.text) : t("flagNovel", f.text, f.detail ?? "");
		case "unsupported":
			return t("flagUnsupported", f.text, f.detail ? ` – ${f.detail}` : "");
		case "missing":
			return t("flagMissing", f.text);
		case "verbose":
			return t("flagVerbose", f.text);
	}
}

// Removed words: tinted + struck through; added words: tinted + bold. Translucent, so it works in light and dark themes.
const REMOVED = "background:rgba(255,90,90,.28);border-radius:3px;text-decoration:line-through";
const ADDED = "background:rgba(70,200,120,.30);border-radius:3px;font-weight:600";
const GRID = "display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:.4em .8em";
const CELL = "padding:.4em .6em;border-radius:6px;background:var(--background-secondary);white-space:pre-wrap";
const DIM = "opacity:.55";
const HINT = "setting-item-description";
const HISTORY_SIZE = 15;

interface Session {
	run: ActivityRun;
	regenerate: ReviewRequest["regenerate"];
	confirm: boolean; // wait for the user's decision at the end; false = close by itself when the run is complete
	resolve: (outcome: ReviewOutcome) => void;
	resolved: boolean;
}

/** A used paragraph with findings (unbacked sentences, dropped bullets ...): the user should look at it before it is saved. */
const hasWarnings = (run: ActivityRun) => run.rows.some((r) => r.state === "done" && r.accepted && r.flags.length > 0);

/** Keeps the current run, the history of this session and the dialog (which can be minimized and opened again). */
export class ActivityHub {
	readonly history: HistoryEntry[] = [];
	session?: Session;
	private modal?: ActivityModal;
	private mini?: { notice: Notice; timer: number };

	constructor(private app: App) {}

	/** A live run: opens the center; resolves with the user's decision (or, without confirmation, when the run is complete). */
	live(run: ActivityRun, regenerate: ReviewRequest["regenerate"], confirm: boolean): Promise<ReviewOutcome> {
		return new Promise((resolve) => {
			const session: Session = { run, regenerate, confirm, resolve, resolved: false };
			this.session = session;
			const off = run.subscribe((e: ActivityEvent) => {
				if (e.type === "closed") {
					off();
					this.history.unshift(historyEntry(run));
					this.history.length = Math.min(this.history.length, HISTORY_SIZE);
				} else if (e.type === "phase") this.autoFinish(session);
			});
			this.openModal();
		});
	}

	/** Review of passages that are already rewritten (no live progress): the same dialog, showing a finished run. */
	review(req: ReviewRequest): Promise<ReviewOutcome> {
		const run = ActivityRun.fromReview(req.title, req.items);
		return this.live(run, req.regenerate, true).then((o) => {
			run.close(o.action === "save" ? "saved" : o.action === "originals" ? "originals" : "cancelled");
			return o;
		});
	}

	/** Command: bring the current run back, or show the history. */
	show() {
		this.hideMini();
		this.openModal();
	}

	/** The user decided: hand the outcome to the export and close the dialog. */
	decide(session: Session, outcome: ReviewOutcome) {
		if (session.resolved) return;
		session.resolved = true;
		this.session = undefined;
		this.hideMini();
		session.resolve(outcome);
		this.modal?.close();
	}

	/** Without confirmation the dialog closes when the run is complete; with confirmation only if there is nothing to review. */
	private autoFinish(session: Session) {
		const run = session.run;
		if (session.resolved || run.phase === "preparing" || run.phase === "rewriting" || run.stopping) return;
		if (run.phase === "stopped") return; // the user stops and decides in the dialog
		const nothingToReview = !run.changed().length && !run.stats().edited;
		if (run.phase === "failed") {
			if (session.confirm) return; // stay open: the user decides what to do with the originals
			new Notice(t("aiFailed", run.error ?? ""), 10000);
		} else if ((session.confirm || hasWarnings(run)) && !nothingToReview) return; // findings of the fidelity checks are for the user to see, whatever the review setting
		const s = run.stats();
		if (run.phase === "done" && s.total) new Notice(t("aiDone", s.rewritten, s.kept, s.failed), 6000);
		this.decide(session, { action: "save", results: run.results() });
	}

	private openModal() {
		if (this.modal) return;
		this.modal = new ActivityModal(this.app, this);
		this.modal.open();
	}

	/** Called by the dialog when it is closed. A running export is minimized, a finished one waiting for a decision is cancelled. */
	modalClosed() {
		this.modal = undefined;
		const session = this.session;
		if (!session || session.resolved) return;
		if (session.run.active) this.showMini(session);
		else this.decide(session, { action: "cancel" });
	}

	private showMini(session: Session) {
		if (this.mini) return;
		const notice = new Notice("", 0);
		const update = () => {
			const s = session.run.stats();
			notice.setMessage(session.run.active ? t("actMiniRunning", s.finished, s.total, formatDuration(s.elapsedMs)) : t("actMiniReady"));
		};
		update();
		notice.noticeEl.addEventListener("click", () => this.show());
		this.mini = { notice, timer: window.setInterval(update, 1000) };
	}

	private hideMini() {
		if (!this.mini) return;
		window.clearInterval(this.mini.timer);
		this.mini.notice.hide();
		this.mini = undefined;
	}
}

class ActivityModal extends Modal {
	private run?: ActivityRun;
	private session?: Session;
	private rowEls: HTMLElement[] = [];
	private editing = new Set<number>();
	private busy = new Set<number>();
	private finishing = false;
	private off?: () => void;
	private timer?: number;
	private el = {} as Record<"phase" | "bar" | "barText" | "stats" | "hint" | "list" | "footer" | "stop" | "mini" | "save", HTMLElement>;

	constructor(app: App, private hub: ActivityHub) {
		super(app);
	}

	onOpen() {
		this.modalEl.style.width = "min(1100px, 96vw)";
		const root = this.contentEl;
		root.empty();
		this.session = this.hub.session;
		this.run = this.session?.run;
		root.createEl("h3", { text: this.run ? `${t("actTitle")} – ${this.run.title}` : t("actTitle") });
		if (!this.run) {
			root.createEl("p", { text: t("actNothing"), cls: HINT });
			this.renderHistory(root, true);
			return;
		}
		this.buildStatus(root);
		this.buildList(root);
		this.buildFooter(root);
		this.renderHistory(root, false);
		this.off = this.run.subscribe((e) => this.onEvent(e));
		this.timer = window.setInterval(() => this.renderStatus(), 1000);
		this.renderRows();
		this.renderStatus();
	}

	onClose() {
		this.off?.();
		window.clearInterval(this.timer);
		this.hub.modalClosed();
	}

	// ---------- structure ----------

	private buildStatus(root: HTMLElement) {
		this.el.phase = root.createDiv({ attr: { style: "font-weight:600" } });
		const bar = root.createDiv({ attr: { style: "display:flex;gap:.6em;align-items:center;margin:.3em 0" } });
		this.el.bar = bar.createEl("progress", { attr: { style: "flex:1" } });
		this.el.barText = bar.createSpan({ cls: HINT });
		this.el.stats = root.createDiv({ cls: HINT });
		this.el.hint = root.createDiv({ cls: HINT, attr: { style: "margin:.3em 0" } });

		const bar2 = root.createDiv({ attr: { style: "display:flex;gap:.5em;flex-wrap:wrap;margin:.3em 0" } });
		this.el.stop = bar2.createEl("button", { text: t("actStop") });
		this.el.stop.onclick = () => this.run?.stop();
		this.el.mini = bar2.createEl("button", { text: t("actMinimize") });
		this.el.mini.onclick = () => this.close();
		bar2.createEl("button", { text: t("revAll") }).onclick = () => this.setAll(true);
		bar2.createEl("button", { text: t("revNone") }).onclick = () => this.setAll(false);
	}

	private buildList(root: HTMLElement) {
		const head = root.createDiv({ attr: { style: `${GRID};font-weight:600;margin-top:.3em` } });
		head.createDiv({ text: t("revOriginal") });
		head.createDiv({ text: t("revRewritten") });
		this.el.list = root.createDiv({ attr: { style: "max-height:50vh;overflow:auto;padding-right:.3em" } });
	}

	private buildFooter(root: HTMLElement) {
		const footer = root.createDiv({ attr: { style: "display:flex;gap:.5em;align-items:center;justify-content:flex-end;flex-wrap:wrap;margin-top:1em" } });
		this.el.footer = footer.createSpan({ cls: HINT, attr: { style: "margin-right:auto" } });
		footer.createEl("button", { text: t("cancel") }).onclick = () => this.cancel();
		footer.createEl("button", { text: t("revOriginals") }).onclick = () => void this.decide(() => ({ action: "originals" }));
		this.el.save = footer.createEl("button", { cls: "mod-cta" });
		this.el.save.onclick = () => void this.decide(() => ({ action: "save", results: this.run?.results() ?? [] }));
	}

	// ---------- status ----------

	private renderStatus() {
		const run = this.run;
		if (!run) return;
		const s = run.stats();
		const phase = {
			preparing: run.status || t("actPreparing"),
			rewriting: t("actWorking"),
			done: t("actDone"),
			failed: t("actFailed", run.error ?? ""),
			stopped: run.stopping ? t("actStopping") : t("actStopped"),
		}[run.phase];
		this.el.phase.setText(phase);
		this.el.bar.setAttribute("max", String(Math.max(1, s.total)));
		this.el.bar.setAttribute("value", String(s.finished));
		this.el.barText.setText(`${s.finished} / ${s.total}`);

		const parts = [t("actElapsed", formatDuration(s.elapsedMs))];
		if (s.avgMs !== null) parts.push(t("actAvg", `${(s.avgMs / 1000).toFixed(1)} s`));
		if (s.etaMs !== null) parts.push(t("actEta", formatDuration(s.etaMs)));
		parts.push(t("actCounts", s.rewritten, s.kept, s.failed, s.edited));
		if (run.info.model) parts.push(t("actModel", run.info.model));
		this.el.stats.setText(parts.join(" · "));
		this.el.hint.setText(run.active ? t("actHint") : t("revSummary", run.changed().length));

		this.el.stop.hidden = !run.active;
		this.el.mini.hidden = !run.active;
		this.el.save.setText(run.active ? t("actSaveStop") : t("revSave"));
		(this.el.save as HTMLButtonElement).disabled = this.finishing;
		this.updateFooter();
	}

	private updateFooter() {
		const run = this.run;
		if (!run) return;
		this.el.footer.setText(t("revAccepted", run.changed().length, run.rows.filter((r) => r.state === "done").length));
	}

	private onEvent(e: ActivityEvent) {
		if (e.type === "plan") this.renderRows();
		else if (e.type === "row" && !this.editing.has(e.row)) this.renderRow(e.row);
		this.renderStatus();
	}

	// ---------- decisions ----------

	/** Stops the run, waits for passages the model is still working on, then hands over the decision. */
	private async decide(outcome: () => ReviewOutcome) {
		const { run, session } = this;
		if (!run || !session || this.finishing) return;
		this.finishing = true;
		run.stop();
		this.renderStatus();
		await run.idle();
		this.hub.decide(session, outcome());
	}

	private cancel() {
		const { run, session } = this;
		if (!run || !session || this.finishing) return;
		this.finishing = true;
		run.stop();
		this.hub.decide(session, { action: "cancel" });
	}

	private setAll(accepted: boolean) {
		this.run?.rows.forEach((r, i) => r.state === "done" && this.run?.setAccepted(i, accepted));
	}

	// ---------- history ----------

	private renderHistory(root: HTMLElement, open: boolean) {
		const box = root.createEl("details", { attr: { style: "margin-top:1em", ...(open ? { open: "" } : {}) } });
		box.createEl("summary", { text: t("actRecent") });
		if (!this.hub.history.length) box.createDiv({ text: t("actNoHistory"), cls: HINT });
		for (const h of this.hub.history) {
			const time = new Date(h.endedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
			const outcome = { saved: "actOutcomeSaved", originals: "actOutcomeOriginals", cancelled: "actOutcomeCancelled", failed: "actOutcomeFailed" }[h.outcome] as Key;
			box.createDiv({ text: t("actHistory", time, h.title, t(outcome), formatDuration(h.durationMs), h.rewritten, h.edited), cls: HINT });
		}
	}

	// ---------- rows ----------

	private renderRows() {
		this.el.list.empty();
		this.rowEls = [];
		this.run?.rows.forEach((_, i) => {
			this.rowEls[i] = this.el.list.createDiv({ attr: { style: `${GRID};padding:.5em 0;border-bottom:1px solid var(--background-modifier-border)` } });
			this.renderRow(i);
		});
	}

	private renderRow(i: number) {
		const run = this.run;
		const row = run?.rows[i];
		const el = this.rowEls[i];
		if (!run || !row || !el) return;
		el.empty();

		const tags = [t(KIND[row.item.kind])];
		if (row.item.topic) tags.push(t("revTopic", row.item.topic));
		if (row.edited) tags.push(t("actByHand"));
		else if (row.cached) tags.push(t("actCached"));
		else if (row.ms !== undefined) tags.push(`${(row.ms / 1000).toFixed(1)} s`);
		if (row.calls) tags.push(t("actCalls", row.calls));
		el.createDiv({ cls: HINT, attr: { style: "grid-column:1/-1" } }).setText(tags.join(" · "));

		// Changes are only marked while the result is switched on: a discarded passage shows the plain original.
		const hasResult = row.state === "done";
		const para = row.item.kind === "paragraph";
		const diff = !para && hasResult && row.accepted ? diffWords(row.item.original, row.text) : null; // a paragraph is not a rewording of its bullets: no word diff
		const left = el.createDiv({ attr: { style: CELL } });
		for (const s of diff ? diff.left : [{ text: row.item.original, changed: false }]) left.createSpan({ text: s.text, attr: { style: s.changed ? REMOVED : "" } });

		const right = el.createDiv({ attr: { style: `${CELL};${hasResult && !row.accepted ? DIM : ""}` } });
		if (this.editing.has(i)) this.renderEditor(right, i, row);
		else if (hasResult) for (const s of diff ? diff.right : [{ text: row.text, changed: false }]) right.createSpan({ text: s.text, attr: { style: s.changed ? ADDED : "" } });
		else {
			right.setAttribute("style", `${CELL};${DIM}`);
			right.setText(this.placeholder(row));
		}
		if (para && !this.editing.has(i)) for (const f of row.flags) right.createDiv({ text: `⚠ ${flagText(f)}`, cls: HINT, attr: { style: "margin-top:.4em;white-space:normal" } });

		const ctrl = el.createDiv({ attr: { style: "grid-column:1/-1;display:flex;gap:.6em;align-items:center;flex-wrap:wrap" } });
		const use = ctrl.createEl("label", { attr: { style: "display:flex;gap:.3em;align-items:center" } });
		const cb = use.createEl("input", { type: "checkbox" });
		cb.checked = row.accepted;
		cb.disabled = !hasResult;
		cb.onchange = () => run.setAccepted(i, cb.checked);
		use.createSpan({ text: t("revUse") });
		ctrl.createEl("button", { text: t("revEdit") }).onclick = () => {
			this.editing.add(i);
			this.renderRow(i);
		};
		const again = ctrl.createEl("button", { text: this.busy.has(i) ? t("revBusy") : `↻ ${t("revAgain")}` });
		again.disabled = this.busy.has(i) || row.state === "queued" || row.state === "running";
		again.onclick = () => void this.rewriteAgain(i);
	}

	private placeholder(row: ActivityRow): string {
		switch (row.state) {
			case "queued":
				return t("actQueued");
			case "running":
				return row.stage ? t(STAGE[row.stage] ?? "actRunning") : t("actRunning");
			case "failed":
				return t("actFailedRow", row.error ?? "");
			case "skipped":
				return t("actSkipped");
			default:
				return row.item.kind === "paragraph" ? t("actParaKept") : t("actKeptRow");
		}
	}

	private renderEditor(cell: HTMLElement, i: number, row: ActivityRow) {
		const para = row.item.kind === "paragraph";
		const box = cell.createEl("textarea", { attr: { rows: para ? "9" : "3", style: "width:100%;resize:vertical" } });
		box.value = row.text;
		const commit = () => {
			this.editing.delete(i);
			// untouched text is not a hand edit (the model is still asked about a waiting passage)
			if (box.value.trim() && (box.value.trim() !== row.text.trim() || row.edited)) this.run?.edit(i, box.value);
			this.renderRow(i);
			this.renderStatus();
		};
		box.onblur = commit;
		box.onkeydown = (e) => {
			// a paragraph has line breaks: Enter writes one, Ctrl/Cmd+Enter saves
			if (e.key !== "Enter" || e.shiftKey || (para && !(e.ctrlKey || e.metaKey))) return;
			e.preventDefault();
			box.onblur = null; // commit once, not twice
			commit();
		};
		window.setTimeout(() => box.focus(), 0);
	}

	private async rewriteAgain(i: number) {
		const { run, session } = this;
		const row = run?.rows[i];
		if (!run || !session || !row) return;
		this.busy.add(i);
		this.renderRow(i);
		try {
			const next = await session.regenerate(row.item, row.versions.length, row.versions);
			if (next) typeof next === "string" ? run.addVersion(i, next) : run.addVersion(i, next.text, next.flags);
			else new Notice(t("revRejected"), 6000);
		} catch (e: any) {
			new Notice(t("revFailed", e?.message ?? e), 8000);
		} finally {
			this.busy.delete(i);
			this.renderRow(i);
			this.renderStatus();
		}
	}
}
