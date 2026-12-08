// Prompts and output guards for the rewriting step. Pure logic, testable without a model.
import { CustomTerm, canon, digitsOf, normalizeMathOutput, termLine, validMathDelimiters } from "../math";
import { Style } from "./types";

export interface Task {
	text: string; // the highlighted passage
	topic?: string; // nearest heading, only to resolve what the passage refers to
	style: Style;
	retry?: number; // 0/undefined = first attempt (deterministic); >0 = "write it again" (varied wording)
	avoid?: string[]; // earlier versions the model should not repeat
	terms?: CustomTerm[]; // the user's own notation list (settings): also formulas, optionally with the LaTeX they stand for
	math?: boolean; // the passage contains formulas: they are written as LaTeX ($...$) and the output guard compares notation-insensitively
}

const INTRO = "You turn ONE highlighted passage from lecture slides or a book into a clean note for a study summary.";

const RULES = `Rules:
- Answer in the same language as the passage (German stays German, English stays English).
- Keep the meaning. Never add, guess or explain anything that is not in the passage.
- Keep numbers, units, formulas, symbols, abbreviations, names and technical terms exactly as written.
- The result must make sense on its own, without the surrounding text: repair broken grammar, cut-off sentences and leftover fragments.
- The topic line only tells you what the passage refers to; do not repeat it unless it is needed to understand the note.
- Output only the note on a single line: no quotation marks, no bullet sign, no comments.`;

// Style analysis (German note-taking styles):
//  - Telegram style drops almost every function word: too lossy, relations get ambiguous -> not offered.
//  - Nominal style (nouns instead of verbs) is ideal for headings, but hides the relations in facts -> headings only.
//  - Elliptical / block style drops what the reader can restore, but keeps the key verb or relation -> default for facts.
//  - Complete sentence: safest for standalone reading, longest -> optional.
const STYLES: Record<Exclude<Style, "keep">, string> = {
	bullet:
		"Style: compact note style (elliptical / block style). Drop filler words, articles and auxiliary verbs where the meaning stays clear, but keep the key verb or relation so the statement stays correct and understandable. No telegram style: never cut words that carry meaning. At most about 15 words.",
	sentence: "Style: exactly one complete, grammatically correct sentence in neutral scientific language that stands on its own.",
	nominal: "Style: nominal style, a short noun phrase suitable as a heading (no verb, not a sentence, no trailing colon or period, at most 8 words).",
};

const EXAMPLES: Record<Exclude<Style, "keep">, [string, string][]> = {
	bullet: [
		["dass die Leerlaufspannung der Quellenspannung entspricht, wenn kein Strom fließt", "Kein Stromfluss: Leerlaufspannung = Quellenspannung"],
		["which is why the strain gauge changes its electrical resistance when it is stretched", "Strain gauge: resistance changes when stretched"],
	],
	sentence: [
		["dass die Leerlaufspannung der Quellenspannung entspricht, wenn kein Strom fließt", "Wenn kein Strom fließt, entspricht die Leerlaufspannung der Quellenspannung."],
		["which is why the strain gauge changes its electrical resistance when it is stretched", "A strain gauge changes its electrical resistance when it is stretched."],
	],
	nominal: [
		["Wie funktioniert eigentlich eine ideale Spannungsquelle?", "Ideale Spannungsquelle"],
		["How to connect several sources in series", "Series connection of sources"],
	],
};

// Formulas: the user has no time to type clean LaTeX in a lecture, so half-LaTeX, plain text and PDF leftovers are turned into $...$.
const KEEP_INTRO =
	"You get ONE short passage from lecture notes. It contains formulas or math fragments that were typed in a hurry (half-LaTeX, plain text, or garbled by copying from a PDF). Your only job: write every formula as clean LaTeX for Obsidian inline math, inside $...$. The rest of the passage stays word for word.";

const KEEP_RULES = `Rules:
- Return the passage with the same words in the same order. Only the notation of formulas changes.
- Answer in the same language as the passage (German stays German, English stays English).
- Output only the passage on a single line: no quotation marks, no bullet sign, no code fence, no comments.`;

