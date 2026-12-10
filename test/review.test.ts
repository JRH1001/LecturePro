import { test } from "node:test";
import assert from "node:assert/strict";
import { Node } from "../src/core";
import { applyReview, regenerate, rememberDecisions, restoreOriginals, reviewItems } from "../src/ai/review";
import { RewriteOptions, rewriteNodes } from "../src/ai/rewrite";
import { DEFAULT_AI } from "../src/ai/types";

const opts: RewriteOptions = { style: "bullet", targets: { ...DEFAULT_AI.targets, heading: true }, minWords: 3, concurrency: 1 };
const nodes = (): Node[] => [
	{ t: "heading", level: 1, text: "Ideale Quellen im Überblick" },
	{ t: "bullet", depth: 0, text: "dass die Leerlaufspannung der Quellenspannung entspricht", tag: "fact" },
	{ t: "bullet", depth: 0, text: "bei der Reihenschaltung addieren sich die Spannungen", tag: "example" },
	{ t: "bullet", depth: 0, text: "zu kurz", tag: "fact" },
];
const model = async (t: { text: string; style: string }) =>
	t.style === "nominal" ? "Ideale Quellen" : t.text.replace(/^dass /, "").replace(/^bei der /, "Bei ");

test("reviewItems: only changed passages, in note order, with original heading as topic", async () => {
	const { nodes: out } = await rewriteNodes(nodes(), model, opts);
	const items = reviewItems(out, "bullet");
	assert.deepEqual(items.map((i) => [i.index, i.kind, i.style]), [[0, "heading", "nominal"], [1, "fact", "bullet"], [2, "example", "bullet"]]);
	assert.equal(items[1].original, "dass die Leerlaufspannung der Quellenspannung entspricht");
	assert.equal(items[1].rewritten, "die Leerlaufspannung der Quellenspannung entspricht");
	assert.equal(items[1].topic, "Ideale Quellen im Überblick"); // the ORIGINAL heading text, as the cache key expects
	assert.equal(items[0].topic, undefined);
});

test("applyReview: accepted, edited, rejected and emptied passages; the input stays untouched", async () => {
	const { nodes: out } = await rewriteNodes(nodes(), model, opts);
	const items = reviewItems(out, "bullet");
	const final = applyReview(out, [
		{ index: 0, accepted: true, text: "  Ideale   Quellen  " }, // accepted, whitespace tidied
		{ index: 1, accepted: true, text: "Leerlaufspannung = Quellenspannung" }, // edited by hand
		{ index: 2, accepted: false, text: items[2].rewritten }, // keep the original
	]);
	const text = (i: number) => (final[i] as any).text;
	assert.equal(text(0), "Ideale Quellen");
	assert.equal((final[0] as any).orig, "Ideale Quellen im Überblick"); // kept for the optional %%comment%%
	assert.equal(text(1), "Leerlaufspannung = Quellenspannung");
	assert.equal(text(2), "bei der Reihenschaltung addieren sich die Spannungen");
	assert.equal((final[2] as any).orig, undefined); // back to the original: no trace of the rewrite
	assert.equal(text(3), "zu kurz");
	assert.equal((out[2] as any).text, "Bei Reihenschaltung addieren sich die Spannungen"); // input not mutated

	const emptied = applyReview(out, [{ index: 1, accepted: true, text: "   " }]); // emptied text -> original
	assert.equal((emptied[1] as any).text, "dass die Leerlaufspannung der Quellenspannung entspricht");
	const same = applyReview(out, [{ index: 1, accepted: true, text: "dass die Leerlaufspannung der Quellenspannung entspricht" }]);
	assert.equal((same[1] as any).orig, undefined); // edited back to the original
});

test("restoreOriginals brings every passage back", async () => {
	const { nodes: out } = await rewriteNodes(nodes(), model, opts);
	const restored = restoreOriginals(out, reviewItems(out, "bullet"));
	assert.deepEqual(restored, nodes());
});

test("regenerate: sends retry + earlier versions, rejects repeats, identical text and guard violations", async () => {
	const item = { index: 1, kind: "fact" as const, original: "der DMS ändert bei 5 N seinen Widerstand", rewritten: "DMS: Widerstand ändert sich bei 5 N", topic: "Sensoren", style: "bullet" as const };
	let seen: any;
	const answers = ["DMS ändert bei 5 N den Widerstand", "DMS: Widerstand ändert sich bei 5 N", item.original, "Dehnungsmessstreifen ändert bei 5 N den Widerstand", "Note: - „DMS: Widerstand sinkt bei 5 N nicht“"];
	const gen = async (task: any) => ((seen = task), answers.shift()!);

	assert.equal(await regenerate(item, gen, 1, [item.rewritten]), "DMS ändert bei 5 N den Widerstand");
	assert.deepEqual([seen.retry, seen.avoid, seen.topic, seen.text], [1, [item.rewritten], "Sensoren", item.original]);
	assert.equal(await regenerate(item, gen, 2, [item.rewritten]), null); // same as an earlier version
	assert.equal(await regenerate(item, gen, 2, []), null); // identical to the original
	assert.equal(await regenerate(item, gen, 2, []), null); // the abbreviation DMS got lost
	assert.equal(await regenerate(item, gen, 2, []), "DMS: Widerstand sinkt bei 5 N nicht"); // cleaned output
});

