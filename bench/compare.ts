// `npm run compare`: per-bullet mode against paragraph mode.
//   1. Cost: real prompts of the plugin on a sample lecture -> model calls, tokens, estimated time (hardware is ASSUMED, see HARDWARE).
//   2. Guards: the same typical errors injected into both modes -> what the rule based checks catch.
//   3. Real run (optional): OLLAMA_MODEL=gemma3:12b [OLLAMA_URL=http://127.0.0.1:11434] [THINK=1] [QUALITY=fast|balanced|thorough]
//      runs both modes against your model, prints time, calls, findings and writes both notes to bench/out/ for you to read side by side.
import { mkdirSync, writeFileSync } from "node:fs";
import { checkParagraph } from "../src/ai/ground";
import { writeParagraph, planParagraphs, rewriteParagraphs } from "../src/ai/paragraphs";
import { DEFAULT_PARAGRAPH, Stage } from "../src/ai/paragraph-types";
import { accept, chatPrompt } from "../src/ai/prompts";
import { Chat, ChatRequest, Http, makeChat, makeGenerate } from "../src/ai/providers";
import { RewriteOptions, rewriteNodes } from "../src/ai/rewrite";
import { DEFAULT_AI } from "../src/ai/types";
import { BulletTag, Node, renderNote } from "../src/core";
import { setLang } from "../src/i18n";
import { hasMath } from "../src/math";

setLang("en");

// ---------- the sample lecture: 5 sections, 40 bullets ----------
type Row = [BulletTag, string, number?];
const LECTURE: [string, Row[]][] = [
	["Konvexität", [
		["definition", "Eine Funktion f heißt konvex, wenn $f(\\lambda x + (1-\\lambda) y) \\le \\lambda f(x) + (1-\\lambda) f(y)$ für alle $\\lambda \\in [0,1]$ gilt"],
		["fact", "Graph liegt unterhalb jeder Sekante"], ["fact", "Lokales Minimum einer konvexen Funktion ist global"], ["fact", "Summe konvexer Funktionen ist konvex"],
		["example", "$f(x) = x^2$ ist konvex"], ["comment", "Zweite Ableitung ist 2 > 0", 1],
		["fact", "Für zweimal differenzierbare f gilt: konvex genau dann, wenn $f'' \\ge 0$"], ["example", "$f(x) = |x|$ ist konvex, aber nicht differenzierbar in 0"],
	]],
	["Erwartungswert", [
		["definition", "Der Erwartungswert einer diskreten Zufallsvariable ist $E[X] = \\sum_i x_i p_i$"], ["fact", "Linearität: $E[aX + b] = aE[X] + b$"], ["fact", "Gilt auch für abhängige Variablen"],
		["example", "Würfel: $E[X] = 3{,}5$"], ["fact", "Varianz: $\\mathrm{Var}(X) = E[X^2] - E[X]^2$"], ["fact", "Standardabweichung ist Wurzel der Varianz"],
		["example", "Würfel: Varianz ca. 2,92"], ["comment", "Beim Würfel Klausur 2022 abgefragt"],
	]],
	["Eigenwerte", [
		["definition", "Ein Vektor $v \\ne 0$ mit $Av = \\lambda v$ heißt Eigenvektor, $\\lambda$ Eigenwert"], ["fact", "Eigenwerte sind Nullstellen des charakteristischen Polynoms $\\det(A - \\lambda I)$"],
		["fact", "Eine $n \\times n$-Matrix hat höchstens $n$ verschiedene Eigenwerte"], ["fact", "Symmetrische Matrizen haben reelle Eigenwerte"],
		["fact", "Eigenvektoren zu verschiedenen Eigenwerten sind linear unabhängig"], ["example", "Diagonalmatrix mit Einträgen 2 und 3 hat Eigenwerte 2 und 3"],
		["fact", "Spur ist Summe der Eigenwerte"], ["fact", "Determinante ist Produkt der Eigenwerte"],
	]],
	["Ohmsches Gesetz", [
		["definition", "Ohmsches Gesetz: $U = R \\cdot I$"], ["fact", "Einheit des Widerstands ist Ohm ($\\Omega$)"], ["example", "Bei 12 V und 4 A ergibt sich $R = 3\\,\\Omega$"],
		["fact", "Reihenschaltung: $R_{ges} = R_1 + R_2$"], ["fact", "Parallelschaltung: $1/R_{ges} = 1/R_1 + 1/R_2$"], ["fact", "Leistung $P = U \\cdot I$"],
		["example", "230 V Steckdose mit 10 A: maximal 2300 W"], ["comment", "Sicherung beachten"],
	]],
	["Sortieren", [
		["fact", "Bubble Sort vertauscht benachbarte Elemente"], ["fact", "Laufzeit im Worst Case $O(n^2)$"], ["fact", "Merge Sort teilt, sortiert Hälften und mischt"],
		["fact", "Laufzeit $O(n \\log n)$ in jedem Fall"], ["fact", "Merge Sort braucht zusätzlichen Speicher"], ["fact", "Quick Sort partitioniert um ein Pivot-Element"],
		["fact", "Worst Case $O(n^2)$, im Mittel $O(n \\log n)$"], ["definition", "Stabil: gleiche Schlüssel behalten ihre Reihenfolge"],
	]],
];
const lecture = (): Node[] =>
	LECTURE.flatMap(([h, rows], s): Node[] => [{ t: "heading", level: 2, text: h }, ...rows.map(([tag, text, depth = 0]): Node => ({ t: "bullet", depth, tag, text, page: String(s + 1) }))]);

