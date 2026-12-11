import { test } from "node:test";
import assert from "node:assert/strict";
import { ActivityRun, applyRun, normalizeText } from "../src/activity";
import { checkParagraph, splitSentences } from "../src/ai/ground";
import { liveRewrite } from "../src/ai/live";
import { BULLET_EXAMPLES, WRITE_EXAMPLES, cleanBullets, cleanParagraph, extractJson, parsePlan, parseVerdict } from "../src/ai/paragraph-prompts";
import { DEFAULT_PARAGRAPH, ParagraphSettings, Stage, loadParagraph, pipelineFor } from "../src/ai/paragraph-types";
import { groupNodes, paragraphKey, planParagraphs, regenerateParagraph, rewriteParagraphs, writeParagraph } from "../src/ai/paragraphs";
import { AiError, Chat, ChatRequest } from "../src/ai/providers";
import { RewriteOptions } from "../src/ai/rewrite";
import { DEFAULT_AI, loadAi } from "../src/ai/types";
import { BulletTag, Node, renderNote } from "../src/core";
import { setLang, t } from "../src/i18n";

setLang("en");

// ---------- helpers ----------
const B = (text: string, tag: BulletTag = "fact", depth = 0, page = "1"): Node => ({ t: "bullet", depth, text, tag, page });
const H = (text: string, level = 2): Node => ({ t: "heading", level, text });
const opts = (o: Partial<RewriteOptions> = {}): RewriteOptions => ({
	style: "bullet",
	targets: { heading: false, fact: true, example: true, comment: true, note: true },
	minWords: 3,
	concurrency: 1,
	rewrite: true,
	...o,
});
const settings = (o: Partial<ParagraphSettings> = {}): ParagraphSettings => ({ ...DEFAULT_PARAGRAPH, format: "prose", ...o }); // the older tests are about continuous text
const text = (n: Node) => (n as { text: string }).text;

const [GERMAN, ENGLISH] = WRITE_EXAMPLES;
/** The German example as a note: definition, fact, example, own comment (nested under the example). */
const convexity = (): Node[] => [H("Convexity"), B(GERMAN.sources[0], "definition"), B(GERMAN.sources[1]), B(GERMAN.sources[2], "example"), B(GERMAN.sources[3], "comment", 1)];

type Handler = (n: number, req: ChatRequest) => string | Promise<string>;
/** A scripted model: answers per pipeline stage, records every request. */
function model(handlers: Partial<Record<Stage, Handler>>) {
	const calls: { stage: Stage; req: ChatRequest }[] = [];
	const chat: Chat = async (req) => {
		const stage: Stage = req.system.startsWith("You organize") ? "plan" : req.system.startsWith("You check") ? "verify" : req.user.includes("Problems found") ? "revise" : "write";
		const n = calls.filter((c) => c.stage === stage).length;
		calls.push({ stage, req });
		const h = handlers[stage];
		if (!h) throw new Error(`unexpected ${stage} call`);
		return h(n, req);
	};
	return { chat, calls, stages: () => calls.map((c) => c.stage) };
}
const planAll = (ids = [1, 2, 3, 4]) => JSON.stringify({ paragraphs: [{ point: "Convexity", ids, form: "prose" }] });
const allYes = (n: number) => JSON.stringify({ sentences: Array.from({ length: n }, (_, i) => ({ n: i + 1, verdict: "yes", reason: "" })), missing: [] });
const firstTask = (nodes: Node[], s = settings()) => planParagraphs(nodes, opts(), s)[0].group!;

// ---------- the prompt's own examples must pass the checks ----------

test("the writer's examples are clean under the fidelity checks (otherwise the prompt teaches what the guard rejects)", () => {
	for (const ex of WRITE_EXAMPLES) assert.deepEqual(checkParagraph(ex.sources, ex.text, [ex.trail.join(" ")]).flags, []);
});

// ---------- rule based checks ----------

test("checkParagraph: invented numbers are a hard failure; list markers and decimal commas are not numbers", () => {
	const src = ["Der Wirkungsgrad beträgt 3,5 Prozent", "Gemessen bei 20 Grad"];
	assert.deepEqual(checkParagraph(src, "Der Wirkungsgrad beträgt 3,5 Prozent bei 20 Grad.").flags, []);
	assert.deepEqual(checkParagraph(src, "Der Wirkungsgrad beträgt 3.5 Prozent bei 20 Grad.").flags, []);
	const bad = checkParagraph(src, "Der Wirkungsgrad beträgt 3,5 Prozent bei 20 Grad, entdeckt 1936.");
	assert.deepEqual(bad.flags.filter((f) => f.kind === "number").map((f) => [f.text, f.hard]), [["1936", true]]);
	assert.equal(bad.hard, true);
	assert.deepEqual(checkParagraph(["Erstens a", "Zweitens b", "Drittens c"], "1. Erstens a\n2. Zweitens b\n3. Drittens c").flags.filter((f) => f.kind === "number"), []);
});

