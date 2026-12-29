// Settings and types for the optional AI rewriting. No Obsidian imports.

import { DEFAULT_PARAGRAPH, ParagraphSettings, loadParagraph } from "./paragraph-types";
import { ProfilePref } from "./profiles";

export type Provider = "ollama" | "huggingface" | "openai" | "t5" | "t5local";

/**
 * bullet   = compact note style (elliptical / block style): drops filler, keeps the key relation.
 * sentence = one complete, standalone sentence.
 * nominal  = noun-phrase style, used for headings.
 * keep     = leave the wording alone and only write formulas as LaTeX (formula step without rewriting).
 */
export type Style = "bullet" | "sentence" | "nominal" | "keep";

/** The styles the user can pick for facts/examples ("nominal" is for headings, "keep" = only format formulas, wording unchanged). */
export type RewriteStyle = Exclude<Style, "nominal" | "keep">;

/** What gets rewritten. Facts and examples are on by default; everything else is opt-in. */
export interface Targets {
	fact: boolean; // plain, bold and definition bullets
	example: boolean;
	heading: boolean; // highlight headings and "!heading" sticky notes (always nominal style)
	comment: boolean; // comments on highlights / image captions
	note: boolean; // lines of sticky notes
}

/** bullets = every bullet is rewritten on its own; paragraphs = the bullets of a section are written into continuous text. */
export type AiMode = "bullets" | "paragraphs";

export interface AiSettings {
	provider: Provider;
	urls: Record<Provider, string>;
	models: Record<Provider, string>;
	profile: ProfilePref; // tuned settings per model family ("auto" = detect from the model name)
	mode: AiMode;
	paragraph: ParagraphSettings; // settings of the paragraph mode
	style: RewriteStyle; // style for facts/examples
	targets: Targets;
	minWords: number; // passages shorter than this are left alone
	concurrency: number;
	keepOriginal: boolean; // keep the original as a hidden %%comment%% after the rewritten text
	python: string; // local T5 server: Python executable ("" = python3 / python on Windows)
	autoStart: boolean; // local T5 server: start/stop it together with the plugin
}

export const HF_BASE = "https://router.huggingface.co/v1";

export const DEFAULT_AI: AiSettings = {
	provider: "ollama",
	urls: {
		ollama: "http://127.0.0.1:11434",
		huggingface: HF_BASE,
		openai: "http://127.0.0.1:1234/v1", // LM Studio default
		t5: "https://router.huggingface.co/hf-inference/models/{model}",
		t5local: "http://127.0.0.1:8765",
	},
	models: {
		ollama: "gemma4:12b",
		huggingface: "Qwen/Qwen2.5-7B-Instruct",
		openai: "",
		t5: "google/flan-t5-large",
		t5local: "google/flan-t5-base",
	},
	profile: "auto",
	mode: "bullets",
	paragraph: DEFAULT_PARAGRAPH,
	style: "bullet",
	targets: { fact: true, example: true, heading: false, comment: false, note: false },
	minWords: 3,
	concurrency: 2,
	keepOriginal: false,
	python: "",
	autoStart: true,
};

const PROVIDERS: Provider[] = ["ollama", "huggingface", "openai", "t5", "t5local"];

/** Merge saved AI settings over the defaults; wrong types fall back to defaults. */
export function loadAi(saved: any): AiSettings {
	const d = DEFAULT_AI;
	const str = (v: unknown, fallback: string) => (typeof v === "string" ? v : fallback);
	const num = (v: unknown, fallback: number, lo: number, hi: number) =>
		typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : fallback;
	const rec = (key: "urls" | "models") =>
		Object.fromEntries(PROVIDERS.map((p) => [p, str(saved?.[key]?.[p], d[key][p])])) as Record<Provider, string>;
	return {
		provider: PROVIDERS.includes(saved?.provider) ? saved.provider : d.provider,
		urls: rec("urls"),
		models: rec("models"),
		profile: ["auto", "qwen35", "gemma4", "granite4", "mistral3", "generic"].includes(saved?.profile) ? saved.profile : d.profile,
		mode: saved?.mode === "paragraphs" ? "paragraphs" : "bullets",
		paragraph: loadParagraph(saved?.paragraph),
		style: saved?.style === "sentence" ? "sentence" : "bullet",
		targets: Object.fromEntries(
			Object.entries(d.targets).map(([k, v]) => [k, typeof saved?.targets?.[k] === "boolean" ? saved.targets[k] : v])
		) as unknown as Targets,
		minWords: num(saved?.minWords, d.minWords, 0, 20),
		concurrency: num(saved?.concurrency, d.concurrency, 1, 8),
		keepOriginal: typeof saved?.keepOriginal === "boolean" ? saved.keepOriginal : d.keepOriginal,
		python: str(saved?.python, d.python),
		autoStart: typeof saved?.autoStart === "boolean" ? saved.autoStart : d.autoStart,
	};
}