const MATH_RULES = `Math rules (these override "keep formulas and symbols exactly as written": the content stays, only the notation becomes LaTeX):
- Put every formula, every variable with exponent or index, every Greek letter and math symbol into inline LaTeX: $...$ with single dollar signs. Never use $$ ... $$ or \( ... \).
- Turn sloppy input into valid LaTeX: x^{1-p} -> $x^{1-p}$, alpha -> \alpha, <= -> \le, sum x_i -> \sum x_i, unicode symbols (∑ ≤ α) -> LaTeX commands, x^-3 -> x^{-3}.
- Repair formulas that were flattened by copying from a PDF (e.g. "x 1−p" meaning x^{1-p}, "∑ i=1 n x i" meaning \sum_{i=1}^{n} x_i) only when the meaning is unambiguous; otherwise copy the fragment unchanged.
- Never invent, solve, simplify or complete anything: no added limits, indices, factors or terms. Keep every number, letter and word; keep decimal commas as written.
- Text that is already inside $...$ stays as it is, unless the LaTeX is invalid.
- Prose stays outside the dollar signs. Write % as \% inside a formula.`;

const MATH_EXAMPLES: Record<Style, [string, string][]> = {
	keep: [
		["Für alpha < 1 ist die Funktion f(x) = x^{1-alpha} konkav", "Für $\\alpha < 1$ ist die Funktion $f(x) = x^{1-\\alpha}$ konkav"],
		["Erwartungswert E[X] = ∑ x_i p_i", "Erwartungswert $E[X] = \\sum x_i p_i$"],
		["the variance is sigma^2 = 1/n sum (x_i - mu)^2", "the variance is $\\sigma^2 = \\frac{1}{n} \\sum (x_i - \\mu)^2$"],
	],
	bullet: [["dass x^{1-p} für p < 1 konkav ist, wenn x > 0", "$x^{1-p}$ konkav für $p < 1$ und $x > 0$"]],
	sentence: [["dass x^{1-p} für p < 1 konkav ist, wenn x > 0", "Für $p < 1$ und $x > 0$ ist $x^{1-p}$ konkav."]],
	nominal: [["Konvexität von x^{1-p}", "Konvexität von $x^{1-p}$"]],
};

const userMessage = (t: Task) => {
	const avoid = t.avoid?.length ? `Earlier versions (write a clearly different wording, do not repeat them):\n${t.avoid.map((a) => `- ${a}`).join("\n")}\n` : "";
	return `${t.topic ? `Topic: ${t.topic}\n` : ""}${avoid}Passage: ${t.text}\nNote:`;
};

/** System + user message for chat models (Ollama, Hugging Face router, OpenAI-compatible servers). */
export function chatPrompt(task: Task): { system: string; user: string } {
	const keep = task.style === "keep";
	const pairs = [...(task.style === "keep" ? [] : EXAMPLES[task.style]), ...(task.math || keep ? MATH_EXAMPLES[task.style] : [])];
	const examples = pairs.map(([i, o]) => `Passage: ${i}\nNote: ${o}`).join("\n\n");
	const head = keep ? `${KEEP_INTRO}\n\n${KEEP_RULES}` : `${INTRO}\n\n${RULES}\n\n${STYLES[task.style as Exclude<Style, "keep">]}`;
	const own = task.terms?.length
		? `\n\nThe user's own notation list. Treat these as math too; "a => b" means a is written as the LaTeX b:\n${task.terms.map((x) => `- ${termLine(x)}`).join("\n")}`
		: "";
	const math = task.math || keep ? `\n\n${MATH_RULES}${own}` : "";
	return { system: `${head}${math}\n\nExamples:\n${examples}`, user: userMessage(task) };
}

const T5_INSTRUCTION: Record<Exclude<Style, "keep">, string> = {
	bullet: "Rewrite as a short, grammatical note in compact style",
	sentence: "Rewrite as one complete, grammatical sentence",
	nominal: "Rewrite as a short noun-phrase heading",
};

/** One plain string for text-to-text models (T5 family); they take no system message. */
export const t5Prompt = (task: Task) =>
	`${task.topic ? `Topic: ${task.topic}. ` : ""}${T5_INSTRUCTION[task.style === "keep" ? "bullet" : task.style]}: ${task.text}`;

