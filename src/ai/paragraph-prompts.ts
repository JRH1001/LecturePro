// Prompts and answer parsing of the paragraph mode: plan -> write -> verify -> revise. Pure logic, no Obsidian imports.
import { normalizeMathOutput } from "../math";
import { Flag } from "./ground";
import { ParaSource, ParagraphTask, Plan, Verdict } from "./paragraph-types";

export const MAX_PARAGRAPHS = 4;

// ---------- the source lines as the model sees them ----------

const ROLE: Record<ParaSource["tag"], string> = {
	fact: "fact",
	bold: "emphasized",
	definition: "definition",
	example: "example",
	question: "question",
	comment: "own comment",
	note: "own note",
};

/** "[2] (own comment, part of 1) text": one numbered line per source bullet. */
export function sourceLines(task: ParagraphTask): string {
	return task.sources.map((s) => `[${s.id}] (${ROLE[s.tag]}${s.parent ? `, part of ${s.parent}` : ""}) ${s.text}`).join("\n");
}

const section = (task: ParagraphTask) => (task.trail.length ? `Section: ${task.trail.join(" > ")}\n` : "");

// ---------- 1. plan ----------

const PLAN_SYSTEM = (max: number) => `You organize lecture notes before they are written out as text. You get the heading trail of one section and its numbered source lines (highlights and comments the student marked). Decide how the lines become one or more well-structured paragraphs.

Rules:
- Use every source line at least once. Use no information that is not in the lines.
- Lines that belong to one idea go into one paragraph. Order the paragraphs so the explanation builds up logically (for example: definition, then properties, then example, then consequence; or cause, then effect). Keep the source order if it is already logical.
- At most ${max} paragraphs. Prefer ONE paragraph when the lines form a single train of thought.
- Per paragraph give "point" (what it says, at most 12 words, in the language of the lines), "ids" (the line numbers in the order they are used) and "form": "prose", or "list" only for three or more parallel items or steps.

Answer with JSON only, no comments:
{"paragraphs":[{"point":"...","ids":[1,2],"form":"prose"}]}`;

export const planPrompt = (task: ParagraphTask, max = MAX_PARAGRAPHS) => ({
	system: PLAN_SYSTEM(max),
	user: `${section(task)}Source lines:\n${sourceLines(task)}\n\nPlan the paragraphs (JSON only).`,
});

// ---------- 2. write ----------

const WRITE_SYSTEM = String.raw`You write study notes. From the marked source lines of ONE lecture section you write continuous, well-structured text that a student can revise from.

Fidelity rules (most important):
1. Use ONLY information that is in the source lines. Never add facts, numbers, names, examples, causes, consequences or definitions that are not there, not even if you know them to be true.
2. Every number, unit, formula, name, abbreviation and technical term of the lines stays unchanged. Write formulas as LaTeX inside single dollar signs ($...$), never $$.
3. Do not state relations the lines do not state. Use neutral connectives (and, also, in contrast, in this case); use "therefore", "because" or "so that" only if the lines say so.
4. Do not leave out content of a line. Only pure repetitions may be merged.
5. Do not mention the notes, the lecture or the author ("the notes say") and do not address the reader.

Structure and style:
- If an outline is given, write exactly one paragraph per outline item, in that order. Otherwise group the lines into logical paragraphs yourself (one idea each, usually one to three paragraphs).
- A paragraph has two to five sentences: first the main point, then the details; an example or consequence only if the lines contain it.
- Put the term of a line marked "definition" in bold (**term**) at its first use and state its definition right there.
- Lines marked "example" are introduced as an example. Lines marked "own comment" or "own note" are the student's own remarks: keep their meaning and mark them as a remark; do not present them as lecture content.
- Use a short list ("- " items) only if the outline says "list" or if three or more parallel items or steps are listed in the lines. Otherwise write prose.
- Same language as the source lines. Precise, compact academic style. No headings, no tables, no code blocks, no introduction or closing sentence about the text itself.

Answer with the text only. Separate paragraphs by one blank line.

Examples:

Section: Convexity > Definition
[1] (definition) Eine Funktion f heißt konvex, wenn $f(\lambda x + (1-\lambda) y) \le \lambda f(x) + (1-\lambda) f(y)$ für alle $\lambda \in [0,1]$ gilt
[2] (fact) Der Graph einer konvexen Funktion liegt unterhalb jeder Sekante
[3] (example) $f(x) = x^2$ ist konvex
[4] (own comment, part of 3) Zweite Ableitung ist 2 > 0
Text:
Eine Funktion $f$ heißt **konvex**, wenn $f(\lambda x + (1-\lambda) y) \le \lambda f(x) + (1-\lambda) f(y)$ für alle $\lambda \in [0,1]$ gilt. Dabei liegt der Graph einer konvexen Funktion unterhalb jeder Sekante. Ein Beispiel ist $f(x) = x^2$; Anmerkung: die zweite Ableitung ist $2 > 0$.

Section: Sorting > Comparison sorts
Outline:
1. "Three classic comparison sorts" (list) using lines [1, 2, 3]
2. "Their cost" (prose) using lines [4]
[1] (fact) Bubble sort: repeatedly swaps neighbours
[2] (fact) Merge sort: splits, sorts both halves, merges
[3] (fact) Quick sort: partitions around a pivot
[4] (fact) Comparison sorts need Ω(n log n) comparisons in the worst case
Text:
Three classic comparison sorts exist:

- **Bubble sort** repeatedly swaps neighbouring elements.
- **Merge sort** splits the data, sorts both halves and merges them.
- **Quick sort** partitions the data around a pivot.

Every comparison sort needs $\Omega(n \log n)$ comparisons in the worst case.`;