test("checkParagraph: a changed formula is flagged, an equal one in other notation is not", () => {
	const src = ["Es gilt $x^{1-p}$ für p < 1"];
	assert.deepEqual(checkParagraph(src, "Es gilt $x^{1-p}$ für $p < 1$.").flags.filter((f) => f.kind === "formula"), []);
	assert.equal(checkParagraph(src, "Es gilt $x^{2-p}$ für p < 1.").flags.some((f) => f.kind === "formula" || f.kind === "number"), true);
});

test("checkParagraph: sentences made of new content are flagged, a new lead-in or connectives are not", () => {
	const src = ["Die Funktion ist konvex", "Der Graph liegt unterhalb der Sekante"];
	const ok = checkParagraph(src, "Dabei ist die Funktion konvex. Außerdem liegt der Graph unterhalb der Sekante.");
	assert.deepEqual(ok.flags, []);
	const bad = checkParagraph(src, "Die Funktion ist konvex. Der Beweis nutzt Kompaktheit, Stetigkeit und Differenzierbarkeit des Raumes.");
	assert.equal(bad.flags.filter((f) => f.kind === "novel").length, 1);
	assert.match(bad.flags.find((f) => f.kind === "novel")!.text, /Beweis/);
	assert.equal(bad.hard, false); // one bad sentence is a warning
	const off = checkParagraph(["Kurz"], "Quantenchromodynamik beschreibt starke Wechselwirkung zwischen Quarks mittels Gluonen innerhalb winziger Hadronen, deren Eigenschaften experimentell vermessen wurden.");
	assert.equal(off.hard, true); // mostly new: dropped
});

test("checkParagraph: a dropped source line and a long-winded text are reported", () => {
	const src = ["Die Funktion ist konvex", "Der Graph liegt unterhalb jeder Sekante", "Das Maximum wird am Rand angenommen"];
	const missing = checkParagraph(src, "Die Funktion ist konvex und ihr Graph liegt unterhalb jeder Sekante.");
	assert.deepEqual(missing.flags.map((f) => [f.kind, f.text]), [["missing", "Das Maximum wird am Rand angenommen"]]);
	assert.deepEqual(checkParagraph(["Kurz gesagt"], Array(120).fill("kurz gesagt").join(" ")).flags.some((f) => f.kind === "verbose"), true);
});

test("splitSentences: abbreviations, decimals and list items", () => {
	assert.deepEqual(splitSentences("Das gilt z.B. für Folgen. Der Wert ist 3.5 und fest! Stimmt das?"), ["Das gilt z.B. für Folgen.", "Der Wert ist 3.5 und fest!", "Stimmt das?"]);
	assert.deepEqual(splitSentences("Einleitung:\n\n- Erster Punkt.\n- Zweiter Punkt"), ["Einleitung:", "Erster Punkt.", "Zweiter Punkt"]);
});

// ---------- parsing the model's answers ----------

test("extractJson / parsePlan: tolerant of fences and chatter, strict about ids", () => {
	assert.deepEqual(extractJson('Sure!\n```json\n{"a":1}\n```\nDone'), { a: 1 });
	assert.deepEqual(extractJson("<think>{\"x\":1}</think>{\"a\":2}"), { a: 2 });
	assert.equal(extractJson("no json here"), undefined);
	const ids = [1, 2, 3, 4];
	const plan = parsePlan('```json\n{"paragraphs":[{"point":"A","ids":[3,1,99,3],"form":"list"},{"point":"B","ids":[1,2],"form":"weird"}]}\n```', ids)!;
	assert.deepEqual(plan.paragraphs, [
		{ point: "A", ids: [3, 1], form: "list" },
		{ point: "B", ids: [2, 4], form: "prose" }, // 1 was used already; the forgotten 4 goes to the last paragraph
	]);
	assert.equal(parsePlan("{}", ids), undefined);
	assert.equal(parsePlan('{"paragraphs":[{"ids":[42]}]}', ids), undefined);
	const many = Array.from({ length: 6 }, (_, i) => ({ point: `p${i}`, ids: [i + 1] }));
	assert.equal(parsePlan(JSON.stringify({ paragraphs: many }), [1, 2, 3, 4, 5, 6])!.paragraphs.length, 4); // at most four; the lines of the dropped ones are not lost
});

test("parseVerdict ignores out-of-range numbers and bad verdicts", () => {
	const v = parseVerdict('{"sentences":[{"n":1,"verdict":"no","reason":"added"},{"n":9,"verdict":"no"},{"n":2,"verdict":"maybe"}],"missing":[2,"x",77]}', 2, 4)!;
	assert.deepEqual(v.sentences, [{ n: 1, verdict: "no", reason: "added" }, { n: 2, verdict: "yes", reason: "" }]);
	assert.deepEqual(v.missing, [2]);
	assert.equal(parseVerdict("nonsense", 2, 4), undefined);
});

test("cleanParagraph: headings, fences, labels, list markers and blank lines are normalized", () => {
	const raw = "<think>hmm</think>```markdown\nText:\n## Titel\nErster   Absatz.\n\n\n\n* Punkt eins\n• Punkt zwei\n```";
	assert.equal(cleanParagraph(raw), "Titel\nErster Absatz.\n\n- Punkt eins\n- Punkt zwei");
	assert.equal(cleanParagraph("„Ganz in Anführungszeichen.“"), "Ganz in Anführungszeichen.");
	assert.equal(cleanParagraph("Mit **fett** und \\(x^2\\)."), "Mit **fett** und $x^2$.");
});

