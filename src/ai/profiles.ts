// Model profiles: settings tuned for specific model families (Qwen 3.x / 3.5, Gemma 4). Pure logic, no Obsidian imports.
//
// Why profiles: both families are tuned for free-form chat, but this plugin needs short, faithful rewrites.
//  - Qwen 3.x/3.5 "think" by default: the thinking text would eat the token budget and slow every passage down -> off.
//  - Vendors recommend temperature 0.7 (Qwen, non-thinking) / 1.0 (Gemma 4). That is right for "write it again",
//    but the first attempt should be close to deterministic (it is cached and compared in the review) -> low temperature.
//  - Ollama may pick a huge default context for these models (and reloads the model when it changes) -> a small, fixed one,
//    and the model stays loaded between passages (loading a 20 GB MoE model per passage would be absurd).

export type ProfileId = "qwen35" | "gemma4" | "generic";
export type ProfilePref = "auto" | ProfileId;

export interface Sampling {
	temperature: number;
	top_p?: number;
	top_k?: number;
	presence_penalty?: number;
}

export interface ModelProfile {
	id: ProfileId;
	first: Sampling; // first attempt: (nearly) deterministic
	retry: Sampling; // "write it again": the vendor's recommended sampling
	think?: Sampling; // reasoning switched on (paragraph mode): the vendors recommend slightly different values then
	numCtx?: number; // Ollama: fixed context size (tokens)
	keepAlive?: string; // Ollama: how long the model stays loaded
	chatTemplateKwargs?: Record<string, unknown>; // OpenAI-compatible servers: switch thinking off
	plainMaxTokens?: number; // token budget when thinking cannot be switched off (leaves room for the reasoning)
}

export const GENERIC: ModelProfile = {
	id: "generic",
	first: { temperature: 0 },
	retry: { temperature: 0.7 },
	think: { temperature: 0.6 },
};

/**
 * Qwen 3 / 3.5 / 3.6 (incl. the A3B mixture-of-experts models). Non-thinking sampling per the model cards
 * (temperature 0.7, top_p 0.8, top_k 20). The recommended presence_penalty of 1.5 is left out on purpose: it fights endless
 * repetition in long answers, but in a 15-word rewrite it would push the model away from reusing the passage's own terms.
 */
export const QWEN35: ModelProfile = {
	id: "qwen35",
	first: { temperature: 0.3, top_p: 0.8, top_k: 20 },
	retry: { temperature: 0.7, top_p: 0.8, top_k: 20 },
	think: { temperature: 0.6, top_p: 0.95, top_k: 20 }, // Qwen model card, thinking mode
	numCtx: 4096,
	keepAlive: "30m",
	chatTemplateKwargs: { enable_thinking: false },
	plainMaxTokens: 1500,
};

/** Gemma 4 (E2B/E4B/12B/26B-A4B/31B). Thinking is opt-in there (<|think|>), so nothing to switch off. Vendor sampling: 1.0 / 0.95 / 64. */
export const GEMMA4: ModelProfile = {
	id: "gemma4",
	first: { temperature: 0.3, top_p: 0.95, top_k: 64 },
	retry: { temperature: 1.0, top_p: 0.95, top_k: 64 },
	think: { temperature: 1.0, top_p: 0.95, top_k: 64 },
	numCtx: 4096,
	keepAlive: "30m",
};

const PROFILES: Record<ProfileId, ModelProfile> = { qwen35: QWEN35, gemma4: GEMMA4, generic: GENERIC };

/** Family of a model name such as "qwen3.5:35b-a3b", "Qwen/Qwen3-8B", "gemma4:12b", "hf.co/…/gemma-4-12b-it-GGUF". */
export function detectProfile(model: string): ProfileId {
	if (/qwen[\s_-]?3/i.test(model)) return "qwen35";
	if (/gemma[\s_-]?4/i.test(model)) return "gemma4";
	return "generic";
}

export const profileFor = (pref: ProfilePref, model: string): ModelProfile => PROFILES[pref === "auto" ? detectProfile(model) : pref];

/** Quick picks for the settings (Ollama tags; "ollama pull <tag>" once). */
export const MODEL_PRESETS: { label: string; model: string }[] = [
	{ label: "Qwen 3.5 35B-A3B", model: "qwen3.5:35b-a3b" },
	{ label: "Gemma 4 12B", model: "gemma4:12b" },
	{ label: "Gemma 4 26B-A4B", model: "gemma4:26b" },
	{ label: "Gemma 4 E4B", model: "gemma4:e4b" },
	{ label: "Gemma 4 31B", model: "gemma4:31b" },
];
