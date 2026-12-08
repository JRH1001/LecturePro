// Formula detection and LaTeX helpers. Pure logic, no Obsidian imports.
//
// Two layers work together:
//  1. latexify(): deterministic, instant, no AI. Wraps clearly recognizable formula fragments in $...$ ("x^{1-p}", "\sum_{i=1}^n x_i",
//     "x²", "∑ x_i", "E = mc^2") and cleans them up (unicode symbols -> LaTeX commands, "<=" -> \le, "alpha" -> \alpha, % -> \%).
//  2. needsLatex(): is there anything formula-like LEFT that the rules cannot handle safely? Then the AI gets that passage
//     (see ai/prompts.ts), and canon() lets the output guard check that the AI only changed notation, not content.

// ---------- unicode -> LaTeX ----------

const GREEK: Record<string, string> = {
	α: "\\alpha", β: "\\beta", γ: "\\gamma", δ: "\\delta", ε: "\\epsilon", ζ: "\\zeta", η: "\\eta", θ: "\\theta", ι: "\\iota", κ: "\\kappa",
	λ: "\\lambda", μ: "\\mu", µ: "\\mu", ν: "\\nu", ξ: "\\xi", π: "\\pi", ρ: "\\rho", σ: "\\sigma", ς: "\\varsigma", τ: "\\tau", υ: "\\upsilon",
	φ: "\\varphi", ϕ: "\\phi", χ: "\\chi", ψ: "\\psi", ω: "\\omega", ϑ: "\\vartheta", ϱ: "\\varrho",
	Γ: "\\Gamma", Δ: "\\Delta", Θ: "\\Theta", Λ: "\\Lambda", Ξ: "\\Xi", Π: "\\Pi", Σ: "\\Sigma", Φ: "\\Phi", Ψ: "\\Psi", Ω: "\\Omega",
};

/** Math symbols that PDFs and keyboards produce. Arrows stay out of the anchors (they are common in plain notes), but are converted inside a formula. */
const SYMBOLS: Record<string, string> = {
	"∑": "\\sum", "∏": "\\prod", "∫": "\\int", "√": "\\sqrt", "∂": "\\partial", "∇": "\\nabla", "∞": "\\infty",
	"≤": "\\le", "≥": "\\ge", "≠": "\\ne", "≈": "\\approx", "≡": "\\equiv", "∼": "\\sim", "∝": "\\propto",
	"±": "\\pm", "∓": "\\mp", "×": "\\times", "·": "\\cdot", "⋅": "\\cdot", "÷": "\\div",
	"∈": "\\in", "∉": "\\notin", "⊂": "\\subset", "⊆": "\\subseteq", "∪": "\\cup", "∩": "\\cap", "∀": "\\forall", "∃": "\\exists", "∅": "\\emptyset",
	"→": "\\to", "←": "\\leftarrow", "⇒": "\\Rightarrow", "⇔": "\\Leftrightarrow", "↔": "\\leftrightarrow", "⟂": "\\perp", "∥": "\\parallel", "∠": "\\angle",
	"−": "-", "–": "-",
};

/** Symbols that mark a passage as a formula on their own (arrows, ±, × and · are too common in prose). */
const ANCHOR_SYMBOLS = "∑∏∫√∂∇∞≤≥≠≈≡∈∉⊂⊆∪∩∀∃";

const SUPER: Record<string, string> = {
	"⁰": "0", "¹": "1", "²": "2", "³": "3", "⁴": "4", "⁵": "5", "⁶": "6", "⁷": "7", "⁸": "8", "⁹": "9", "⁺": "+", "⁻": "-", "ⁿ": "n", "ⁱ": "i", "ᵖ": "p", "ˣ": "x", "ᵏ": "k", "ᵐ": "m", "ᵗ": "t",
};
const SUB: Record<string, string> = {
	"₀": "0", "₁": "1", "₂": "2", "₃": "3", "₄": "4", "₅": "5", "₆": "6", "₇": "7", "₈": "8", "₉": "9", "₊": "+", "₋": "-", "ₙ": "n", "ᵢ": "i", "ⱼ": "j", "ₖ": "k", "ₘ": "m", "ₓ": "x", "ₜ": "t",
};
const SUPER_CLASS = `[${Object.keys(SUPER).join("")}]`;
const SUB_CLASS = `[${Object.keys(SUB).join("")}]`;

