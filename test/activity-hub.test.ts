// Smoke test of the activity center dialog and hub with a fake `obsidian` module and a fake DOM:
// every render path runs, and the hub's rules (auto-close, minimize, cancel, history) are checked.
import Module from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import { ActivityRun } from "../src/activity";
import { ReviewOutcome } from "../src/ai/review";
import { setLang } from "../src/i18n";

setLang("en");

/** An element that accepts every call (createEl, setText, ...) and returns another one. */
const fakeEl = (): any => new Proxy(function () {}, { get: (_t, k) => (k === "then" ? undefined : k === "style" ? {} : () => fakeEl()), set: () => true, apply: () => fakeEl() });

const modals: any[] = [];
const notices: any[] = [];
class Modal {
	modalEl = fakeEl();
	contentEl = fakeEl();
	opened = false;
	constructor(public app: unknown) {}
	open() {
		this.opened = true;
		modals.push(this);
		(this as any).onOpen();
	}
	close() {
		if (!this.opened) return;
		this.opened = false;
		(this as any).onClose();
	}
}
class Notice {
	hidden = false;
	message = "";
	noticeEl = { addEventListener() {} };
	constructor(message: string) {
		this.message = message;
		notices.push(this);
	}
	setMessage(m: string) {
		this.message = m;
		return this;
	}
	hide() {
		this.hidden = true;
	}
}
const load = (Module as any)._load;
(Module as any)._load = function (request: string, ...rest: unknown[]) {
	return request === "obsidian" ? { Modal, Notice } : load.call(this, request, ...rest);
};
(globalThis as any).window = globalThis;
const { ActivityHub } = require("../src/activity-modal");

const plan = (run: ActivityRun, n = 3) => run.plan(Array.from({ length: n }, (_, i) => ({ index: i + 1, kind: "fact" as const, task: { text: `original ${i + 1}`, style: "bullet" as const } })));
const regen = async () => "again";
const settle = () => new Promise((r) => setTimeout(r, 0));
const last = <T>(a: T[]): T => a[a.length - 1];
/** Remembers what a promise resolved with (TypeScript cannot see assignments made inside callbacks). */
const track = (p: Promise<ReviewOutcome>) => {
	let value: ReviewOutcome | undefined;
	void p.then((o) => (value = o));
	return { get: (): ReviewOutcome | undefined => value };
};

test("hub: without confirmation the dialog closes by itself when the run is complete", async () => {
	const hub = new ActivityHub({});
	const run = new ActivityRun("Notiz", { model: "m", concurrency: 1 });
	const outcome = track(hub.live(run, regen, false));
	assert.equal(last(modals).opened, true); // the dialog opens right away, before anything is planned
	plan(run);
	run.start(1);
	run.finish(1, { state: "done", text: "neu 1", ms: 1500, cached: false });
	run.start(2);
	run.finish(2, { state: "kept", ms: 10, cached: false });
	run.start(3);
	run.finish(3, { state: "failed", ms: 10, cached: false, error: "boom" }); // all row states were rendered
	run.edit(1, "von Hand");
	assert.equal(outcome.get(), undefined);
	run.complete();
	await settle();
	assert.equal(outcome.get()?.action, "save");
	assert.deepEqual((outcome.get() as any).results.map((r: any) => [r.accepted, r.text]), [[true, "neu 1"], [true, "von Hand"], [false, "original 3"]]);
	assert.equal(last(modals).opened, false);
	assert.equal(hub.session, undefined);
	run.close("saved");
	assert.equal(hub.history.length, 1);
	assert.deepEqual([hub.history[0].title, hub.history[0].outcome, hub.history[0].rewritten, hub.history[0].edited], ["Notiz", "saved", 1, 1]);
});

test("hub: with confirmation the dialog stays open; closing it while the AI runs minimizes, a click brings it back", async () => {
	const hub = new ActivityHub({});
	const run = new ActivityRun("Notiz", { concurrency: 1 });
	const outcome = track(hub.live(run, regen, true));
	plan(run);
	run.start(1);
	const first = last(modals);
	first.close(); // X while running
	assert.equal(outcome.get(), undefined);
	const mini = last(notices);
	assert.match(mini.message, /0\/3 passages/);
	hub.show(); // command: open the activity center again
	assert.equal(mini.hidden, true);
	const second = last(modals);
	assert.notEqual(second, first);
	assert.equal(second.opened, true);

	run.finish(1, { state: "done", text: "neu 1", ms: 5, cached: false });
	run.stop();
	await run.idle();
	await settle();
	assert.equal(outcome.get(), undefined); // waiting for the user's decision
	second.close(); // X on a finished run = cancel
	await settle();
	assert.equal(outcome.get()?.action, "cancel");
	assert.equal(hub.session, undefined);
});