// ---------- grouping ----------

test("groupNodes: headings and images end a group, questions stay bullets after the paragraph, nested bullets stay together", () => {
	const nodes: Node[] = [
		H("A"), B("eins eins eins"), B("zwei zwei zwei"), B("Frage?", "question"), B("drei drei drei"),
		{ t: "image", key: "K", pageIndex: 0, rect: null },
		B("vier vier vier"), B("fünf fünf fünf"),
		H("B", 3), B("sechs"),
	];
	const g = groupNodes(nodes, { maxBullets: 8, maxWords: 350, include: (n) => n.tag !== "question" });
	assert.deepEqual(g.map((x) => [x.members, x.passthrough, x.trail]), [
		[[1, 2, 4], [3], ["A"]],
		[[6, 7], [], ["A"]],
	]); // "sechs" alone is a tiny group and left as it is
	const long = [H("X"), ...Array.from({ length: 7 }, (_, i) => B(`Punkt ${i} ${i} ${i}`, "fact", 0, String(1 + Math.floor(i / 4)))), B("Kind eins", "comment", 1), B("Kind zwei", "comment", 1)];
	const split = groupNodes(long, { maxBullets: 4, maxWords: 350, include: () => true });
	assert.deepEqual(split.map((x) => x.members), [[1, 2, 3, 4], [5, 6, 7, 8, 9]]); // cut at the page change; the nested comments stay with their bullet
});

test("groupNodes: the trail follows the heading levels; maxWords also cuts", () => {
	const nodes: Node[] = [H("A", 1), H("B", 2), B("a a a"), B("b b b"), H("C", 2), B("c c c"), B("d d d")];
	assert.deepEqual(groupNodes(nodes, { maxBullets: 8, maxWords: 350, include: () => true }).map((x) => x.trail), [["A", "B"], ["A", "C"]]);
	const words = [H("W"), B(Array(200).fill("w").join(" ")), B(Array(200).fill("w").join(" "))];
	assert.equal(groupNodes(words, { maxBullets: 8, maxWords: 350, include: () => true }).length, 2);
});

test("planParagraphs: numbered sources, parents, display text, math flag, cache signature", () => {
	const [item] = planParagraphs(convexity(), opts(), settings({ thinking: true }), "ollama · m");
	const g = item.group!;
	assert.equal(item.kind, "paragraph");
	assert.equal(item.index, 1);
	assert.deepEqual(g.sources.map((s) => [s.id, s.tag, s.depth, s.parent]), [[1, "definition", 0, undefined], [2, "fact", 0, undefined], [3, "example", 0, undefined], [4, "comment", 1, 3]]);
	assert.equal(g.math, true);
	assert.equal(g.sig, "balanced|think|prose|ollama · m");
	assert.equal(g.format, "prose");
	assert.match(item.task.text, /^• Eine Funktion/);
	assert.match(item.task.text, /\n {2}• Zweite Ableitung/);
	assert.notEqual(paragraphKey(g), paragraphKey({ ...g, sig: "fast|plain|m" }));
	assert.deepEqual(planParagraphs([H("A"), B("allein")], opts(), settings()), []);
});

// ---------- the pipeline for one paragraph ----------

test("balanced: plan -> write -> verify, three calls, clean result; requests carry the paragraph context and budget", async () => {
	const m = model({ plan: () => planAll(), write: () => GERMAN.text, verify: () => allYes(3) });
	const stages: Stage[] = [];
	const r = await writeParagraph(firstTask(convexity()), { chat: m.chat, settings: settings(), onStage: (s) => stages.push(s) });
	assert.deepEqual([r.text, r.flags, r.calls, r.rejected], [GERMAN.text, [], 3, undefined]);
	assert.deepEqual(m.stages(), ["plan", "write", "verify"]);
	assert.deepEqual(stages, ["plan", "write", "verify"]);
	const write = m.calls[1].req;
	assert.equal(write.numCtx, 8192);
	assert.equal(write.think, false);
	assert.equal(write.sampling, "first");
	assert.ok(write.maxTokens >= 300 && write.maxTokens <= 1800);
	assert.match(write.user, /Outline/);
	assert.match(write.user, /\[2\] \(fact\) Der Graph/);
	assert.match(write.user, /\[4\] \(own comment, part of 3\) Zweite Ableitung/);
	assert.match(write.user, /Section: Convexity/);
	assert.match(write.system, /formulas/); // the math hint, because the sources contain formulas
});

test("fast: a single call, deterministic checks only", async () => {
	const m = model({ write: () => GERMAN.text });
	const r = await writeParagraph(firstTask(convexity()), { chat: m.chat, settings: settings({ quality: "fast" }) });
	assert.deepEqual([r.text, r.calls], [GERMAN.text, 1]);
	assert.deepEqual(pipelineFor("fast"), { plan: false, verify: false, revisions: 1 });
});

