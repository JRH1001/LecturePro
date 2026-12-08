import { test } from "node:test";
import assert from "node:assert/strict";
import { ActivityRun, applyRun, formatDuration, historyEntry } from "../src/activity";
import { liveRewrite } from "../src/ai/live";
import { ExportCancelled, ReviewOutcome } from "../src/ai/review";
import { RewriteOptions } from "../src/ai/rewrite";
import { Node } from "../src/core";

const nodes = (): Node[] => [
	{ t: "heading", level: 2, text: "Konvexität von Funktionen" },
	{ t: "bullet", depth: 0, tag: "fact", text: "Es gilt dass die erste Funktion auf dem Intervall konvex ist" },
	{ t: "bullet", depth: 0, tag: "fact", text: "Es gilt dass die zweite Funktion auf dem Intervall konvex ist" },
	{ t: "bullet", depth: 0, tag: "fact", text: "Es gilt dass die dritte Funktion auf dem Intervall konvex ist" },
];
const opts = (o: Partial<RewriteOptions> = {}): RewriteOptions => ({
	style: "bullet",
	targets: { heading: false, fact: true, example: true, comment: true, note: true },
	minWords: 3,
	concurrency: 1,
	...o,
});
const short = (text: string) => text.replace(/^Es gilt dass die /, "").replace(" auf dem Intervall", "");
const text = (n: Node) => (n as { text: string }).text;

const defer = <T = void>() => {
	let resolve!: (v: T) => void;
	const promise = new Promise<T>((r) => (resolve = r));
	return { promise, resolve };
};
const until = async (cond: () => boolean) => {
	for (let i = 0; i < 2000 && !cond(); i++) await new Promise((r) => setTimeout(r, 1));
	assert.ok(cond(), "condition not reached");
};

// ---------- pure model ----------

test("formatDuration", () => {
	assert.equal(formatDuration(0), "0:00");
	assert.equal(formatDuration(42_400), "0:42");
	assert.equal(formatDuration(65_000), "1:05");
	assert.equal(formatDuration(3_723_000), "1:02:03");
	assert.equal(formatDuration(-5), "0:00");
});

test("ActivityRun: planned rows, results, stats, average and ETA", () => {
	let clock = 1000;
	const run = new ActivityRun("Vorlesung", { concurrency: 2, model: "m" }, () => clock);
	const events: string[] = [];
	run.subscribe((e) => events.push(e.type === "row" ? `row${e.row}` : e.type));
	run.plan([1, 2, 3, 4].map((index) => ({ index, kind: "fact" as const, task: { text: `original ${index}`, style: "bullet" as const } })));
	assert.deepEqual(run.rows.map((r) => r.state), ["queued", "queued", "queued", "queued"]);

	run.start(1);
	run.start(2);
	clock += 2000;
	run.finish(1, { state: "done", text: "neu 1", ms: 2000, cached: false });
	run.finish(2, { state: "kept", ms: 4000, cached: false });
	const s = run.stats();
	assert.deepEqual([s.total, s.queued, s.running, s.rewritten, s.kept, s.finished], [4, 2, 0, 1, 1, 2]);
	assert.equal(s.avgMs, 3000);
	assert.equal(s.etaMs, 3000); // 2 left * 3 s / 2 parallel
	assert.equal(s.elapsedMs, 2000);
	assert.deepEqual(events, ["plan", "row0", "row1", "row0", "row1"]);
	assert.deepEqual([run.rows[0].text, run.rows[0].accepted], ["neu 1", true]);
	assert.deepEqual([run.rows[1].text, run.rows[1].accepted], ["original 2", false]); // kept = original
	assert.equal(run.changed().length, 1);

	run.complete();
	assert.equal(run.phase, "done");
	assert.equal(run.stats().etaMs, null);
	clock += 5000;
	assert.equal(run.stats().elapsedMs, 2000); // the clock stops with the run
});

