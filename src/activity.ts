// Activity center: one run of the AI step as a live list of passages (what is running, how long, first results),
// where every result can already be edited by hand. Pure logic, no Obsidian imports; the dialog is in activity-modal.ts.
import type { Node } from "./core";
import type { Flag } from "./ai/ground";
import { Placed, placeParagraphs } from "./ai/paragraphs";
import type { ReviewItem, ReviewResult } from "./ai/review";
import type { PlannedItem, RewriteHooks } from "./ai/rewrite";

export type Phase = "preparing" | "rewriting" | "done" | "failed" | "stopped";
export type RowState = "queued" | "running" | "done" | "kept" | "failed" | "skipped";
export type Outcome = "saved" | "originals" | "cancelled";

export interface ActivityRow {
	item: ReviewItem; // original text, kind, topic, style ... (item.index = position in the note's node list)
	state: RowState;
	text: string; // current version: the original until a result exists, then the AI text or the user's own
	accepted: boolean; // true = `text` goes into the note, false = the original does
	edited: boolean; // the user wrote `text` by hand
	versions: string[]; // every AI version so far ("write again" never repeats one)
	ms?: number; // how long the model needed
	cached?: boolean; // answer came from the session cache
	error?: string;
	flags: Flag[]; // paragraph mode: what the fidelity checks found (warnings, or why the paragraph was rejected)
	stage?: string; // paragraph mode: the step of the pipeline it is in (plan / write / verify / revise)
	calls?: number; // paragraph mode: how many model calls it took
}

/** A hand-written or model-written text in its final shape: paragraphs keep their line breaks, everything else is one line. */
export const normalizeText = (kind: ReviewItem["kind"], text: string): string =>
	kind === "paragraph"
		? text
				.replace(/\r\n?/g, "\n")
				.split("\n")
				.map((l) => {
					const indent = /^[ \t]+(?=[-*•]\s)/.exec(l)?.[0].replace(/\t/g, "  ") ?? ""; // the depth of a sub-bullet is its indentation
					return indent + l.replace(/^[ \t]+/, "").replace(/[ \t]+/g, " ").trim();
				})
				.join("\n")
				.replace(/\n{3,}/g, "\n\n")
				.trim()
		: text.trim().replace(/\s+/g, " ");

export type ActivityEvent = { type: "plan" } | { type: "row"; row: number } | { type: "phase" } | { type: "closed" };

export interface RunStats {
	total: number;
	queued: number;
	running: number;
	rewritten: number; // the model changed the passage
	kept: number; // the model left it as it was (or its answer was rejected)
	failed: number;
	skipped: number;
	edited: number; // written by hand
	finished: number; // rewritten + kept + failed + edited: passages that are settled
	cached: number;
	elapsedMs: number;
	avgMs: number | null; // mean time per passage the model really worked on
	etaMs: number | null;
}

export const ACTIVE: Phase[] = ["preparing", "rewriting"];