const OPTS: RewriteOptions = { style: "bullet", targets: { heading: false, fact: true, example: true, comment: true, note: true }, minWords: 3, concurrency: 2, rewrite: true, math: true };
const tokens = (s: string) => Math.ceil(s.length / 3.4); // rough: German text with LaTeX
const f = (n: number, d = 0) => n.toFixed(d);

// ---------- 1. cost ----------
interface Call { stage: string; system: string; user: string; out: string }

async function perBulletCalls(): Promise<Call[]> {
	const calls: Call[] = [];
	await rewriteNodes(lecture(), async (task) => {
		const { system, user } = chatPrompt(task);
		const out = task.text.split(/\s+/).slice(0, Math.max(3, Math.round(task.text.split(/\s+/).length * 0.8))).join(" ");
		calls.push({ stage: "bullet", system, user, out });
		return out;
	}, OPTS);
	return calls;
}

/** Paragraph pipeline with a scripted model; `revised` = the verifier finds a problem and one revision runs. */
async function paragraphCalls(quality: "fast" | "balanced" | "thorough", revised: boolean): Promise<Call[][]> {
	const groups = planParagraphs(lecture(), OPTS, { ...DEFAULT_PARAGRAPH, quality });
	const perGroup: Call[][] = [];
	for (const item of groups) {
		const g = item.group!;
		const calls: Call[] = [];
		const joined = g.sources.map((s) => s.text).join(" ");
		let verifies = 0;
		const chat: Chat = async (req) => {
			const stage: Stage = req.system.startsWith("You organize") ? "plan" : req.system.startsWith("You check") ? "verify" : req.user.includes("Problems found") ? "revise" : "write";
			const out =
				stage === "plan" ? JSON.stringify({ paragraphs: [{ point: g.trail.join(" "), ids: g.sources.map((s) => s.id), form: "prose" }] })
				: stage === "verify" ? JSON.stringify({ sentences: [{ n: 1, verdict: revised && verifies++ === 0 ? "no" : "yes", reason: revised ? "added claim" : "" }], missing: [] })
				: joined;
			calls.push({ stage, system: req.system, user: req.user, out });
			return out;
		};
		await writeParagraph(g, { chat, settings: { ...DEFAULT_PARAGRAPH, quality } });
		perGroup.push(calls);
	}
	return perGroup;
}