const GREEK_NAMES =
	"alpha|beta|gamma|delta|epsilon|varepsilon|zeta|eta|theta|vartheta|iota|kappa|lambda|mu|nu|xi|pi|rho|varrho|sigma|tau|upsilon|phi|varphi|chi|psi|omega|Gamma|Delta|Theta|Lambda|Xi|Pi|Sigma|Phi|Psi|Omega";
const FUNCTIONS = "sin|cos|tan|cot|arcsin|arccos|arctan|sinh|cosh|tanh|log|ln|exp|lim|max|min|sup|inf|det|arg|deg";

// ---------- the user's own terms ----------

/** An extra notation the user wants recognized, optionally with the LaTeX it stands for: "integral => \int" or just "dx". */
export interface CustomTerm {
	term: string;
	latex?: string;
}

const MAX_TERMS = 60;
const MAX_TERM_LENGTH = 40;

/** One entry per line: `term` or `term => \latex` (`->`, `→` and `=` work too). Empty lines and lines starting with # are ignored. */
export function parseTerms(text: string): CustomTerm[] {
	const out: CustomTerm[] = [];
	for (const raw of text.split(/\r?\n/)) {
		const line = raw.trim();
		if (!line || line.startsWith("#")) continue;
		const m = line.match(/^(.+?)\s*(?:=>|->|→|=)\s*(\S.*)$/);
		const term = (m ? m[1] : line).trim();
		const latex = m?.[2].trim();
		if (!term || term.length > MAX_TERM_LENGTH || /\s/.test(term) || out.some((x) => x.term.toLowerCase() === term.toLowerCase())) continue;
		out.push(latex ? { term, latex } : { term });
		if (out.length >= MAX_TERMS) break;
	}
	return out;
}

export const termLine = (t: CustomTerm): string => (t.latex ? `${t.term} => ${t.latex}` : t.term);

/** Stable text form of a term list (cache keys). */
export const termsKey = (terms?: CustomTerm[]): string => (terms ?? []).map(termLine).join("\n");

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Whole-word, case-insensitive matcher for the terms; null when there are none. The `g` flag is only set for replacing. */
function termMatcher(terms: CustomTerm[] | undefined, global = false): RegExp | null {
	if (!terms?.length) return null;
	const alternatives = [...terms].sort((a, b) => b.term.length - a.term.length).map((t) => escapeRe(t.term));
	return new RegExp(`(?<![\\p{L}\\p{N}\\\\])(?:${alternatives.join("|")})(?![\\p{L}\\p{N}])`, global ? "giu" : "iu");
}

const findTerm = (terms: CustomTerm[] | undefined, word: string) => terms?.find((t) => t.term.toLowerCase() === word.toLowerCase());

// ---------- protected segments (never touched) ----------

