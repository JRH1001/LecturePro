import { test } from "node:test";
import assert from "node:assert/strict";
import { accept, chatPrompt, cleanOutput } from "../src/ai/prompts";
import { RewriteOptions, countItems, rewriteNodes } from "../src/ai/rewrite";
import { DEFAULT_AI } from "../src/ai/types";
import { Node } from "../src/core";
import { canon, hasMath, latexNodes, latexify, needsLatex, normalizeMathOutput, parseTerms, termsKey, toLatexMath, validMathDelimiters } from "../src/math";
import { setLang } from "../src/i18n";

setLang("en");

// ---------- latexify: rule based, no AI ----------

test("latexify: typed LaTeX and quick notation from the lecture", () => {
	assert.equal(latexify("Die Funktion x^{1-p} ist konkav"), "Die Funktion $x^{1-p}$ ist konkav");
	assert.equal(latexify("Summe \\sum_{i=1}^{n} x_i konvergiert"), "Summe $\\sum_{i=1}^{n} x_i$ konvergiert");
	assert.equal(latexify("E = mc^2 gilt immer"), "$E = mc^2$ gilt immer");
	assert.equal(latexify("Setze a = x^2, dann folgt"), "Setze $a = x^2$, dann folgt"); // trailing comma stays outside
	assert.equal(latexify("Quadrat (a + b)^2 = a^2 + 2ab + b^2 usw."), "Quadrat $(a + b)^2 = a^2 + 2ab + b^2$ usw.");
	assert.equal(latexify("für p<1 und x = 5"), "für $p<1$ und $x = 5$");
});

test("latexify: PDF unicode becomes LaTeX", () => {
	assert.equal(latexify("Erwartungswert E[X] = ∑ x_i p_i"), "Erwartungswert $E[X] = \\sum x_i p_i$");
	assert.equal(latexify("Fläche A = π r² (siehe Folie 3)"), "Fläche $A = \\pi r^{2}$ (siehe Folie 3)");
	assert.equal(latexify("Varianz σ² = 1/n ∑ (x_i − µ)²"), "Varianz $\\sigma^{2} = 1/n \\sum (x_i - \\mu)^{2}$");
	assert.equal(latexify("x¹⁻ᵖ ist fallend"), "$x^{1-p}$ ist fallend");
});

test("latexify: spelled-out Greek letters and sloppy scripts only inside a formula", () => {
	assert.equal(latexify("f(x) = x^{1-alpha}"), "$f(x) = x^{1-\\alpha}$");
	assert.equal(latexify("Wert 10^-3 und x_12"), "Wert $10^{-3}$ und $x_{12}$");
	assert.equal(latexify("alpha ist ein Wort"), "alpha ist ein Wort"); // no anchor -> untouched (the AI decides)
	assert.equal(toLatexMath("5% von x^2"), "5\\% von x^2"); // % would start a MathJax comment
});

test("latexify: prose, code, links and existing math stay untouched; idempotent", () => {
	for (const text of [
		"my_variable ist snake_case",
		"Pfad C:\\Users\\x",
		"Ergebnis -> weiter und a function in prose",
		"schon $x^{1-p}$ fertig",
		"Code `x^2` bleibt",
		"Link [[Notiz x^2]] bleibt",
		"Block $$\\sum x_i$$ bleibt",
	]) assert.equal(latexify(text), text);
	assert.equal(latexify("schon $x^{1-p}$ und noch x^2 danach"), "schon $x^{1-p}$ und noch $x^2$ danach");
	for (const text of ["Die Funktion x^{1-p} ist konkav", "E = mc^2", "σ² = 1/n ∑ x_i", "a function x^2 is convex"]) {
		const once = latexify(text);
		assert.equal(latexify(once), once);
	}
});

test("latexify: an ambiguous 'a' or 'I' is only pulled in next to an operator", () => {
	assert.equal(latexify("a function x^2 is convex"), "a function $x^2$ is convex");
	assert.equal(latexify("U = R · I"), "$U = R \\cdot I$");
});

test("latexNodes: headings and bullets only", () => {
	const nodes: Node[] = [
		{ t: "heading", level: 2, text: "Norm x^{1-p}" },
		{ t: "bullet", depth: 0, tag: "fact", text: "Es gilt x^2 > 0" },
	];
	assert.deepEqual(latexNodes(nodes).map((n) => (n as any).text), ["Norm $x^{1-p}$", "Es gilt $x^2 > 0$"]);
});