test("an invented number is caught and fixed in a revision that is told exactly what was wrong", async () => {
	const bad = GERMAN.text.replace("Dabei liegt", "Seit 1936 liegt");
	const m = model({ plan: () => planAll(), write: () => bad, revise: () => GERMAN.text, verify: () => allYes(3) });
	const r = await writeParagraph(firstTask(convexity()), { chat: m.chat, settings: settings() });
	assert.deepEqual([r.text, r.flags, r.rejected], [GERMAN.text, [], undefined]);
	assert.deepEqual(m.stages(), ["plan", "write", "revise", "verify"]); // no verifier call for a text that is already unusable
	const revise = m.calls[2].req.user;
	assert.match(revise, /Previous text:\nEine Funktion/);
	assert.match(revise, /The number "1936" is not in the source lines/);
});

test("a hallucination that survives the revisions rejects the paragraph: the bullets stay", async () => {
	const bad = GERMAN.text.replace("Dabei liegt", "Seit 1936 liegt");
	const m = model({ plan: () => planAll(), write: () => bad, revise: () => bad });
	const r = await writeParagraph(firstTask(convexity()), { chat: m.chat, settings: settings({ quality: "thorough" }) });
	assert.deepEqual([r.text, r.rejected, r.flags.some((f) => f.kind === "number" && f.hard)], ["", true, true]);
	assert.deepEqual(m.stages(), ["plan", "write", "revise", "revise"]); // thorough: two revisions
});

test("the verifier's findings trigger a revision; the best version wins; a dropped bullet is asked for", async () => {
	const lossy = "Eine Funktion $f$ heißt **konvex**, wenn $f(\\lambda x + (1-\\lambda) y) \\le \\lambda f(x) + (1-\\lambda) f(y)$ für alle $\\lambda \\in [0,1]$ gilt. Dabei liegt der Graph einer konvexen Funktion unterhalb jeder Sekante.";
	const m = model({
		plan: () => planAll(),
		write: () => lossy, // the example and the comment are missing
		verify: (n) => (n === 0 ? JSON.stringify({ sentences: [{ n: 1, verdict: "yes" }, { n: 2, verdict: "no", reason: "adds a claim" }], missing: [3] }) : allYes(3)),
		revise: () => GERMAN.text,
	});
	const r = await writeParagraph(firstTask(convexity()), { chat: m.chat, settings: settings() });
	assert.equal(r.text, GERMAN.text);
	assert.deepEqual(r.flags, []);
	const problems = m.calls.find((c) => c.stage === "revise")!.req.user;
	assert.match(problems, /not \(fully\) supported by the source lines \(adds a claim\)/);
	assert.match(problems, /Content of this source is missing from the text: "\$f\(x\) = x\^2\$ ist konvex"/);
});

test("if every version has findings, the lightest is kept and the findings are reported as warnings", async () => {
	const lossy = GERMAN.text.replace(" Dabei liegt der Graph einer konvexen Funktion unterhalb jeder Sekante.", "");
	const m = model({ plan: () => planAll(), write: () => lossy, revise: () => lossy, verify: () => allYes(2) });
	const r = await writeParagraph(firstTask(convexity()), { chat: m.chat, settings: settings() });
	assert.equal(r.text, lossy);
	assert.equal(r.rejected, undefined);
	assert.deepEqual(r.flags.map((f) => f.kind), ["missing"]);
});

test("unreadable plan or verdict do not break the run", async () => {
	const m = model({ plan: () => "I think we should group them.", write: () => GERMAN.text, verify: () => "Looks fine to me!" });
	const r = await writeParagraph(firstTask(convexity()), { chat: m.chat, settings: settings() });
	assert.deepEqual([r.text, r.flags, r.calls], [GERMAN.text, [], 3]);
	assert.match(m.calls[1].req.user, /1\. "" \(prose\) using lines \[1, 2, 3, 4\]/); // the fallback plan: one paragraph with every line
});

test("thinking: switched on for every call with a larger budget; an empty answer (reasoning ate the budget) is retried without", async () => {
	const m = model({ plan: () => planAll(), write: () => GERMAN.text, verify: () => allYes(3) });
	await writeParagraph(firstTask(convexity()), { chat: m.chat, settings: settings({ thinking: true }) });
	assert.ok(m.calls.every((c) => c.req.think === true));
	const plain = model({ plan: () => planAll(), write: () => GERMAN.text, verify: () => allYes(3) });
	await writeParagraph(firstTask(convexity()), { chat: plain.chat, settings: settings() });
	assert.ok(m.calls[1].req.maxTokens >= plain.calls[1].req.maxTokens + 3000);

	let first = true;
	const reqs: boolean[] = [];
	const chat: Chat = async (req) => {
		reqs.push(!!req.think);
		if (req.think && first && req.user.includes("Write the text now")) { first = false; throw new AiError(t("aiErrEmpty")); }
		return req.system.startsWith("You organize") ? planAll() : req.system.startsWith("You check") ? allYes(3) : GERMAN.text;
	};
	const r = await writeParagraph(firstTask(convexity()), { chat, settings: settings({ thinking: true }) });
	assert.equal(r.text, GERMAN.text);
	assert.equal(r.calls, 4); // the retry counts
	assert.deepEqual(reqs, [true, true, false, true]);
});