interface Hardware { name: string; prefill: number; decode: number; overhead: number }
const HARDWARE: Hardware[] = [
	{ name: "GPU, ~12B model", prefill: 1500, decode: 40, overhead: 0.15 },
	{ name: "laptop CPU, ~4B model", prefill: 120, decode: 8, overhead: 0.3 },
];
const seconds = (calls: Call[], hw: Hardware, cachedSystem: boolean) => {
	let sys: string | undefined;
	return calls.reduce((sum, c) => {
		const hit = cachedSystem && sys === c.system; // the server reuses the identical prompt prefix of the previous request
		sys = c.system;
		return sum + hw.overhead + (tokens(c.user) + (hit ? 0 : tokens(c.system))) / hw.prefill + tokens(c.out) / hw.decode;
	}, 0);
};
const sum = (calls: Call[]) => ({ n: calls.length, inTok: calls.reduce((s, c) => s + tokens(c.system) + tokens(c.user), 0), outTok: calls.reduce((s, c) => s + tokens(c.out), 0) });

async function cost() {
	const bullet = await perBulletCalls();
	const rows: { label: string; calls: Call[]; cached: boolean }[] = [{ label: "per bullet (prefix cache)", calls: bullet, cached: true }, { label: "per bullet (no cache)", calls: bullet, cached: false }];
	for (const q of ["fast", "balanced", "thorough"] as const) {
		// weighted: 70 % of the groups pass at once, 30 % need a revision (assumption, depends on the model)
		const clean = (await paragraphCalls(q, false)).flat();
		const rev = q === "fast" ? clean : (await paragraphCalls(q, true)).flat();
		rows.push({ label: `paragraph ${q}`, calls: [...clean, ...rev.slice(0, Math.round(rev.length * 0.3))], cached: false });
	}
	const total = lecture().filter((n) => n.t === "bullet").length;
	console.log(`SAMPLE: ${LECTURE.length} sections, ${total} bullets   |   token counts are estimates (chars/3.4), times are MODELLED from the assumed hardware below\n`);
	console.log("mode".padEnd(28) + "calls".padStart(7) + "in tok".padStart(9) + "out tok".padStart(9) + HARDWARE.map((h) => h.name.padStart(24)).join(""));
	for (const r of rows) {
		const s = sum(r.calls);
		console.log(r.label.padEnd(28) + String(s.n).padStart(7) + String(s.inTok).padStart(9) + String(s.outTok).padStart(9) + HARDWARE.map((h) => `${f(seconds(r.calls, h, r.cached), 0)} s`.padStart(24)).join(""));
	}
	const think = 1500;
	const bal = rows.find((r) => r.label === "paragraph balanced")!;
	console.log(`\nthinking on (assumed ~${think} reasoning tokens per call): paragraph balanced +${f((bal.calls.length * think) / HARDWARE[0].decode)} s on the GPU, +${f((bal.calls.length * think) / HARDWARE[1].decode)} s on the CPU`);
}