// ---------- output cleaning and guards ----------

/** First line of the answer without reasoning blocks, labels, bullet signs and wrapping quotes. */
export function cleanOutput(raw: string, style: Style): string {
	let s = normalizeMathOutput(raw).replace(/<think>[\s\S]*?<\/think>/gi, "").replace(/<think>[\s\S]*$/i, ""); // reasoning models
	s = s.split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? "";
	s = s
		.replace(/^(note|output|result|antwort|ergebnis)\s*:\s*/i, "")
		.replace(/^[-*•–]\s+/, "")
		.replace(/^(\*\*|__|`)(.+)\1$/, "$2") // whole answer wrapped in **bold** / `code`
		.replace(/^["„“”«»‚‘’]+|["„“”«»‚‘’]+$/g, "")
		.trim();
	return style === "nominal" ? s.replace(/[.:;]+$/, "") : s;
}

const EDGE_PUNCT = /^[.,;:!?()"“”„‚'’»«[\]]+|[.,;:!?()"“”„‚'’»«[\]]+$/g;

/** Tokens that must survive a rewrite unchanged: numbers, formulas/symbols, ALL-CAPS abbreviations. */
export function protectedTokens(text: string): string[] {
	return text
		.split(/\s+/)
		.map((w) => w.replace(EDGE_PUNCT, ""))
		.filter((w) => w && (/\d|[=^_\\$%<>≈≠≤≥±→×÷∑∫√]/.test(w) || /^[A-ZÄÖÜ]{2,}\d*s?$/.test(w)));
}

const REFUSAL = /^(i'?m sorry|sorry|as an ai|i cannot|i can'?t|entschuldigung|es tut mir leid|ich kann (das |dies )?nicht)/i;

/** Hallucination guard: only accept output that is plausible; otherwise the caller keeps the original. */
export function accept(original: string, output: string, style: Style, math = false, terms?: CustomTerm[]): boolean {
	if (!output || REFUSAL.test(output) || /\b(passage|topic)\s*:/i.test(output)) return false;
	if (math || style === "keep") return acceptMath(original, output, style, terms);
	const limit = style === "bullet" ? 1.6 * original.length + 24 : 2.6 * original.length + 48;
	if (output.length > limit) return false;
	if (style === "nominal" && output.split(/\s+/).length > 12) return false;
	if (protectedTokens(original).some((tok) => !output.includes(tok))) return false;
	const numbers = new Set(original.match(/\d+(?:[.,]\d+)?/g) ?? []);
	return (output.match(/\d+(?:[.,]\d+)?/g) ?? []).every((n) => numbers.has(n)); // no invented numbers
}

/**
 * Output guard for passages with formulas. The notation may change ($..$, \\alpha for α, x^{2} for x², \\frac{1}{n} for 1/n ...), the content may not:
 *  - "keep": everything (words, letters, numbers) must be identical once the notation is ignored;
 *  - rewriting styles: every number/formula/abbreviation of the original must survive (compared notation-insensitively), nothing is invented.
 */
function acceptMath(original: string, output: string, style: Style, terms?: CustomTerm[]): boolean {
	if (!validMathDelimiters(output)) return false;
	const co = canon(output, terms);
	if (style === "keep") return co === canon(original, terms) && output.length <= 2.5 * original.length + 60;
	const limit = (style === "bullet" ? 1.6 * original.length + 24 : 2.6 * original.length + 48) + 60;
	if (output.length > limit) return false;
	if (style === "nominal" && output.split(/\s+/).length > 12) return false;
	if (protectedTokens(original).some((tok) => canon(tok, terms) && !co.includes(canon(tok, terms)))) return false;
	const numbers = new Set(digitsOf(original));
	return digitsOf(output).every((n) => numbers.has(n));
}

/** Very short passages are left alone (nothing to gain, only risk). */
export function isTooShort(text: string, minWords: number): boolean {
	return text.split(/\s+/).filter((w) => /\p{L}/u.test(w)).length < minWords;
}