test("hub: with confirmation a run without any result does not need a review", async () => {
	const hub = new ActivityHub({});
	const run = new ActivityRun("Notiz", {});
	const outcome = track(hub.live(run, regen, true));
	plan(run, 1);
	run.finish(1, { state: "kept", ms: 1, cached: false });
	run.complete();
	await settle();
	assert.equal(outcome.get()?.action, "save");
});

test("hub: an AI failure stays visible with confirmation, and closes with a notice without it", async () => {
	const hub = new ActivityHub({});
	const run = new ActivityRun("Notiz", {});
	const outcome = track(hub.live(run, regen, true));
	plan(run, 1);
	run.fail("ECONNREFUSED");
	await settle();
	assert.equal(outcome.get(), undefined);
	hub.decide(hub.session, { action: "originals" });
	await settle();
	assert.equal(outcome.get()?.action, "originals");

	const run2 = new ActivityRun("Notiz 2", {});
	const outcome2 = track(hub.live(run2, regen, false));
	plan(run2, 1);
	run2.fail("ECONNREFUSED");
	await settle();
	assert.equal(outcome2.get()?.action, "save");
	assert.match(last(notices).message, /ECONNREFUSED/);
});

test("hub: review() shows already rewritten passages as a finished run", async () => {
	const hub = new ActivityHub({});
	const items = [{ index: 1, kind: "fact" as const, original: "lang und breit", rewritten: "kurz", style: "bullet" as const }];
	const outcome = track(hub.review({ title: "Notiz", items, regenerate: regen }));
	assert.equal(last(modals).opened, true);
	assert.equal(outcome.get(), undefined);
	hub.decide(hub.session, { action: "save", results: [{ index: 1, accepted: true, text: "kurz" }] });
	await settle();
	assert.equal(outcome.get()?.action, "save");
	assert.equal(hub.history[0].outcome, "saved");
});

test("hub: the command without a run opens the history", () => {
	const hub = new ActivityHub({});
	hub.show();
	assert.equal(last(modals).opened, true);
});

test("dialog: paragraph rows (stages, findings, sources, rejected, edited) render without errors", async () => {
	const hub = new ActivityHub({});
	const run = new ActivityRun("Notiz", { model: "m", concurrency: 1 });
	const outcome = track(hub.live(run, async () => ({ text: "neu", flags: [] }), true));
	const group = (i: number) => ({ trail: ["A"], sources: [{ id: 1, node: i, tag: "fact" as const, depth: 0, text: "eins" }], members: [i], passthrough: [], math: false, format: "prose" as const, sig: "s" });
	run.plan([1, 2, 3, 4].map((i) => ({ index: i, kind: "paragraph" as const, task: { text: `• eins ${i}`, style: "bullet" as const, topic: "A" }, group: group(i) })));
	run.start(1);
	run.setStage(1, "verify");
	run.finish(2, { state: "done", text: "Ein Absatz.\n\n- Punkt", ms: 900, cached: false, calls: 4, flags: [{ kind: "number", text: "1936", hard: true }, { kind: "novel", text: "Satz", detail: "a, b" }, { kind: "unsupported", text: "S", detail: "x", partial: true }, { kind: "missing", text: "M" }, { kind: "formula", text: "$x$" }, { kind: "verbose", text: "9 / 3" }] });
	run.finish(3, { state: "kept", ms: 10, cached: false, calls: 3, flags: [{ kind: "novel", text: "alles", detail: "80 %", hard: true }] });
	run.edit(3, "Von Hand\nzweite Zeile");
	assert.equal(run.rows[3].text, "Von Hand\nzweite Zeile");
	run.finish(1, { state: "kept", ms: 1, cached: false, calls: 2 }); // it was still running: stop() would wait for it
	run.stop();
	await run.idle();
	hub.decide(hub.session, { action: "save", results: run.results() });
	await settle();
	assert.equal(outcome.get()?.action, "save");
});

test("hub: without confirmation the dialog still stays open when a paragraph has findings", async () => {
	const hub = new ActivityHub({});
	const run = new ActivityRun("Notiz", {});
	const outcome = track(hub.live(run, regen, false));
	const group = { trail: [], sources: [{ id: 1, node: 1, tag: "fact" as const, depth: 0, text: "eins" }], members: [1], passthrough: [], math: false, format: "bullets" as const, sig: "s" };
	run.plan([{ index: 1, kind: "paragraph", task: { text: "• eins", style: "bullet" }, group }]);
	run.finish(1, { state: "done", text: "Ein Absatz.", ms: 1, cached: false, flags: [{ kind: "missing", text: "M" }] });
	run.complete();
	await settle();
	assert.equal(outcome.get(), undefined); // waits for the user
	hub.decide(hub.session, { action: "save", results: run.results() });
	await settle();
	assert.equal(outcome.get()?.action, "save");
});