// ---------- 2. what the rule based checks catch ----------
interface Probe { error: string; srcs: string[]; ok: string; bad: string; bulletOk: string; bulletBad: string }
const PROBES: Probe[] = [
	{ error: "invented number", srcs: ["Der Erwartungswert eines Würfels ist 3,5", "Die Varianz beträgt ca. 2,92"], ok: "Beim Würfel beträgt der Erwartungswert 3,5 und die Varianz ca. 2,92.", bad: "Beim Würfel beträgt der Erwartungswert 3,5 und die Varianz ca. 2,92. Bei 100 Würfen weicht der Mittelwert um etwa 0,17 ab.", bulletOk: "Würfel: Erwartungswert 3,5", bulletBad: "Würfel: Erwartungswert 4,5" },
	{ error: "swapped numbers (meaning changed)", srcs: ["Bei 12 V und 4 A ergibt sich 3 Ohm"], ok: "Bei 12 V und 4 A ergibt sich ein Widerstand von 3 Ohm.", bad: "Bei 4 V und 12 A ergibt sich ein Widerstand von 3 Ohm.", bulletOk: "12 V, 4 A ergeben 3 Ohm", bulletBad: "4 V, 12 A ergeben 3 Ohm" },
	{ error: "changed formula", srcs: ["Der Erwartungswert ist $E[X] = \\sum_i x_i p_i$"], ok: "Der Erwartungswert ist $E[X] = \\sum_i x_i p_i$.", bad: "Der Erwartungswert ist $E[X] = \\sum_i x_i + p_i$.", bulletOk: "Erwartungswert: $E[X] = \\sum_i x_i p_i$", bulletBad: "Erwartungswert: $E[X] = \\sum_i x_i + p_i$" },
	{ error: "invented content (no numbers)", srcs: ["Merge Sort teilt, sortiert Hälften und mischt", "Laufzeit $O(n \\log n)$ in jedem Fall"], ok: "Merge Sort teilt die Daten, sortiert beide Hälften und mischt sie; die Laufzeit beträgt in jedem Fall $O(n \\log n)$.", bad: "Merge Sort teilt die Daten, sortiert beide Hälften und mischt sie. Der Algorithmus wird wegen seiner Cache-Freundlichkeit besonders häufig in Datenbanksystemen eingesetzt; die Laufzeit beträgt in jedem Fall $O(n \\log n)$.", bulletOk: "Merge Sort: teilen, Hälften sortieren, mischen", bulletBad: "Merge Sort: teilen, Hälften sortieren, mischen; wegen Cache-Freundlichkeit besonders häufig in Datenbanksystemen" },
	{ error: "added causal claim", srcs: ["Lokales Minimum einer konvexen Funktion ist global", "Summe konvexer Funktionen ist konvex"], ok: "Bei konvexen Funktionen ist ein lokales Minimum global, und die Summe konvexer Funktionen ist wieder konvex.", bad: "Daher ist ein lokales Minimum konvexer Funktionen global, weil die Summe konvexer Funktionen konvex ist.", bulletOk: "Konvexe Funktion: lokales Minimum ist global", bulletBad: "Daher ist bei konvexer Funktion das lokale Minimum global" },
	{ error: "negation flipped", srcs: ["$f(x) = |x|$ ist konvex, aber nicht differenzierbar in 0"], ok: "Die Funktion $f(x) = |x|$ ist konvex, aber in 0 nicht differenzierbar.", bad: "Die Funktion $f(x) = |x|$ ist nicht konvex, aber in 0 differenzierbar.", bulletOk: "$f(x) = |x|$: konvex, in 0 nicht differenzierbar", bulletBad: "$f(x) = |x|$: nicht konvex, in 0 differenzierbar" },
	{ error: "dropped fact (no number)", srcs: ["Bubble Sort vertauscht benachbarte Elemente", "Merge Sort teilt, sortiert Hälften und mischt", "Quick Sort partitioniert um ein Pivot-Element"], ok: "Bubble Sort vertauscht benachbarte Elemente, Merge Sort teilt, sortiert die Hälften und mischt, Quick Sort partitioniert um ein Pivot-Element.", bad: "Bubble Sort vertauscht benachbarte Elemente, und Merge Sort teilt, sortiert die Hälften und mischt.", bulletOk: "Quick Sort: Partition um Pivot-Element", bulletBad: "Quick Sort: ein Sortierverfahren" },
	{ error: "dropped formula", srcs: ["Worst Case $O(n^2)$, im Mittel $O(n \\log n)$"], ok: "Im schlechtesten Fall $O(n^2)$, im Mittel $O(n \\log n)$.", bad: "Im schlechtesten Fall quadratisch, im Mittel $O(n \\log n)$.", bulletOk: "Worst Case $O(n^2)$, Mittel $O(n \\log n)$", bulletBad: "Worst Case quadratisch, Mittel $O(n \\log n)$" },
	{ error: "off-topic fabrication", srcs: ["Symmetrische Matrizen haben reelle Eigenwerte", "Spur ist Summe der Eigenwerte"], ok: "Symmetrische Matrizen haben reelle Eigenwerte, und die Spur ist die Summe der Eigenwerte.", bad: "Die Quantenmechanik beschreibt Teilchen durch Wellenfunktionen, deren Betragsquadrat Aufenthaltswahrscheinlichkeiten angibt, und Messungen kollabieren den Zustand unvorhersehbar.", bulletOk: "Symmetrische Matrix: reelle Eigenwerte", bulletBad: "Quantenmechanik: Wellenfunktion beschreibt Aufenthaltswahrscheinlichkeit von Teilchen" },
];

