// Fidelity check of a written paragraph against its source lines: no model needed, pure logic.
// Finds what a model tends to get wrong when it turns notes into prose: invented numbers/formulas, sentences that
// are mostly new content, source lines that were dropped, text much longer than its sources.
import { canon, digitsOf } from "../math";
import { protectedTokens } from "./prompts";
import { ABBREVIATIONS, STOP_WORDS } from "./lexicon";

export type FlagKind = "number" | "formula" | "novel" | "unsupported" | "missing" | "verbose";

export interface Flag {
	kind: FlagKind;
	text: string; // the sentence, number, formula or source line concerned
	detail?: string; // e.g. the new words of a sentence, or the verifier's reason
	hard?: boolean; // makes the paragraph unusable (it is dropped and the original bullets stay)
	partial?: boolean; // the verifier only found part of the sentence unsupported (alone no reason to rewrite)
}

const MATH = /\$[^$\n]+\$/g;

/** Words of 4+ letters that are not function words, without formulas. */
export function contentWords(text: string): string[] {
	return (text.replace(MATH, " ").toLowerCase().match(/[\p{L}\p{M}]+/gu) ?? []).filter((w) => w.length >= 4 && !STOP_WORDS.has(w));
}

/** Crude stem that survives German/English inflection: the first four letters ("Funktionen" = "Funktion" = "funk", "sorts" = "sort"). */
export const stem = (w: string): string => w.slice(0, 4);

const stems = (text: string): string[] => contentWords(text).map(stem);

/** List markers are not numbers of the text. */
const withoutMarkers = (text: string) => text.replace(/^\s*(?:\d+[.)]|[-*])\s+/gm, "");
const numbersOf = (text: string): string[] => digitsOf(withoutMarkers(text)).map((n) => n.replace(",", "."));

/** Sentences (list items count as sentences). Abbreviations like "z.B." and decimals do not end one. */
export function splitSentences(text: string): string[] {
	const out: string[] = [];
	for (const raw of text.split("\n")) {
		const line = raw.trim().replace(/^(?:[-*]|\d+[.)])\s+/, "");
		if (!line) continue;
		let current = "";
		for (const part of line.split(/(?<=[.!?])\s+(?=[\p{Lu}$*\\(])/u)) {
			if (!current) current = part;
			else if (endsWithAbbreviation(current)) current += ` ${part}`;
			else {
				out.push(current);
				current = part;
			}
		}
		if (current) out.push(current);
	}
	return out;
}

const endsWithAbbreviation = (s: string) => ABBREVIATIONS.has((s.split(/\s+/).pop() ?? "").toLowerCase());

/** Notation-insensitive form for comparing tokens: "3,5" and "3.5" are the same number. */
const norm = (s: string) => canon(s).replace(/(\d),(\d)/g, "$1.$2");

const snippet = (s: string, n = 90) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export interface GroundReport {
	flags: Flag[];
	hard: boolean;
	novelRatio: number; // share of the paragraph's content words that appear nowhere in the sources
}

/**
 * @param sources the source lines (text only)
 * @param context words that are fine to use without being in a source line (the section's headings)
 */
export function checkParagraph(sources: string[], paragraph: string, context: string[] = []): GroundReport {
	const flags: Flag[] = [];
	const all = sources.join("\n");
	const known = new Set([...stems(all), ...context.flatMap(stems)]);

	// 1. numbers: every number of the text must be in the sources (invented numbers are the worst hallucination)
	const sourceNumbers = new Set(numbersOf(all));
	for (const n of new Set(numbersOf(paragraph))) if (!sourceNumbers.has(n)) flags.push({ kind: "number", text: n, hard: true });

	// 2. formulas: what stands in $...$ has to be in the sources, character for character (notation aside)
	const canonAll = norm(all);
	for (const f of paragraph.match(MATH) ?? []) if (!canonAll.includes(norm(f))) flags.push({ kind: "formula", text: f });

	// 3. sentences that consist mostly of words the sources do not contain
	let total = 0;
	let novel = 0;
	for (const sentence of splitSentences(paragraph)) {
		const s = stems(sentence);
		const fresh = s.filter((w) => !known.has(w));
		total += s.length;
		novel += fresh.length;
		if (fresh.length >= 4 && fresh.length / s.length > 0.6) flags.push({ kind: "novel", text: snippet(sentence), detail: [...new Set(fresh)].slice(0, 4).join(", ") });
	}
	const novelRatio = total ? novel / total : 0;
	if (total >= 12 && novelRatio > 0.5) flags.push({ kind: "novel", text: snippet(paragraph), detail: `${Math.round(novelRatio * 100)} %`, hard: true });

	// 4. nothing may get lost: numbers/formulas/units of the sources, and the content words of every source line
	const canonOut = norm(paragraph);
	const outStems = new Set(stems(paragraph));
	const missing = new Set<string>();
	for (const src of sources) {
		for (const tok of protectedTokens(src)) if (norm(tok) && !canonOut.includes(norm(tok))) missing.add(tok);
		const s = [...new Set(stems(src))];
		if (s.length >= 2 && s.filter((w) => outStems.has(w)).length / s.length < 0.34) missing.add(snippet(src, 70));
	}
	for (const m of missing) flags.push({ kind: "missing", text: m });

	// 5. much longer than the notes
	const words = (s: string) => s.split(/\s+/).filter(Boolean).length;
	if (words(paragraph) > 1.6 * words(all) + 40) flags.push({ kind: "verbose", text: `${words(paragraph)} / ${words(all)}` });

	return { flags, hard: flags.some((f) => f.hard), novelRatio };
}

/** Weighs a flag list: lower is better (used to keep the best of several versions). */
export function score(flags: Flag[]): number {
	const w: Record<FlagKind, number> = { number: 10, formula: 4, unsupported: 4, novel: 3, missing: 3, verbose: 1 };
	return flags.reduce((sum, f) => sum + w[f.kind] + (f.hard ? 100 : 0), 0);
}