test("ActivityRun: cached answers do not skew the average; failures are listed", () => {
	const run = new ActivityRun("x", {}, () => 0);
	run.plan([1, 2].map((index) => ({ index, kind: "fact" as const, task: { text: `o${index}`, style: "bullet" as const } })));
	run.finish(1, { state: "done", text: "n", ms: 0, cached: true });
	run.finish(2, { state: "failed", ms: 10, cached: false, error: "boom" });
	assert.equal(run.stats().avgMs, null);
	assert.equal(run.stats().cached, 1);
	assert.deepEqual([run.rows[1].state, run.rows[1].error], ["failed", "boom"]);
});

test("ActivityRun: hand edits win over the model and are never overwritten", () => {
	const run = new ActivityRun("x", {}, () => 0);
	run.plan([1, 2].map((index) => ({ index, kind: "fact" as const, task: { text: `original ${index}`, style: "bullet" as const } })));
	const hooks = run.hooks();
	run.start(1);
	run.edit(0, "  mein   Text ");
	run.edit(1, "queued von Hand");
	assert.equal(hooks.skip?.(2), true); // queued + edited: the model is not asked
	assert.equal(hooks.skip?.(1), true);
	run.finish(1, { state: "done", text: "KI Text", ms: 5, cached: false }); // was already running
	assert.deepEqual([run.rows[0].text, run.rows[0].edited, run.rows[0].state], ["mein Text", true, "done"]);
	assert.deepEqual(run.rows[0].versions, ["KI Text"]); // kept for "write again"
	assert.equal(run.stats().edited, 2);
	assert.equal(run.stats().rewritten, 0); // hand-written is not "rewritten by the AI"
	run.addVersion(0, "noch eine KI-Fassung"); // "write again" replaces the hand edit
	assert.deepEqual([run.rows[0].text, run.rows[0].edited], ["noch eine KI-Fassung", false]);
});

test("ActivityRun: stop skips queued rows and idle() waits for running ones", async () => {
	const run = new ActivityRun("x", {}, () => 0);
	run.plan([1, 2, 3].map((index) => ({ index, kind: "fact" as const, task: { text: `o${index}`, style: "bullet" as const } })));
	run.start(1);
	let idle = false;
	void run.idle().then(() => (idle = true));
	run.stop();
	await Promise.resolve();
	assert.deepEqual(run.rows.map((r) => r.state), ["running", "skipped", "skipped"]);
	assert.equal(run.stopping, true);
	assert.equal(run.phase, "stopped");
	assert.equal(idle, false);
	run.finish(1, { state: "done", text: "n", ms: 1, cached: false });
	await Promise.resolve();
	assert.equal(idle, true);
	assert.equal(run.stopping, false);
	assert.notEqual(run.endedAt, undefined);
	run.setPhase("rewriting"); // a stopped run does not come back
	assert.equal(run.phase, "stopped");
});

test("applyRun / historyEntry", () => {
	const run = new ActivityRun("Notiz", { model: "m" }, () => 0);
	run.plan([{ index: 1, kind: "fact", task: { text: nodes()[1] && text(nodes()[1]), style: "bullet" } }]);
	run.finish(1, { state: "done", text: "kurz", ms: 1, cached: false });
	const out = applyRun(nodes(), run.rows, run.results());
	assert.equal(text(out[1]), "kurz");
	assert.equal((out[1] as any).orig, text(nodes()[1]));
	assert.deepEqual((out[1] as any).ai, { style: "bullet" });
	assert.equal(text(out[2]), text(nodes()[2])); // untouched
	run.close("saved");
	const h = historyEntry(run);
	assert.deepEqual([h.title, h.outcome, h.rewritten, h.model], ["Notiz", "saved", 1, "m"]);
});

// ---------- the live run ----------

const save = (run: ActivityRun): ReviewOutcome => ({ action: "save", results: run.results() });