/** The writer's examples, exported so a test can hold them to the same checks as real output. */
export const WRITE_EXAMPLES = [
	{
		sources: [
			"Eine Funktion f heißt konvex, wenn $f(\\lambda x + (1-\\lambda) y) \\le \\lambda f(x) + (1-\\lambda) f(y)$ für alle $\\lambda \\in [0,1]$ gilt",
			"Der Graph einer konvexen Funktion liegt unterhalb jeder Sekante",
			"$f(x) = x^2$ ist konvex",
			"Zweite Ableitung ist 2 > 0",
		],
		trail: ["Convexity", "Definition"],
		text: "Eine Funktion $f$ heißt **konvex**, wenn $f(\\lambda x + (1-\\lambda) y) \\le \\lambda f(x) + (1-\\lambda) f(y)$ für alle $\\lambda \\in [0,1]$ gilt. Dabei liegt der Graph einer konvexen Funktion unterhalb jeder Sekante. Ein Beispiel ist $f(x) = x^2$; Anmerkung: die zweite Ableitung ist $2 > 0$.",
	},
	{
		sources: [
			"Bubble sort: repeatedly swaps neighbours",
			"Merge sort: splits, sorts both halves, merges",
			"Quick sort: partitions around a pivot",
			"Comparison sorts need Ω(n log n) comparisons in the worst case",
		],
		trail: ["Sorting", "Comparison sorts"],
		text: "Three classic comparison sorts exist:\n\n- **Bubble sort** repeatedly swaps neighbouring elements.\n- **Merge sort** splits the data, sorts both halves and merges them.\n- **Quick sort** partitions the data around a pivot.\n\nEvery comparison sort needs $\\Omega(n \\log n)$ comparisons in the worst case.",
	},
];

const MATH_HINT = `\n\nThe lines contain formulas: copy each formula exactly (as LaTeX in $...$), never change a symbol, index or number. Formulas written loosely (alpha <= 1, sum x_i) become proper LaTeX; do not complete or simplify them.`;

function outline(plan: Plan): string {
	return `Outline (one paragraph per item, in this order):\n${plan.paragraphs.map((p, i) => `${i + 1}. "${p.point}" (${p.form}) using lines [${p.ids.join(", ")}]`).join("\n")}\n`;
}

const avoidBlock = (avoid?: string[]) =>
	avoid?.length ? `\n\nEarlier versions the student did not like. Write it clearly differently (structure, order, wording), with the same facts:\n${avoid.map((a) => `---\n${a}`).join("\n")}\n---` : "";

export const writePrompt = (task: ParagraphTask, plan?: Plan) => ({
	system: WRITE_SYSTEM + (task.math ? MATH_HINT : ""),
	user: `${section(task)}${plan ? outline(plan) : ""}Source lines:\n${sourceLines(task)}${avoidBlock(task.avoid)}\n\nWrite the text now.\nText:`,
});

// ---------- 3. verify ----------

const VERIFY_SYSTEM = `You check study notes for fidelity. You get numbered SOURCE lines and a TEXT that was written from them, split into numbered sentences. For each sentence decide whether everything it states is supported by the source lines: "yes" (fully), "partly" (something is added or changed), "no" (not in the sources). Also list the numbers of source lines whose content is missing from the text.

Be strict about added facts, numbers, names, causal words (therefore, because) and changed meaning. Be lenient about wording, order and neutral connectives.

Answer with JSON only, no comments:
{"sentences":[{"n":1,"verdict":"yes","reason":""}],"missing":[]}
Give a short "reason" for every sentence that is not "yes".`;

export const verifyPrompt = (task: ParagraphTask, sentences: string[]) => ({
	system: VERIFY_SYSTEM,
	user: `SOURCE lines:\n${sourceLines(task)}\n\nTEXT:\n${sentences.map((s, i) => `S${i + 1}: ${s}`).join("\n")}\n\nCheck now (JSON only).`,
});

// ---------- 4. revise ----------