test("a network error is not swallowed", async () => {
	const chat: Chat = async () => {
		throw new AiError("server down", 500);
	};
	await assert.rejects(writeParagraph(firstTask(convexity()), { chat, settings: settings() }), /server down/);
});

test("write it again: sampling varies and the earlier versions are given to the model", async () => {
	const m = model({ plan: () => planAll(), write: () => GERMAN.text, verify: () => allYes(3) });
	await regenerateParagraph(firstTask(convexity()), ["frühere Fassung A", "frühere Fassung B", "frühere Fassung C"], { chat: m.chat, settings: settings() });
	const write = m.calls.find((c) => c.stage === "write")!.req;
	assert.equal(write.sampling, "retry");
	assert.match(write.user, /Fassung B/);
	assert.match(write.user, /Fassung C/);
	assert.doesNotMatch(write.user, /Fassung A/); // the last two
	assert.equal(m.calls.find((c) => c.stage === "plan")!.req.sampling, "first");
});

// ---------- a whole note ----------

const note = (): Node[] => [H("Convexity"), ...convexity().slice(1), B("Warum gilt das?", "question"), H("Sorting"), ...ENGLISH.sources.map((s) => B(s))];

test("rewriteParagraphs: bullets become paragraphs in place; stages, hooks, cache and stats", async () => {
	const m = model({
		plan: (_, r) => (r.user.includes("Bubble") ? planAll().replace("[1,2,3,4]", "[1,2,3,4]") : planAll()),
		write: (_, r) => (r.user.includes("Bubble") ? ENGLISH.text : GERMAN.text),
		verify: (_, r) => allYes(r.user.includes("S6") ? 6 : r.user.includes("S4") ? 4 : 3),
	});
	const events: string[] = [];
	const cache = new Map<string, string>();
	const hooks = {
		planned: (items: unknown[]) => events.push(`planned ${items.length}`),
		started: (i: number) => events.push(`start ${i}`),
		stage: (i: number, s: string) => events.push(`${i}:${s}`),
		finished: (i: number, r: { state: string; calls?: number }) => events.push(`done ${i} ${r.state} ${r.calls}`),
	};
	const { nodes, stats } = await rewriteParagraphs(note(), m.chat, opts(), settings(), cache, hooks);
	assert.deepEqual(nodes.map((n) => n.t), ["heading", "paragraph", "bullet", "heading", "paragraph"]); // the question stays a bullet, right after the paragraph
	const p = nodes[1] as Extract<Node, { t: "paragraph" }>;
	assert.equal(p.text, GERMAN.text);
	assert.equal(p.sources.length, 4);
	assert.equal(text(nodes[2]), "Warum gilt das?");
	assert.equal(text(nodes[4]), ENGLISH.text);
	assert.deepEqual(stats, { total: 2, rewritten: 2, kept: 0, failed: 0, cached: 0 });
	assert.deepEqual(events.filter((e) => /^(planned|start|done)/.test(e)), ["planned 2", "start 1", "done 1 done 3", "start 7", "done 7 done 3"]);
	assert.deepEqual(events.filter((e) => e.startsWith("1:")), ["1:plan", "1:write", "1:verify"]);

	const again = model({});
	const second = await rewriteParagraphs(note(), again.chat, opts(), settings(), cache);
	assert.equal(again.calls.length, 0); // answered from the cache
	assert.equal(second.stats.cached, 2);
	assert.equal(text(second.nodes[1]), GERMAN.text);
});

test("rewriteParagraphs: a rejected paragraph leaves its bullets; failures in a row stop the run", async () => {
	const bad = GERMAN.text.replace("Dabei liegt", "Seit 1936 liegt");
	const m = model({ plan: () => planAll(), write: (_, r) => (r.user.includes("Bubble") ? ENGLISH.text : bad), revise: () => bad, verify: () => allYes(3) });
	const reasons: unknown[] = [];
	const { nodes, stats } = await rewriteParagraphs(note(), m.chat, opts(), settings(), new Map(), { finished: (_i: number, r) => reasons.push(r.state, r.flags?.some((f) => f.hard)) });
	assert.deepEqual(nodes.map((n) => n.t), ["heading", "bullet", "bullet", "bullet", "bullet", "bullet", "heading", "paragraph"]);
	assert.equal(stats.kept, 1);
	assert.deepEqual(reasons.slice(0, 2), ["kept", true]);
	const cache = new Map<string, string>();
	await rewriteParagraphs(note(), m.chat, opts(), settings(), cache);
	assert.equal(cache.size, 1); // only the accepted paragraph is remembered

	const down: Chat = async () => {
		throw new AiError("ECONNREFUSED");
	};
	const many: Node[] = [];
	for (let i = 0; i < 5; i++) many.push(H(`S${i}`), B("eins eins eins"), B("zwei zwei zwei"));
	await assert.rejects(rewriteParagraphs(many, down, opts(), settings(), new Map()), /ECONNREFUSED/);
});