test("rememberDecisions: a re-export proposes the final wording, or keeps a rejected original", async () => {
	const cache = new Map<string, string>();
	const { nodes: out } = await rewriteNodes(nodes(), model, opts, cache);
	const items = reviewItems(out, "bullet");
	const results = [
		{ index: 0, accepted: true, text: "Quellen im Überblick" }, // edited
		{ index: 1, accepted: false, text: items[1].rewritten }, // rejected
		{ index: 2, accepted: true, text: items[2].rewritten },
	];
	rememberDecisions(cache, items, results);
	let calls = 0;
	const again = await rewriteNodes(nodes(), async (t) => (calls++, model(t)), opts, cache);
	assert.equal(calls, 0); // everything came from the cache
	assert.equal((again.nodes[0] as any).text, "Quellen im Überblick"); // user's edit
	assert.equal((again.nodes[1] as any).text, "dass die Leerlaufspannung der Quellenspannung entspricht"); // rejected -> original stays
	assert.equal((again.nodes[2] as any).text, "Bei Reihenschaltung addieren sich die Spannungen");
});

// ---------- review step of an export ----------

import { ExportCancelled, ReviewHook, ReviewOutcome, ReviewRequest, reviewRewritten } from "../src/ai/review";

test("reviewRewritten: save applies edits/rejections and remembers them; the dialog gets working 'write again'", async () => {
	const cache = new Map<string, string>();
	const { nodes: rewritten } = await rewriteNodes(nodes(), model, opts, cache);
	let request: ReviewRequest | undefined;
	let regenerated: string | null = null;
	const hook: ReviewHook = {
		options: { style: "bullet" },
		generate: async (t) => (t.retry ? `NEU ${t.text.replace(/^dass /, "")}` : model(t)),
		cache,
		review: async (req): Promise<ReviewOutcome> => {
			request = req;
			regenerated = (await req.regenerate(req.items[1], 1, [req.items[1].rewritten])) as string | null; // bullets: a plain string
			return { action: "save", results: [
				{ index: 0, accepted: true, text: "Quellen" },
				{ index: 1, accepted: true, text: regenerated! },
				{ index: 2, accepted: false, text: req.items[2].rewritten },
			] };
		},
	};
	const final = await reviewRewritten(rewritten, "Meine Notiz", hook);
	assert.equal(request!.title, "Meine Notiz");
	assert.equal(request!.items.length, 3);
	assert.equal(regenerated, "NEU die Leerlaufspannung der Quellenspannung entspricht"); // goes through the provider with retry > 0
	assert.deepEqual(final.map((n) => (n as any).text), [
		"Quellen",
		"NEU die Leerlaufspannung der Quellenspannung entspricht",
		"bei der Reihenschaltung addieren sich die Spannungen", // rejected -> original
		"zu kurz",
	]);
	let calls = 0;
	const again = await rewriteNodes(nodes(), async (t) => (calls++, model(t)), opts, cache);
	assert.equal(calls, 0); // decisions were remembered
	assert.equal((again.nodes[2] as any).text, "bei der Reihenschaltung addieren sich die Spannungen");
});

test("reviewRewritten: 'use originals' restores everything, 'cancel' aborts, no review/no changes = pass-through", async () => {
	const { nodes: rewritten } = await rewriteNodes(nodes(), model, opts);
	const base = { options: { style: "bullet" as const }, generate: model, cache: new Map<string, string>() };

	assert.deepEqual(await reviewRewritten(rewritten, "t", { ...base, review: async () => ({ action: "originals" }) }), nodes());
	assert.equal(base.cache.size, 3); // the rejection is remembered too

	await assert.rejects(reviewRewritten(rewritten, "t", { ...base, review: async () => ({ action: "cancel" }) }), ExportCancelled);

	let asked = 0;
	const never = async (): Promise<ReviewOutcome> => (asked++, { action: "cancel" });
	assert.equal(await reviewRewritten(rewritten, "t", base), rewritten); // review switched off
	const untouched = nodes();
	assert.equal(await reviewRewritten(untouched, "t", { ...base, review: never }), untouched); // nothing changed -> returned as is
	assert.equal(asked, 0); // the dialog is not opened when the AI changed nothing
});