// ---------- detection ----------

test("needsLatex / hasMath: only what is not in $...$ yet", () => {
	assert.equal(needsLatex("Für alpha < 1 gilt"), true);
	assert.equal(needsLatex("sum x_i"), true);
	assert.equal(needsLatex("Das ist ein ganz normaler Satz."), false);
	assert.equal(needsLatex("Alles fertig $x^{1-p}$ und $\\alpha < 1$"), false);
	assert.equal(hasMath("Alles fertig $x^{1-p}$"), true);
	assert.equal(hasMath("Kein Math hier"), false);
});

// ---------- notation-insensitive comparison and output guard ----------

test("canon: notation differs, content does not", () => {
	assert.equal(canon("x²"), canon("$x^{2}$"));
	assert.equal(canon("∑ x_i"), canon("\\sum x_i"));
	assert.equal(canon("σ² = 1/n"), canon("$\\sigma^{2} = \\frac{1}{n}$"));
	assert.equal(canon("a <= b"), canon("$a \\le b$"));
	assert.notEqual(canon("x^2"), canon("x^3"));
});

test("normalizeMathOutput / validMathDelimiters", () => {
	assert.equal(normalizeMathOutput("\\( x^2 \\) und $$ y $$"), "$x^2$ und $y$");
	assert.equal(normalizeMathOutput("```latex\n$x$\n```"), "$x$\n");
	assert.equal(validMathDelimiters("a $x$ b"), true);
	assert.equal(validMathDelimiters("a $x b"), false);
	assert.equal(validMathDelimiters("a $$x$$ b"), false);
	assert.equal(cleanOutput("```latex\n\\(x^2\\) ist positiv\n```", "keep"), "$x^2$ ist positiv");
});

test("accept (keep): only notation may change", () => {
	const o = "Für alpha < 1 ist f(x) = x^{1-alpha} konkav";
	assert.equal(accept(o, "Für $\\alpha < 1$ ist $f(x) = x^{1-\\alpha}$ konkav", "keep", true), true);
	assert.equal(accept("sigma^2 = 1/n sum x_i", "$\\sigma^2 = \\frac{1}{n} \\sum x_i$", "keep", true), true);
	assert.equal(accept(o, "Für $\\alpha < 2$ ist $f(x) = x^{1-\\alpha}$ konkav", "keep", true), false); // number changed
	assert.equal(accept(o, "Für $\\alpha < 1$ ist $f(x) = x^{1-\\alpha}$ immer konkav", "keep", true), false); // word added
	assert.equal(accept(o, "Für $\\alpha < 1 ist $f(x) = x^{1-\\alpha}$ konkav", "keep", true), false); // unbalanced $
	assert.equal(accept(o, "Für $$\\alpha < 1$$ ist $f(x) = x^{1-\\alpha}$ konkav", "keep", true), false); // block math
	assert.equal(accept("x 1−p", "$x^{1-p}$", "keep", true), true); // PDF leftovers
});

test("accept (bullet + math): formulas survive in any notation, nothing is invented", () => {
	const o = "dass x^{1-p} für p < 1 konkav ist, wenn x > 0";
	assert.equal(accept(o, "$x^{1-p}$ konkav für $p < 1$, $x > 0$", "bullet", true), true);
	assert.equal(accept(o, "$x^{1-p}$ konkav für $p < 1$", "bullet", true), false); // "> 0" got lost
	assert.equal(accept(o, "$x^{2-p}$ konkav für $p < 1$, $x > 0$", "bullet", true), false); // formula altered
	assert.equal(accept(o, "$x^{1-p}$ konkav für $p < 7$, $x > 0$", "bullet", true), false); // invented number
});

test("chatPrompt: math rules only when the passage has formulas", () => {
	const plain = chatPrompt({ text: "foo bar baz", style: "bullet" });
	assert.doesNotMatch(plain.system, /Math rules/);
	const math = chatPrompt({ text: "x^{1-p} konkav", style: "bullet", math: true });
	assert.match(math.system, /Math rules/);
	assert.match(math.system, /elliptical \/ block style/);
	const keep = chatPrompt({ text: "x^{1-p}", style: "keep", math: true });
	assert.match(keep.system, /Only the notation of formulas changes/);
	assert.doesNotMatch(keep.system, /elliptical/);
	assert.match(keep.system, /\$\\alpha < 1\$/);
	assert.equal(keep.user, "Passage: x^{1-p}\nNote:");
});