/** Existing math ($$..$$, $..$), code, wiki links and Obsidian comments are left exactly as they are. */
const PROTECTED = /(\$\$[\s\S]*?\$\$|\$[^$\n]+\$|`[^`\n]*`|\[\[[^\]\n]*\]\]|%%[\s\S]*?%%)/g;

/** Splits into [plain, protected, plain, protected, ...]; every odd entry is protected. */
const segments = (text: string): string[] => text.split(PROTECTED);

// ---------- tokens ----------

interface Token {
	core: string; // without trailing punctuation
	trail: string; // trailing .,;:!? (ends the clause: a formula never continues behind it)
	start: number;
	end: number; // end of core
}

/** Splits at whitespace, but never inside {...} (LaTeX groups like x^{1 - p}). */
function tokenize(s: string): Token[] {
	const out: Token[] = [];
	let depth = 0;
	let start = -1;
	const push = (end: number) => {
		const raw = s.slice(start, end);
		const m = raw.match(/^(.*?)([.,;:!?]*)$/s)!;
		// a lone "." or "," is not a token of its own
		out.push({ core: m[1], trail: m[2], start, end: start + m[1].length });
		start = -1;
	};
	for (let i = 0; i < s.length; i++) {
		const c = s[i];
		if (/\s/.test(c) && depth <= 0) {
			if (start >= 0) push(i);
			continue;
		}
		if (start < 0) start = i;
		if (c === "{") depth++;
		else if (c === "}") depth = Math.max(0, depth - 1);
	}
	if (start >= 0) push(s.length);
	return out.filter((t) => t.core);
}

// ---------- anchors and glue ----------

const COMMAND = /(?:^|[^A-Za-z0-9:\\])\\[A-Za-z]+/; // \sum, \alpha, \frac ... (not C:\Users)
const CARET = /[\p{L}\p{N})\]}]\^(?:\{[^{}]*\}|[-+]?[\p{L}\p{N}]{1,3}|\\[A-Za-z]+)/u; // x^2, mc^2, e^{-x}, (a+b)^2, 10^-3
const SUBSCRIPT = /(?:^|[^\p{L}\p{N}])[\p{L}\p{N}]_(?:\{[^{}]*\}|[\p{L}\p{N}]{1,2})(?![\p{L}\p{N}])/u; // x_i, R_L, a_{ij} (not snake_case)
const UNI_ANCHOR = new RegExp(`[${ANCHOR_SYMBOLS}]|[\\p{L}\\p{N})]${SUPER_CLASS}|[\\p{L}\\p{N}]${SUB_CLASS}`, "u");

const RELATION_TOKEN = /^\p{L}\w{0,2}(?:<=|>=|[=<>])[\p{L}\p{N}(\\-][^\s]*$/u; // p<1, x=5
const RELATION_SIGN = /^(?:=|<|>|<=|>=|≤|≥|≈|≠|≡|:=)$/;
const isAnchor = (tok: string) => RELATION_TOKEN.test(tok) || COMMAND.test(tok) || CARET.test(tok) || SUBSCRIPT.test(tok) || UNI_ANCHOR.test(tok);

const OPERATOR = /^(?:[=+\-−*\/<>≤≥≠≈≡·×÷±]|<=|>=|!=|==|:=|\\(?:le|leq|ge|geq|ne|neq|cdot|times|pm|approx|to|in))+$/;
const NUMBER = /^[+\-−]?\d+(?:[.,]\d+)?$/;
const AMBIGUOUS_LETTER = /^[aAI]$/; // also ordinary words
const SINGLE_LETTER = /^\p{L}$/u;
const CALL = /^\p{L}{0,4}[(\[|]([^()\[\]|\s]{1,12})[)\]|]$/u; // f(x), (a+b), [0,1], |x|
const FRACTION = /^[\p{L}\p{N}]{1,3}\/[\p{L}\p{N}]{1,3}$/u; // 1/n, a/b
const PRODUCT = /^(?:\d+\p{L}{1,3}|\p{L}\d+)$/u; // 2ab, 3x, x2
const OPEN_ATOM = /^[(\[|]+[\p{L}\p{N}]{1,3}$/u; // "(a" of "(a + b)"
const CLOSE_ATOM = /^[\p{L}\p{N}]{1,3}[)\]|]+$/u; // "b)" of "(a + b)"

type Kind = "operator" | "ambiguous" | "glue" | null;

function glueKind(tok: string, terms?: CustomTerm[]): Kind {
	if (OPERATOR.test(tok)) return "operator";
	if (findTerm(terms, tok)) return "glue"; // "dx" or "integral" next to a formula belongs to it
	if (NUMBER.test(tok)) return "glue";
	if (SINGLE_LETTER.test(tok)) return AMBIGUOUS_LETTER.test(tok) ? "ambiguous" : "glue";
	if (FRACTION.test(tok) || PRODUCT.test(tok)) return "glue";
	const call = tok.match(CALL);
	if (call) return call[1].length <= 2 || /[\d+\-*\/^_=<>]/.test(call[1]) ? "glue" : null;
	return OPEN_ATOM.test(tok) || CLOSE_ATOM.test(tok) ? "glue" : null;
}

// ---------- conversion of one formula span ----------

/** Pure formula text (typed LaTeX, plain ASCII or PDF unicode) -> clean LaTeX. */
export function toLatexMath(span: string, terms?: CustomTerm[]): string {
	let s = span.trim();
	// unicode super/subscripts: x¹⁻ᵖ -> x^{1-p}
	s = s.replace(new RegExp(`${SUPER_CLASS}+`, "gu"), (m) => `^{${[...m].map((c) => SUPER[c]).join("")}}`);
	s = s.replace(new RegExp(`${SUB_CLASS}+`, "gu"), (m) => `_{${[...m].map((c) => SUB[c]).join("")}}`);
	// symbols and Greek letters (a space after a command keeps "\alpha x" from becoming "\alphax")
	s = s.replace(/[^\x00-\x7f]/gu, (c, at: number, all: string) => {
		const cmd = GREEK[c] ?? SYMBOLS[c];
		if (!cmd) return c;
		return cmd.startsWith("\\") && /[A-Za-z]/.test(all[at + 1] ?? "") ? `${cmd} ` : cmd;
	});
	s = s.replace(/<=/g, "\\le ").replace(/>=/g, "\\ge ").replace(/!=/g, "\\ne ").replace(/->/g, "\\to ");
	s = s.replace(/(?<![\\\w])sqrt\(([^()]*)\)/g, "\\sqrt{$1}");
	// the user's own terms: "integral => \int" (a term without LaTeX stays as typed)
	const own = termMatcher(terms?.filter((t) => t.latex), true);
	if (own) s = s.replace(own, (word) => findTerm(terms, word)!.latex!);
	// spelled-out Greek letters and function names (only inside a formula, so prose stays untouched)
	s = s.replace(new RegExp(`(?<![\\\\\\p{L}])(${GREEK_NAMES})(?![\\p{L}])`, "gu"), "\\$1");
	s = s.replace(new RegExp(`(?<![\\\\\\p{L}])(${FUNCTIONS})(?![\\p{L}])`, "g"), "\\$1");
	// unbraced multi-character or signed scripts: x^-3 -> x^{-3}, x^12 -> x^{12}, x_12 -> x_{12}
	s = s.replace(/([\^_])(?!\{)([-+]?[\p{L}\p{N}]{2,}|[-+][\p{L}\p{N}])/gu, "$1{$2}");
	// characters that break MathJax (% starts a comment!)
	s = s.replace(/(?<!\\)([%#&])/g, "\\$1");
	// `*` is a multiplication dot, not an asterisk
	s = s.replace(/\s*\*\s*/g, " \\cdot ");
	return s.replace(/[ \t]+/g, " ").replace(/ +$/, "").trim();
}

/** Unbalanced brackets at the edges of a span belong to the prose around it. */
function trimBrackets(text: string, from: number, to: number): [number, number] {
	for (const [open, close] of [["(", ")"], ["[", "]"]]) {
		const span = () => text.slice(from, to);
		const count = (ch: string) => span().split(ch).length - 1;
		while (count(close) > count(open) && text[to - 1] === close) to--;
		while (count(open) > count(close) && text[from] === open) from++;
	}
	return [from, to];
}

/** Finds formula spans in a plain (unprotected) piece of text and wraps them. */
function latexifyPlain(text: string, terms?: CustomTerm[]): string {
	const kindOf = (tok: string) => glueKind(tok, terms);
	const tokens = tokenize(text);
	const used = new Array<boolean>(tokens.length).fill(false);
	const spans: [number, number][] = []; // token index ranges

	// "x = 5", "p < 1": a relation sign between two plain symbols or numbers is a formula on its own
	const relation = (i: number) => {
		const [prev, tok, next] = [tokens[i - 1], tokens[i], tokens[i + 1]];
		if (!prev || !next || prev.trail || !RELATION_SIGN.test(tok.core)) return false;
		const ok = (x: Token) => ["glue", "ambiguous"].includes(kindOf(x.core) ?? "") || isAnchor(x.core);
		return ok(prev) && ok(next);
	};

	tokens.forEach((tok, i) => {
		if (used[i] || !(isAnchor(tok.core) || relation(i))) return;
		let lo = i;
		let hi = i;
		// to the left: a token that carries trailing punctuation ended its clause and cannot be part of the formula
		for (let j = i - 1; j >= 0 && !used[j] && !tokens[j].trail; j--) {
			const kind = kindOf(tokens[j].core);
			if (!kind || (kind === "ambiguous" && kindOf(tokens[j + 1].core) !== "operator")) break;
			lo = j;
		}
		// to the right
		for (let k = i + 1; k < tokens.length && !tokens[k - 1].trail; k++) {
			if (used[k]) break;
			const kind = kindOf(tokens[k].core) ?? (isAnchor(tokens[k].core) ? "glue" : null);
			if (!kind || (kind === "ambiguous" && kindOf(tokens[k - 1].core) !== "operator")) break;
			hi = k;
		}
		// a formula neither starts nor ends with an operator
		while (lo < hi && kindOf(tokens[lo].core) === "operator") lo++;
		while (hi > lo && kindOf(tokens[hi].core) === "operator") hi--;
		for (let k = lo; k <= hi; k++) used[k] = true;
		spans.push([lo, hi]);
	});

	let out = "";
	let pos = 0;
	for (const [lo, hi] of spans) {
		const [from, to] = trimBrackets(text, tokens[lo].start, tokens[hi].end);
		if (from >= to) continue;
		const latex = toLatexMath(text.slice(from, to), terms);
		if (!latex) continue;
		out += text.slice(pos, from) + `$${latex}$`;
		pos = to;
	}
	return out + text.slice(pos);
}

/** Wraps every clearly recognizable formula in $...$ and normalizes it to LaTeX. Idempotent; existing math, code and links are untouched. */
export function latexify(text: string, terms?: CustomTerm[]): string {
	return segments(text)
		.map((part, i) => (i % 2 ? part : latexifyPlain(part, terms)))
		.join("");
}

// ---------- detection for the AI step ----------

const GREEK_CHAR = new RegExp(`[${Object.keys(GREEK).join("")}]`, "u");
const SYMBOL_CHAR = new RegExp(`[${Object.keys(SYMBOLS).filter((c) => !"−–·".includes(c)).join("")}]`, "u");
const RELATION = /(?:^|[\s(])[\p{L}]\w?(?:\([^()\s]*\))?\s*(?:=|<|>|<=|>=|≤|≥|≈)\s*[\p{L}\p{N}(\\-]/u; // x = 5, p < 1, f(x)=x
const ASCII_MATH_WORD = new RegExp(`(?:^|[\\s(])(?:${GREEK_NAMES}|sum|int|prod|sqrt)(?=$|[\\s_^(),.;])`);

/** Formula-like content that is NOT inside $...$ yet. */
export function needsLatex(text: string, terms?: CustomTerm[]): boolean {
	const own = termMatcher(terms);
	return segments(text).some(
		(part, i) =>
			i % 2 === 0 &&
			(isAnchor(part) || GREEK_CHAR.test(part) || SYMBOL_CHAR.test(part) || RELATION.test(part) || ASCII_MATH_WORD.test(part) || (own?.test(part) ?? false))
	);
}

/** The passage contains math (already in $...$ or still to be formatted). */
export const hasMath = (text: string, terms?: CustomTerm[]): boolean => /\$[^$\n]+\$/.test(text) || needsLatex(text, terms);

// ---------- comparing notation-insensitively ----------

const WORDS: [RegExp, string][] = [
	[/<=|\\leq?\b/g, " le "],
	[/>=|\\geq?\b/g, " ge "],
	[/!=|\\neq?\b/g, " ne "],
	[/->|\\rightarrow\b|\\to\b/g, " to "],
	[/\\cdot\b|\*/g, " cdot "],
];

/**
 * Canonical form of a passage that ignores HOW math is written, but not WHAT is written:
 * "x²", "x^2", "x^{2}", "$x^{2}$" are equal; "∑" = "\sum" = "sum"; "α" = "\alpha"; "1/n" = "\frac{1}{n}".
 * Used by the output guard: the AI may change the notation, never numbers, letters or words.
 */
export function canon(s: string, terms?: CustomTerm[]): string {
	let r = s.replace(new RegExp(`${SUPER_CLASS}`, "gu"), (c) => SUPER[c]).replace(new RegExp(`${SUB_CLASS}`, "gu"), (c) => SUB[c]);
	// "integral" = "int" = "\int" = "∫" when the user said so
	const own = termMatcher(terms?.filter((t) => t.latex), true);
	if (own) r = r.replace(own, (word) => ` ${findTerm(terms, word)!.latex!.replace(/\\/g, "")} `);
	r = r.replace(/[^\x00-\x7f]/gu, (c) => {
		const cmd = GREEK[c] ?? SYMBOLS[c];
		return cmd ? ` ${cmd.replace(/^\\/, "")} ` : c;
	});
	for (const [re, word] of WORDS) r = r.replace(re, word);
	for (let i = 0; i < 3; i++) r = r.replace(/\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, "$1/$2");
	r = r
		.replace(/\\(?:left|right|displaystyle|mathrm|mathbf|mathit|text|operatorname|boldsymbol|bigl|bigr|big)\b/g, "")
		.replace(/\\[,;:! ]/g, "")
		.replace(/\\%/g, "%")
		.replace(/[\\${}^_()[\]]/g, "") // notation only
		.replace(/\s+/g, "")
		.replace(/[.,;:]+$/, "");
	return r;
}

/** Digits as they would be read in the formula ("x²" -> 2). */
export const digitsOf = (s: string): string[] =>
	s
		.replace(new RegExp(SUPER_CLASS, "gu"), (c) => SUPER[c])
		.replace(new RegExp(SUB_CLASS, "gu"), (c) => SUB[c])
		.match(/\d+(?:[.,]\d+)?/g) ?? [];

/** Well-formed inline math: an even number of single dollar signs, no $$ blocks, no empty formulas, no \( \) delimiters. */
export function validMathDelimiters(s: string): boolean {
	if (/\$\$|\\\(|\\\)|\\\[|\\\]/.test(s)) return false;
	const stripped = s.replace(/\\\$/g, "");
	const dollars = stripped.match(/\$/g)?.length ?? 0;
	return dollars % 2 === 0 && !/\$\s*\$/.test(stripped);
}

/** Models like to answer with \( \), $$ $$ or code fences: bring them to plain inline $...$. */
export function normalizeMathOutput(s: string): string {
	return s
		.replace(/```[a-z]*\s*([\s\S]*?)```/gi, "$1")
		.replace(/\\\(\s*([\s\S]*?)\s*\\\)/g, "$$$1$")
		.replace(/\\\[\s*([\s\S]*?)\s*\\\]/g, "$$$1$")
		.replace(/\$\$\s*([^$]*?)\s*\$\$/g, "$$$1$")
		// Obsidian wants no space right after the opening or before the closing $; pairs are read left to right
		.replace(/\$([^$\n]*)\$/g, (_m, inner: string) => `$${inner.trim()}$`);
}

// ---------- notes ----------

/** Applies latexify() to the text of every heading and bullet of a note. */
export function latexNodes<T extends { t: string; text?: string }>(nodes: T[], terms?: CustomTerm[]): T[] {
	return nodes.map((n) => ((n.t === "heading" || n.t === "bullet") && n.text ? { ...n, text: latexify(n.text, terms) } : n));
}