test("rewriteParagraphs: a hand-written group is skipped, a stopped run starts nothing new", async () => {
	const m = model({ plan: () => planAll(), write: () => GERMAN.text, verify: () => allYes(3) });
	const r = await rewriteParagraphs(note(), m.chat, opts(), settings(), new Map(), { skip: (i: number) => i === 1 });
	assert.equal(r.stats.kept, 1);
	assert.deepEqual(r.nodes.map((n) => n.t).slice(0, 3), ["heading", "bullet", "bullet"]);
	const stopped = await rewriteParagraphs(note(), m.chat, opts(), settings(), new Map(), { stopped: () => true });
	assert.equal(stopped.stats.rewritten, 0);
});

// ---------- rendering ----------

const rendered = (nodes: Node[], meta: object = {}) => renderNote({ nodes }, { tags: [], attachmentKey: "K", sourceLabel: "x", footer: false, ...meta }, new Map());

test("renderNote: a paragraph is one list item, a list becomes sub-items, the sources go into a folded callout", () => {
	const para = { t: "paragraph" as const, text: ENGLISH.text, sources: ENGLISH.sources.map((s) => B(s)) as any };
	const out = rendered([H("Sorting", 2), para]);
	assert.equal(out, [
		"- ## Sorting",
		"\t- Three classic comparison sorts exist:",
		"\t\t- **Bubble sort** repeatedly swaps neighbouring elements.",
		"\t\t- **Merge sort** splits the data, sorts both halves and merges them.",
		"\t\t- **Quick sort** partitions the data around a pivot.",
		"\t- Every comparison sort needs $\\Omega(n \\log n)$ comparisons in the worst case.",
		"\t\t> [!quote]- Source bullets (4)",
		"\t\t> - Bubble sort: repeatedly swaps neighbours",
		"\t\t> - Merge sort: splits, sorts both halves, merges",
		"\t\t> - Quick sort: partitions around a pivot",
		"\t\t> - Comparison sorts need Ω(n log n) comparisons in the worst case",
		"",
	].join("\n"));
	assert.ok(!rendered([H("Sorting", 2), para], { paragraphSources: false }).includes("[!quote]"));
	const withPages = rendered([para], { pageLinks: "all" });
	assert.match(withPages, /zotero:\/\/open-pdf\/library\/items\/K\?page=1\)/);
});

test("renderNote: nested sources keep their depth in the callout", () => {
	const out = rendered([{ t: "paragraph", text: "Ein Absatz.", sources: [B("Oben", "definition"), B("Unten", "comment", 1)] as any }]);
	assert.match(out, /> - Definition Oben|> - .*Oben/);
	assert.match(out, /> {3}- Unten/);
});

// ---------- the activity center and the live run ----------

test("live run: paragraphs appear as rows with stages, flags and sources; hand edits keep their line breaks; a rejected group keeps its bullets", async () => {
	const bad = GERMAN.text.replace("Dabei liegt", "Seit 1936 liegt");
	const m = model({
		plan: () => planAll(),
		write: (_, r) => (r.user.includes("Bubble") ? ENGLISH.text.replace("Every comparison", "Every comparison sort or any other") : bad),
		revise: () => bad,
		verify: () => allYes(6),
	});
	const seen: string[] = [];
	const out = await liveRewrite(note(), "Notes", {
		generate: async () => "",
		options: opts(),
		cache: new Map(),
		paragraphs: { chat: m.chat, settings: settings() },
		show: async (run) => {
			run.subscribe(() => run.rows.forEach((r, i) => r.stage && seen.push(`${i}:${r.stage}`)));
			await new Promise<void>((resolve) => { const off = run.subscribe(() => run.phase === "done" && (off(), resolve())); });
			assert.deepEqual(run.rows.map((r) => [r.item.kind, r.state]), [["paragraph", "kept"], ["paragraph", "done"]]);
			assert.equal(run.rows[0].flags.some((f) => f.kind === "number" && f.hard), true); // why it was rejected
			assert.equal(run.rows[1].calls, 3);
			run.edit(1, "Erste Zeile.\n\n\n\n- Punkt A\n-   Punkt B  ");
			assert.equal(run.rows[1].text, "Erste Zeile.\n\n- Punkt A\n- Punkt B");
			assert.deepEqual(run.rows[1].flags, []); // the findings belonged to the model's version
			return { action: "save", results: run.results() };
		},
	});
	assert.ok(seen.includes("0:plan") && seen.includes("0:write"));
	assert.deepEqual(out.map((n) => n.t), ["heading", "bullet", "bullet", "bullet", "bullet", "bullet", "heading", "paragraph"]);
	assert.equal(text(out[7]), "Erste Zeile.\n\n- Punkt A\n- Punkt B");
});