/** 1:05 or 1:02:03 */
export function formatDuration(ms: number): string {
	const total = Math.max(0, Math.round(ms / 1000));
	const h = Math.floor(total / 3600);
	const m = Math.floor((total % 3600) / 60);
	const s = String(total % 60).padStart(2, "0");
	return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

export class ActivityRun {
	phase: Phase = "preparing";
	status = ""; // e.g. "Starting the local server …"
	error?: string;
	outcome?: Outcome;
	rows: ActivityRow[] = [];
	readonly startedAt: number;
	endedAt?: number;
	private listeners = new Set<(e: ActivityEvent) => void>();
	private stopRequested = false;
	private idleWaiters: (() => void)[] = [];

	constructor(readonly title: string, readonly info: { model?: string; concurrency?: number } = {}, private now: () => number = Date.now) {
		this.startedAt = now();
	}

	/** A finished run built from passages that are already rewritten (the review dialog without live progress). */
	static fromReview(title: string, items: ReviewItem[], now: () => number = Date.now): ActivityRun {
		const run = new ActivityRun(title, {}, now);
		run.rows = items.map((item) => ({ item, state: "done", text: item.rewritten, accepted: true, edited: false, versions: [item.rewritten], flags: [] }));
		run.phase = "done";
		run.endedAt = run.startedAt;
		return run;
	}

	// ---------- observing ----------

	subscribe(fn: (e: ActivityEvent) => void): () => void {
		this.listeners.add(fn);
		return () => void this.listeners.delete(fn);
	}

	private emit(e: ActivityEvent) {
		for (const fn of [...this.listeners]) fn(e);
	}

	get active(): boolean {
		return ACTIVE.includes(this.phase);
	}

	get stopped(): boolean {
		return this.stopRequested;
	}

	/** Stop was requested but passages the model is working on are not finished yet. */
	get stopping(): boolean {
		return this.stopRequested && this.count("running") > 0;
	}

	private count(state: RowState) {
		return this.rows.filter((r) => r.state === state).length;
	}

	stats(at = this.now()): RunStats {
		const n = (s: RowState) => this.count(s);
		const edited = this.rows.filter((r) => r.edited).length;
		const worked = this.rows.filter((r) => r.ms !== undefined && !r.cached && !r.edited && (r.state === "done" || r.state === "kept"));
		const avgMs = worked.length ? worked.reduce((sum, r) => sum + (r.ms ?? 0), 0) / worked.length : null;
		const remaining = n("queued") + n("running");
		return {
			total: this.rows.length,
			queued: n("queued"),
			running: n("running"),
			rewritten: this.rows.filter((r) => r.state === "done" && !r.edited).length,
			kept: n("kept"),
			failed: n("failed"),
			skipped: n("skipped"),
			edited,
			finished: this.rows.filter((r) => r.state === "done" || r.state === "kept" || r.state === "failed" || r.edited).length,
			cached: this.rows.filter((r) => r.cached).length,
			elapsedMs: (this.endedAt ?? at) - this.startedAt,
			avgMs,
			etaMs: this.active && avgMs !== null && remaining ? Math.round((avgMs * remaining) / Math.max(1, this.info.concurrency ?? 1)) : null,
		};
	}

	/** Passages whose current text differs from the original and is switched on. */
	changed(): ActivityRow[] {
		return this.rows.filter((r) => r.accepted && r.text.trim() && r.text !== r.item.original);
	}

	/** Passages that were really handled (sent to the model or written by hand): the ones worth remembering. */
	processed(): ReviewItem[] {
		return this.rows.filter((r) => r.edited || !["queued", "skipped"].includes(r.state)).map((r) => r.item);
	}

	results(): ReviewResult[] {
		return this.rows.map((r) => ({ index: r.item.index, accepted: r.accepted, text: r.text }));
	}

	// ---------- the model's side ----------

	setStatus(message: string) {
		this.status = message;
		this.emit({ type: "phase" });
	}

	setPhase(phase: Phase) {
		if (!this.active) return; // finished or stopped runs do not come back
		this.phase = phase;
		this.status = "";
		this.emit({ type: "phase" });
	}

	private end(phase: Phase) {
		this.phase = phase;
		this.status = "";
		if (!this.count("running")) this.endedAt ??= this.now();
		this.emit({ type: "phase" });
	}

	plan(items: PlannedItem[]) {
		this.rows = items.map(({ index, kind, task, group }) => ({
			item: { index, kind, original: task.text, rewritten: "", topic: task.topic, style: task.style, ...(task.math ? { math: true } : {}), ...(task.terms ? { terms: task.terms } : {}), ...(group ? { group } : {}) },
			state: this.stopRequested ? "skipped" : "queued",
			text: task.text,
			accepted: false,
			edited: false,
			versions: [],
			flags: [],
		}));
		this.emit({ type: "plan" });
	}

	private byIndex(index: number): number {
		return this.rows.findIndex((r) => r.item.index === index);
	}

	start(index: number) {
		const i = this.byIndex(index);
		if (i < 0 || this.rows[i].state !== "queued") return;
		this.rows[i].state = "running";
		this.emit({ type: "row", row: i });
	}

	/** Paragraph mode: the passage moved on to the next step of the pipeline. */
	setStage(index: number, stage: string) {
		const i = this.byIndex(index);
		if (i < 0 || this.rows[i].state !== "running") return;
		this.rows[i].stage = stage;
		this.emit({ type: "row", row: i });
	}

	finish(index: number, r: { state: "done" | "kept" | "failed"; text?: string; ms: number; cached: boolean; error?: string; flags?: Flag[]; calls?: number }) {
		const i = this.byIndex(index);
		if (i < 0) return;
		const row = this.rows[i];
		row.ms = r.ms;
		row.cached = r.cached;
		row.stage = undefined;
		if (r.calls !== undefined) row.calls = r.calls;
		if (!row.edited) row.flags = r.flags ?? [];
		if (row.edited) {
			// the user's own wording wins; the model's version is only kept for "write again"
			if (r.text) row.versions.push(r.text);
			row.state = "done";
		} else if (r.state === "done" && r.text) {
			row.state = "done";
			row.text = r.text;
			row.accepted = true;
			row.item.rewritten = r.text;
			row.versions = [r.text];
		} else {
			row.state = r.state === "failed" ? "failed" : "kept";
			row.error = r.error;
		}
		this.emit({ type: "row", row: i });
		this.checkIdle();
	}

	/** The whole run went through. */
	complete() {
		if (this.active) this.end("done");
	}

	fail(message: string) {
		if (!this.active) return;
		this.error = message;
		this.end("failed");
	}

	hooks(): RewriteHooks {
		return {
			planned: (items) => this.plan(items),
			skip: (index) => this.rows[this.byIndex(index)]?.edited ?? false,
			stopped: () => this.stopRequested,
			started: (index) => this.start(index),
			stage: (index, stage) => this.setStage(index, stage),
			finished: (index, result) => this.finish(index, result),
		};
	}

	// ---------- the user's side ----------

	/** Writes the passage by hand: it is used, and the model is not asked about it any more. */
	edit(row: number, text: string) {
		const r = this.rows[row];
		const value = r ? normalizeText(r.item.kind, text) : "";
		if (!r || !value) return;
		r.text = value;
		r.edited = true;
		r.flags = []; // the findings belonged to the model's version
		r.accepted = true;
		if (r.state !== "running") r.state = "done"; // a running passage settles when the model answers
		this.emit({ type: "row", row });
	}

	setAccepted(row: number, accepted: boolean) {
		const r = this.rows[row];
		if (!r) return;
		r.accepted = accepted;
		this.emit({ type: "row", row });
	}

	/** "Write again" produced a new version. */
	addVersion(row: number, text: string, flags: Flag[] = []) {
		const r = this.rows[row];
		if (!r) return;
		r.versions.push(text);
		r.text = text;
		r.flags = flags;
		r.edited = false;
		r.accepted = true;
		r.error = undefined;
		if (r.state !== "running") r.state = "done";
		this.emit({ type: "row", row });
	}

	/** Start no more passages; queued ones are left as they are. Running ones finish (see idle()). */
	stop() {
		if (!this.active) return;
		this.stopRequested = true;
		for (const r of this.rows) if (r.state === "queued" && !r.edited) r.state = "skipped";
		this.end("stopped");
		this.checkIdle();
	}

	/** Resolves when the model is not working on any passage any more. */
	idle(): Promise<void> {
		return this.count("running") ? new Promise((resolve) => this.idleWaiters.push(resolve)) : Promise.resolve();
	}

	private checkIdle() {
		if (this.count("running")) return;
		if (!this.active) this.endedAt ??= this.now();
		for (const wake of this.idleWaiters.splice(0)) wake();
	}

	/** The export is over (note saved, originals saved or cancelled). */
	close(outcome: Outcome) {
		this.outcome = outcome;
		this.endedAt ??= this.now();
		this.emit({ type: "closed" });
	}
}

/** Puts the decisions into the note: every accepted passage that differs from the original replaces it (and remembers the original); accepted paragraphs replace their bullets. */
export function applyRun(nodes: Node[], rows: ActivityRow[], results: ReviewResult[]): Node[] {
	const out = nodes.map((n) => ({ ...n })) as Node[];
	const placed: Placed[] = [];
	for (const r of results) {
		const row = rows.find((x) => x.item.index === r.index);
		if (!row) continue;
		const text = normalizeText(row.item.kind, r.text);
		if (row.item.group) {
			if (r.accepted && text) placed.push({ group: row.item.group, text, flags: row.flags });
			continue;
		}
		const node = out[r.index];
		if (!node || (node.t !== "heading" && node.t !== "bullet")) continue;
		if (r.accepted && text && text !== row.item.original) {
			node.orig = row.item.original;
			node.text = text;
			node.ai = { style: row.item.style, ...(row.item.math ? { math: true } : {}), ...(row.item.terms ? { terms: row.item.terms } : {}) };
		}
	}
	return placed.length ? placeParagraphs(out, placed) : out;
}

/** One line of the "recent activity" list. */
export interface HistoryEntry {
	title: string;
	model?: string;
	endedAt: number;
	durationMs: number;
	outcome: Outcome | "failed";
	rewritten: number;
	kept: number;
	failed: number;
	edited: number;
}

export function historyEntry(run: ActivityRun): HistoryEntry {
	const s = run.stats();
	return {
		title: run.title,
		model: run.info.model,
		endedAt: run.endedAt ?? run.startedAt,
		durationMs: s.elapsedMs,
		outcome: run.outcome === "saved" && run.phase === "failed" ? "failed" : run.outcome ?? "cancelled",
		rewritten: s.rewritten,
		kept: s.kept,
		failed: s.failed,
		edited: s.edited,
	};
}