// ---------- pipeline ----------

const opts = (o: Partial<RewriteOptions> = {}): RewriteOptions => ({
	style: "bullet",
	targets: { ...DEFAULT_AI.targets },
	minWords: 3,
	concurrency: 2,
	...o,
});
const note = (): Node[] => [
	{ t: "heading", level: 2, text: "Konvexität" },
	{ t: "bullet", depth: 0, tag: "fact", text: "Es gilt $x^{1-p}$ ist konkav für p < 1 in diesem Fall" },
	{ t: "bullet", depth: 0, tag: "question", text: "Wann gilt alpha <= 1?" },
	{ t: "bullet", depth: 0, tag: "comment", text: "sum x_i" },
	{ t: "bullet", depth: 0, tag: "fact", text: "Ein ganz normaler Satz ohne jede Formel darin" },
];

test("math only (rewriting off): every passage with leftover formulas is sent, with style keep", async () => {
	const seen: { text: string; style: string; math?: boolean }[] = [];
	const generate = async (t: any) => (seen.push(t), t.text === "sum x_i" ? "$\\sum x_i$" : t.text.replace("alpha <= 1", "$\\alpha \\le 1$").replace("p < 1", "$p < 1$"));
	const o = opts({ rewrite: false, math: true });
	assert.equal(countItems(note(), o), 3);
	const { nodes } = await rewriteNodes(note(), generate, o);
	assert.deepEqual(seen.map((s) => [s.style, s.math]), [["keep", true], ["keep", true], ["keep", true]]);
	assert.equal((nodes[1] as any).text, "Es gilt $x^{1-p}$ ist konkav für $p < 1$ in diesem Fall");
	assert.equal((nodes[2] as any).text, "Wann gilt $\\alpha \\le 1$?"); // open questions too
	assert.equal((nodes[3] as any).text, "$\\sum x_i$"); // short comments too
	assert.deepEqual((nodes[3] as any).ai, { style: "keep", math: true });
	assert.equal((nodes[3] as any).orig, "sum x_i");
	assert.equal((nodes[4] as any).text, "Ein ganz normaler Satz ohne jede Formel darin");
});

test("math off and rewriting off: nothing happens; rewriting without math keeps the old behaviour", async () => {
	assert.equal(countItems(note(), opts({ rewrite: false, math: false })), 0);
	const seen: any[] = [];
	await rewriteNodes(note(), async (t) => (seen.push(t), t.text), opts());
	assert.ok(seen.every((t) => t.style === "bullet" && !t.math));
});

test("rewriting + math: passages with formulas get the math rules and the notation-insensitive guard", async () => {
	const seen: any[] = [];
	const generate = async (t: any) => (seen.push(t), "$x^{1-p}$ konkav für $p < 1$ in diesem Fall");
	const { nodes } = await rewriteNodes(note(), generate, opts({ rewrite: true, math: true }));
	const fact = seen.find((t) => t.text.startsWith("Es gilt"));
	assert.equal(fact.style, "bullet");
	assert.equal(fact.math, true);
	assert.equal((nodes[1] as any).text, "$x^{1-p}$ konkav für $p < 1$ in diesem Fall");
	assert.deepEqual((nodes[1] as any).ai, { style: "bullet", math: true });
	// the plain passage was rewritten without math rules
	assert.ok(seen.filter((t) => t.text.startsWith("Ein ganz")).every((t) => !t.math));
});

test("a model answer that changes content is rejected, the original stays", async () => {
	const { nodes, stats } = await rewriteNodes(note(), async () => "$x^{1-p}$ ist konkav für $p < 2$", opts({ rewrite: false, math: true }));
	assert.equal((nodes[2] as any).text, "Wann gilt alpha <= 1?");
	assert.equal((nodes[2] as any).orig, undefined);
	assert.equal(stats.rewritten, 0);
});

// ---------- own terms (settings) ----------