test("live run: 'write again' returns the new text with its findings", async () => {
	const m = model({ plan: () => planAll(), write: () => GERMAN.text, verify: () => allYes(3) });
	let again: unknown;
	await liveRewrite(convexity(), "Notes", {
		generate: async () => "",
		options: opts(),
		cache: new Map(),
		paragraphs: { chat: m.chat, settings: settings() },
		show: async (run, regenerate) => {
			await new Promise<void>((resolve) => { const off = run.subscribe(() => run.phase === "done" && (off(), resolve())); });
			again = await regenerate(run.rows[0].item, 1, ["eine ganz andere frühere Fassung"]);
			assert.equal(await regenerate(run.rows[0].item, 2, [GERMAN.text]), null); // identical to an earlier version: nothing new
			return { action: "cancel" };
		},
	}).catch(() => undefined);
	assert.deepEqual(again, { text: GERMAN.text, flags: [] });
});

test("applyRun: accepted paragraphs replace their bullets, discarded ones leave them", () => {
	const nodes = note();
	const run = new ActivityRun("x", {});
	run.plan(planParagraphs(nodes, opts(), settings()));
	run.finish(1, { state: "done", text: GERMAN.text, ms: 1, cached: false, flags: [] });
	run.finish(7, { state: "done", text: ENGLISH.text, ms: 1, cached: false, flags: [] });
	run.setAccepted(1, false); // the user switches the second one off
	const out = applyRun(nodes, run.rows, run.results());
	assert.deepEqual(out.map((n) => n.t), ["heading", "paragraph", "bullet", "heading", "bullet", "bullet", "bullet", "bullet"]);
});

// ---------- settings ----------

test("settings: mode and paragraph options are loaded with safe defaults", () => {
	assert.equal(DEFAULT_AI.mode, "bullets");
	assert.deepEqual(loadAi({}).paragraph, DEFAULT_PARAGRAPH);
	assert.equal(loadAi({ mode: "paragraphs" }).mode, "paragraphs");
	assert.equal(loadAi({ mode: "nonsense" }).mode, "bullets");
	assert.deepEqual(loadParagraph({ format: "prose", quality: "thorough", thinking: true, maxBullets: 99, sources: false }), { format: "prose", quality: "thorough", thinking: true, maxBullets: 20, sources: false });
	assert.equal(loadParagraph({}).format, "bullets"); // the default stays with bullets
	assert.equal(loadParagraph({ format: "poem" }).format, "bullets");
	assert.deepEqual(loadParagraph({ quality: "x", maxBullets: 1, thinking: "yes" }), { ...DEFAULT_PARAGRAPH, maxBullets: 3 });
});

// ---------- output form: structured bullets ----------

const bulletSettings = (o: Partial<ParagraphSettings> = {}) => settings({ format: "bullets", ...o });
const [BULLETS_DE, BULLETS_EN] = BULLET_EXAMPLES;

test("bullets: the writer's examples pass the same fidelity checks as real output", () => {
	for (const ex of BULLET_EXAMPLES) assert.deepEqual(checkParagraph(ex.sources, ex.text, [ex.trail.join(" ")]).flags, []);
	for (const ex of BULLET_EXAMPLES) assert.equal(cleanBullets(ex.text), ex.text); // and they are already in the canonical shape
});

test("cleanBullets: markers, indentation, labels, fences, headings and prose lines become one clean list", () => {
	assert.equal(
		cleanBullets("<think>x</think>```markdown\nList:\n## Titel\n* Oben\n    * Unten A\n    • Unten B\n        - Ganz unten\n\n1. Zweiter Oberpunkt\nEine Zeile ohne Marker\n```"),
		["- Titel", "- Oben", "  - Unten A", "  - Unten B", "    - Ganz unten", "- Zweiter Oberpunkt", "- Eine Zeile ohne Marker"].join("\n")
	);
	assert.equal(cleanBullets("- A\n\t- B\n\t\t- C\n\t\t\t- D"), "- A\n  - B\n    - C\n    - D"); // three levels at most
	assert.equal(cleanBullets("    - Eingerückt ohne Eltern\n- Zweiter"), "- Eingerückt ohne Eltern\n- Zweiter"); // never deeper than the line above + 1
	assert.equal(cleanBullets("- Mit \\(x^2\\) und $$y$$"), "- Mit $x^2$ und $y$");
});

test("bullets: planning allows more items, the prompts ask for a compact list, the answer is normalized", async () => {
	const six = JSON.stringify({ paragraphs: Array.from({ length: 6 }, (_, i) => ({ point: `p${i}`, ids: [i + 1] })) });
	assert.equal(parsePlan(six, [1, 2, 3, 4, 5, 6], 8)!.paragraphs.length, 6);
	const m = model({
		plan: () => planAll(),
		write: () => "* **Konvexe Funktion** $f$: $f(\\lambda x + (1-\\lambda) y) \\le \\lambda f(x) + (1-\\lambda) f(y)$ für alle $\\lambda \\in [0,1]$\n    * Graph liegt unterhalb jeder Sekante\n    * Beispiel: $f(x) = x^2$ ist konvex\n        * Anmerkung: zweite Ableitung ist $2 > 0$",
		verify: () => allYes(4),
	});
	const task = firstTask(convexity(), bulletSettings());
	assert.equal(task.format, "bullets");
	const r = await writeParagraph(task, { chat: m.chat, settings: bulletSettings() });
	assert.deepEqual([r.text, r.flags, r.calls], [BULLETS_DE.text, [], 3]);
	const [plan, write] = m.calls;
	assert.match(plan.req.system, /structured bullet list/);
	assert.doesNotMatch(plan.req.system, /"form"/); // no prose/list choice in bullet mode
	assert.match(write.req.system, /Output a Markdown list/);
	assert.match(write.req.system, /telegram-like/);
	assert.doesNotMatch(write.req.system, /two to five sentences/);
	assert.match(write.req.user, /one top-level bullet per item/);
	assert.match(write.req.user, /Write the bullet list now/);
	assert.doesNotMatch(write.req.user, /\(prose\)/);
});