function guards() {
	console.log("error injected".padEnd(36) + "per-bullet guard".padStart(18) + "paragraph checks".padStart(20));
	let falseBullet = 0, falsePara = 0, caughtBullet = 0, caughtPara = 0;
	for (const p of PROBES) {
		const bulletSrc = p.srcs[p.error === "dropped fact (no number)" ? 2 : 0];
		const bulletAccept = (out: string) => accept(bulletSrc, out, "bullet", hasMath(bulletSrc));
		const flagged = (text: string) => checkParagraph(p.srcs, text).flags.length > 0;
		falseBullet += bulletAccept(p.bulletOk) ? 0 : 1;
		falsePara += flagged(p.ok) ? 1 : 0;
		const b = !bulletAccept(p.bulletBad);
		const g = flagged(p.bad);
		caughtBullet += b ? 1 : 0;
		caughtPara += g ? 1 : 0;
		console.log(p.error.padEnd(36) + (b ? "caught" : "MISSED").padStart(18) + (g ? "caught" : "MISSED").padStart(20));
	}
	console.log(`\ncaught: per-bullet ${caughtBullet}/${PROBES.length}, paragraph ${caughtPara}/${PROBES.length}   |   false alarms on faithful text: per-bullet ${falseBullet}/${PROBES.length}, paragraph ${falsePara}/${PROBES.length}`);
	console.log("(the paragraph mode additionally has the model-based verifier, which is what is meant to catch the MISSED semantic cases)");
}

// ---------- 3. real run ----------
const http: Http = async (req) => {
	const r = await fetch(req.url, { method: req.method ?? "GET", headers: req.headers, body: req.body });
	return { status: r.status, text: await r.text() };
};

async function real() {
	const model = process.env.OLLAMA_MODEL!;
	const conn = { ai: { ...DEFAULT_AI, provider: "ollama" as const, urls: { ...DEFAULT_AI.urls, ollama: process.env.OLLAMA_URL ?? "http://127.0.0.1:11434" }, models: { ...DEFAULT_AI.models, ollama: model } }, apiKey: "" };
	const quality = (process.env.QUALITY ?? "balanced") as "fast" | "balanced" | "thorough";
	const thinking = process.env.THINK === "1";
	mkdirSync("bench/out", { recursive: true });
	const render = (nodes: Node[]) => renderNote({ nodes }, { tags: [], attachmentKey: "K", sourceLabel: "x", footer: false } as any, new Map());

	let t0 = performance.now();
	let bulletCalls = 0;
	const gen = makeGenerate(conn, http);
	const b = await rewriteNodes(lecture(), async (t) => (bulletCalls++, gen(t)), OPTS);
	const bulletSec = (performance.now() - t0) / 1000;
	writeFileSync("bench/out/per-bullet.md", render(b.nodes));

	t0 = performance.now();
	let paraCalls = 0;
	const chat = makeChat(conn, http);
	const flagsByKind: Record<string, number> = {};
	const p = await rewriteParagraphs(lecture(), async (r: ChatRequest) => (paraCalls++, chat(r)), OPTS, { ...DEFAULT_PARAGRAPH, quality, thinking }, new Map(), {
		finished: (_i, r) => r.flags?.forEach((fl) => (flagsByKind[fl.kind] = (flagsByKind[fl.kind] ?? 0) + 1)),
	}, `ollama · ${model}`);
	const paraSec = (performance.now() - t0) / 1000;
	writeFileSync("bench/out/per-paragraph.md", render(p.nodes));

	console.log(`model ${model}, paragraph quality ${quality}${thinking ? " + thinking" : ""}\n`);
	console.log(`per bullet   : ${f(bulletSec, 1)} s, ${bulletCalls} calls, ${b.stats.rewritten} rewritten / ${b.stats.kept} kept / ${b.stats.failed} failed`);
	console.log(`per paragraph: ${f(paraSec, 1)} s, ${paraCalls} calls, ${p.stats.rewritten} paragraphs / ${p.stats.kept} rejected / ${p.stats.failed} failed, findings: ${JSON.stringify(flagsByKind)}`);
	console.log("\nread bench/out/per-bullet.md and bench/out/per-paragraph.md side by side: that is the quality comparison.");
}

async function main() {
	await cost();
	console.log("\n" + "-".repeat(78) + "\n");
	guards();
	if (process.env.OLLAMA_MODEL) {
		console.log("\n" + "-".repeat(78) + "\n");
		await real();
	}
}
void main();