test("parseTerms: one entry per line, optional LaTeX target, comments and junk ignored", () => {
	const terms = parseTerms("# Analysis\nintegral => \\int\nint -> \\int\nlim = \\lim\n\ndx\nzwei Worte\nINTEGRAL => \\iint\n  Summenzeichen   →   \\sum  ");
	assert.deepEqual(terms, [
		{ term: "integral", latex: "\\int" },
		{ term: "int", latex: "\\int" },
		{ term: "lim", latex: "\\lim" },
		{ term: "dx" },
		{ term: "Summenzeichen", latex: "\\sum" },
	]); // duplicate (case-insensitive) and multi-word terms are dropped
	assert.equal(termsKey(terms), "integral => \\int\nint => \\int\nlim => \\lim\ndx\nSummenzeichen => \\sum");
	assert.deepEqual(parseTerms(""), []);
});

test("latexify with own terms: replaced inside formulas, never alone in prose", () => {
	const terms = parseTerms("int => \\int\nintegral => \\int\ndx");
	assert.equal(latexify("int_0^1 f(x) dx = 1", terms), "$\\int_0^1 f(x) dx = 1$");
	assert.equal(latexify("Integral_0^1 x^2 dx", terms), "$\\int_0^1 x^2 dx$");
	assert.equal(latexify("Das Integral ist wichtig und dx kommt vor", terms), "Das Integral ist wichtig und dx kommt vor"); // no anchor, no formula
	assert.equal(latexify("int_0^1 f(x) dx"), "$int_0^1 f(x)$ dx"); // without the settings nothing is known about int/dx
	assert.doesNotMatch(latexify("print_0^1 x^2", terms), /\\int/); // whole words only: "print" is not "int"
});

test("needsLatex with own terms: the term is a hint for the AI", () => {
	const terms = parseTerms("Integral\ndx");
	assert.equal(needsLatex("Das Integral von 0 bis 1 über f", terms), true);
	assert.equal(needsLatex("Das Integral von 0 bis 1 über f"), false);
	assert.equal(needsLatex("Alles in $\\int f dx$ und sonst nichts", terms), false); // already in math
});

test("canon / accept with own terms: Integral = int = \\int", () => {
	const terms = parseTerms("integral => \\int");
	assert.equal(canon("integral_0^1 f", terms), canon("$\\int_0^1 f$", terms));
	assert.notEqual(canon("integral_0^1 f"), canon("$\\int_0^1 f$"));
	const o = "integral_0^1 f(x) dx";
	assert.equal(accept(o, "$\\int_0^1 f(x) dx$", "keep", true, terms), true);
	assert.equal(accept(o, "$\\int_0^2 f(x) dx$", "keep", true, terms), false);
	assert.equal(accept(o, "$\\int_0^1 f(x) dx$", "keep", true), false); // unknown notation without the settings
});

test("chatPrompt lists the user's terms; the pipeline sends them and keeps them for 'write again'", async () => {
	const terms = parseTerms("integral => \\int\ndx");
	const system = chatPrompt({ text: "x", style: "keep", math: true, terms }).system;
	assert.match(system, /own notation list/);
	assert.match(system, /- integral => \\int\n- dx/);
	assert.doesNotMatch(chatPrompt({ text: "x", style: "keep", math: true }).system, /own notation list/);

	const nodes: Node[] = [{ t: "bullet", depth: 0, tag: "fact", text: "integral_0^1 f(x) dx ist 1" }];
	const seen: any[] = [];
	const o = opts({ rewrite: false, math: true, terms });
	assert.equal(countItems(nodes, o), 1);
	const { nodes: out } = await rewriteNodes(nodes, async (t) => (seen.push(t), "$\\int_0^1 f(x) dx$ ist 1"), o);
	assert.deepEqual(seen[0].terms, terms);
	assert.equal((out[0] as any).text, "$\\int_0^1 f(x) dx$ ist 1");
	assert.deepEqual((out[0] as any).ai.terms, terms);
	// a term hint alone is enough to send a passage
	assert.equal(countItems([{ t: "bullet", depth: 0, tag: "fact", text: "Das Integral von f" }], opts({ rewrite: false, math: true, terms: parseTerms("Integral") })), 1);
	assert.equal(countItems([{ t: "bullet", depth: 0, tag: "fact", text: "Das Integral von f" }], opts({ rewrite: false, math: true })), 0);
});