test("bullets: a revision asks for the corrected list; the same checks reject what was invented", async () => {
	const bad = BULLETS_DE.text.replace("Graph liegt", "Seit 1936 liegt der Graph");
	const m = model({ plan: () => planAll(), write: () => bad, revise: () => BULLETS_DE.text, verify: () => allYes(4) });
	const r = await writeParagraph(firstTask(convexity(), bulletSettings()), { chat: m.chat, settings: bulletSettings() });
	assert.equal(r.text, BULLETS_DE.text);
	assert.match(m.calls.find((c) => c.stage === "revise")!.req.user, /Write the complete corrected list/);
	const stuck = model({ plan: () => planAll(), write: () => bad, revise: () => bad });
	const rejected = await writeParagraph(firstTask(convexity(), bulletSettings()), { chat: stuck.chat, settings: bulletSettings() });
	assert.deepEqual([rejected.rejected, rejected.text], [true, ""]);
});

test("bullets: the cache and the signature depend on the output form", () => {
	const a = firstTask(convexity(), bulletSettings());
	const b = firstTask(convexity(), settings());
	assert.notEqual(paragraphKey(a), paragraphKey(b));
	assert.match(a.sig, /\|bullets\|/);
});

test("renderNote: a bullet-format result becomes ordinary outline bullets (2 or 4 spaces of indentation both work)", () => {
	const sources = BULLETS_EN.sources.map((s) => B(s)) as any;
	const out = rendered([H("Sorting", 2), { t: "paragraph", format: "bullets", text: BULLETS_EN.text, sources }]);
	assert.equal(out, [
		"- ## Sorting",
		"\t- Comparison sorts: three classic algorithms",
		"\t\t- **Bubble sort**: repeatedly swaps neighbours",
		"\t\t- **Merge sort**: splits, sorts both halves, merges",
		"\t\t- **Quick sort**: partitions around a pivot",
		"\t- Lower bound: $\\Omega(n \\log n)$ comparisons in the worst case",
		"\t\t> [!quote]- Source bullets (4)",
		"\t\t> - Bubble sort: repeatedly swaps neighbours",
		"\t\t> - Merge sort: splits, sorts both halves, merges",
		"\t\t> - Quick sort: partitions around a pivot",
		"\t\t> - Comparison sorts need Ω(n log n) comparisons in the worst case",
		"",
	].join("\n"));
	const wide = rendered([H("S", 2), { t: "paragraph", format: "bullets", text: "- Oben\n    - Unten\n        - Ganz unten", sources: [] }]);
	assert.equal(wide, "- ## S\n\t- Oben\n\t\t- Unten\n\t\t\t- Ganz unten\n");
});

test("bullets: end to end - sources become one structured list in place; hand edits keep their indentation", async () => {
	const m = model({ plan: () => planAll(), write: () => BULLETS_DE.text, verify: () => allYes(4) });
	let edited = "";
	const out = await liveRewrite(convexity(), "Notes", {
		generate: async () => "",
		options: opts(),
		cache: new Map(),
		paragraphs: { chat: m.chat, settings: bulletSettings() },
		show: async (run) => {
			await new Promise<void>((resolve) => { const off = run.subscribe(() => run.phase === "done" && (off(), resolve())); });
			assert.equal(run.rows[0].text, BULLETS_DE.text);
			run.edit(0, "- Oben\n\t- Unten  \n   - Auch unten\n- Zweiter  Punkt");
			edited = run.rows[0].text;
			return { action: "save", results: run.results() };
		},
	});
	assert.equal(edited, "- Oben\n  - Unten\n   - Auch unten\n- Zweiter Punkt"); // the user's own indentation is kept (a tab counts as two spaces)
	assert.deepEqual(out.map((n) => n.t), ["heading", "paragraph"]);
	assert.equal((out[1] as any).format, "bullets");
	assert.match(rendered(out), /^- ## Convexity\n\t- Oben\n\t\t- Unten\n\t\t\t- Auch unten\n\t- Zweiter Punkt\n/); // 2 and 3 spaces are two different levels
});

test("normalizeText: a bullet list keeps its indentation, prose loses it", () => {
	assert.equal(normalizeText("paragraph", "- A\n\t- B   b\n    - C\n\nText   mit   Lücken"), "- A\n  - B b\n    - C\n\nText mit Lücken");
	assert.equal(normalizeText("fact", "  viele   Leerzeichen \n hier "), "viele Leerzeichen hier");
});