test("liveRewrite: results appear while it runs; a hand-written passage is not sent to the model", async () => {
	const calls: string[] = [];
	const gate = defer();
	const generate = async (t: { text: string }) => {
		calls.push(t.text);
		if (calls.length === 1) await gate.promise;
		return short(t.text);
	};
	const seen: number[] = [];
	const cache = new Map<string, string>();
	const out = await liveRewrite(nodes(), "Vorlesung", {
		generate,
		options: opts(),
		cache,
		show: async (run) => {
			await until(() => run.rows[0]?.state === "running");
			seen.push(run.rows.length, run.stats().running); // everything is listed up front, one is running
			run.edit(1, "Von Hand geschrieben"); // second row, still queued
			gate.resolve();
			await until(() => run.phase === "done");
			return save(run);
		},
	});
	assert.deepEqual(seen, [3, 1]);
	assert.equal(calls.length, 2); // the hand-written passage was skipped
	assert.equal(text(out[1]), short(text(nodes()[1])));
	assert.equal(text(out[2]), "Von Hand geschrieben");
	assert.equal((out[2] as any).orig, text(nodes()[2]));
	assert.equal(text(out[3]), short(text(nodes()[3])));
	assert.ok([...cache.values()].includes("Von Hand geschrieben")); // a re-export proposes it again
});

test("liveRewrite: stopping and saving keeps what was finished and leaves the rest as it was", async () => {
	const gate = defer();
	let calls = 0;
	const generate = async (t: { text: string }) => (calls++ === 0 && (await gate.promise), short(t.text));
	let settled = false;
	const done = liveRewrite(nodes(), "x", {
		generate,
		options: opts(),
		cache: new Map(),
		show: async (run) => {
			await until(() => run.rows[0]?.state === "running");
			run.stop();
			assert.equal(run.stopping, true);
			setTimeout(gate.resolve, 20); // the running passage still finishes
			await run.idle();
			return save(run);
		},
	}).then((o) => ((settled = true), o));
	const out = await done;
	assert.equal(settled, true);
	assert.equal(calls, 1);
	assert.equal(text(out[1]), short(text(nodes()[1])));
	assert.equal(text(out[2]), text(nodes()[2]));
	assert.equal(text(out[3]), text(nodes()[3]));
});

test("liveRewrite: cancel throws ExportCancelled", async () => {
	let run!: ActivityRun;
	await assert.rejects(
		liveRewrite(nodes(), "x", {
			generate: async (t) => short(t.text),
			options: opts(),
			cache: new Map(),
			show: async (r) => ((run = r), { action: "cancel" }),
		}),
		ExportCancelled
	);
	assert.equal(run.outcome, "cancelled");
});

test("liveRewrite: 'use originals' drops AI results and hand edits", async () => {
	const out = await liveRewrite(nodes(), "x", {
		generate: async (t) => short(t.text),
		options: opts(),
		cache: new Map(),
		show: async (run) => {
			await until(() => run.phase === "done");
			run.edit(0, "egal");
			return { action: "originals" };
		},
	});
	assert.deepEqual(out.map(text), nodes().map(text));
});

test("liveRewrite: the model is unreachable -> the run shows it, originals and hand edits can still be saved", async () => {
	let failed = "";
	const out = await liveRewrite(nodes(), "x", {
		generate: async () => {
			throw new Error("ECONNREFUSED");
		},
		options: opts(),
		cache: new Map(),
		show: async (run) => {
			await until(() => run.phase === "failed");
			failed = run.error ?? "";
			run.edit(0, "trotzdem von Hand");
			return save(run);
		},
	});
	assert.equal(failed, "ECONNREFUSED");
	assert.equal(text(out[1]), "trotzdem von Hand");
	assert.equal(text(out[2]), text(nodes()[2]));
});

test("liveRewrite: prepare reports its status; a failing prepare is shown, not thrown", async () => {
	const statuses: string[] = [];
	let error = "";
	const out = await liveRewrite(nodes(), "x", {
		generate: async (t) => short(t.text),
		options: opts(),
		cache: new Map(),
		prepare: async (onStatus) => {
			onStatus("server starting");
			await new Promise((r) => setTimeout(r, 5));
			throw new Error("no python");
		},
		show: async (run) => {
			run.subscribe(() => run.status && statuses.push(run.status));
			await until(() => run.phase === "failed");
			error = run.error ?? "";
			return save(run);
		},
	});
	assert.deepEqual(statuses, ["server starting"]);
	assert.equal(error, "no python");
	assert.deepEqual(out.map(text), nodes().map(text));
});