const PROBLEM: Record<Flag["kind"], (f: Flag) => string> = {
	number: (f) => `The number "${f.text}" is not in the source lines. Remove it or use the number from the lines.`,
	formula: (f) => `The formula ${f.text} does not match the source lines. Use the formulas exactly as written there.`,
	novel: (f) => `This contains content that is not in the source lines${f.detail ? ` (new words: ${f.detail})` : ""}: "${f.text}". Remove the new content or replace it with what the lines say.`,
	unsupported: (f) => `The sentence "${f.text}" is not (fully) supported by the source lines${f.detail ? ` (${f.detail})` : ""}. Fix it or remove the unsupported part.`,
	missing: (f) => `Content of this source is missing from the text: "${f.text}". Include it.`,
	verbose: () => "The text is much longer than the source lines. Make it more concise.",
};

export const revisePrompt = (task: ParagraphTask, previous: string, flags: Flag[], plan?: Plan) => ({
	system: WRITE_SYSTEM + (task.math ? MATH_HINT : ""),
	user: `${section(task)}${plan ? outline(plan) : ""}Source lines:\n${sourceLines(task)}\n\nPrevious text:\n${previous}\n\nProblems found in the previous text:\n${flags.map((f) => `- ${PROBLEM[f.kind](f)}`).join("\n")}\n\nWrite the complete corrected text. Fix exactly these problems, keep everything else, and follow all rules.\nText:`,
});

// ---------- cleaning and parsing answers ----------

export const stripThinking = (raw: string) => raw.replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, "").replace(/<think(?:ing)?>[\s\S]*$/i, "");

/** Brings a written paragraph into a clean Markdown shape: no headings, fences, labels or odd list markers; blank line between paragraphs. */
export function cleanParagraph(raw: string): string {
	let s = normalizeMathOutput(stripThinking(raw)).replace(/\r\n?/g, "\n");
	s = s.replace(/^\s*(?:text|paragraphs?|answer|output|note)\s*:\s*/i, "");
	s = s.replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, ""); // headings are the note's business (never `\s`: it would swallow the blank lines before the line)
	s = s.replace(/^[ \t]*[*•][ \t]+/gm, "- "); // one list marker
	s = s
		.split("\n")
		.map((l) => l.replace(/[ \t]+/g, " ").trimEnd())
		.join("\n")
		.replace(/\n{3,}/g, "\n\n")
		.trim();
	return s.replace(/^(["„“«])([\s\S]*)(["“”»])$/, "$2").trim(); // a model sometimes quotes the whole answer
}

/** First JSON object in an answer (models wrap it in text or code fences). */
export function extractJson(raw: string): any {
	const s = stripThinking(raw).replace(/```(?:json)?/gi, "");
	const start = s.indexOf("{");
	if (start < 0) return undefined;
	for (let end = s.lastIndexOf("}"); end > start; end = s.lastIndexOf("}", end - 1)) {
		try {
			return JSON.parse(s.slice(start, end + 1));
		} catch {
			// try a shorter slice
		}
	}
	return undefined;
}

/** A usable plan or undefined. Every line is used exactly once: unknown and repeated numbers are dropped, forgotten lines are added to the last paragraph. */
export function parsePlan(raw: string, ids: number[], max = MAX_PARAGRAPHS): Plan | undefined {
	const list = extractJson(raw)?.paragraphs;
	if (!Array.isArray(list)) return undefined;
	const valid = new Set(ids);
	const used = new Set<number>();
	const paragraphs: Plan["paragraphs"] = [];
	for (const p of list.slice(0, max)) {
		const own = (Array.isArray(p?.ids) ? p.ids : []).map(Number).filter((n: number) => valid.has(n) && !used.has(n));
		const unique = [...new Set<number>(own)];
		if (!unique.length) continue;
		unique.forEach((n) => used.add(n));
		paragraphs.push({ point: String(p?.point ?? "").slice(0, 120), ids: unique, form: p?.form === "list" ? "list" : "prose" });
	}
	if (!paragraphs.length) return undefined;
	const forgotten = ids.filter((id) => !used.has(id));
	if (forgotten.length) paragraphs[paragraphs.length - 1].ids.push(...forgotten);
	return { paragraphs };
}

export const defaultPlan = (ids: number[]): Plan => ({ paragraphs: [{ point: "", ids, form: "prose" }] });

/** The verifier's judgement or undefined if its answer cannot be read. */
export function parseVerdict(raw: string, sentenceCount: number, lineCount: number): Verdict | undefined {
	const j = extractJson(raw);
	if (!j || !Array.isArray(j.sentences)) return undefined;
	const sentences = j.sentences
		.map((s: any) => ({ n: Number(s?.n), verdict: ["yes", "partly", "no"].includes(s?.verdict) ? s.verdict : "yes", reason: typeof s?.reason === "string" ? s.reason.slice(0, 160) : "" }))
		.filter((s: { n: number }) => Number.isInteger(s.n) && s.n >= 1 && s.n <= sentenceCount);
	const missing = (Array.isArray(j.missing) ? j.missing : []).map(Number).filter((n: number) => Number.isInteger(n) && n >= 1 && n <= lineCount);
	return { sentences, missing };
}
