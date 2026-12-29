// Model profiles: settings tuned for specific model families (Qwen 3.x, Gemma 3/4, Granite 4, Mistral Small 3). Pure logic, no Obsidian imports.
//
// Why profiles: the families differ in what their vendors recommend. Qwen and Gemma are tuned for free-form chat, but this plugin needs short, faithful rewrites.
//  - Qwen 3.x/3.5 "think" by default: the thinking text would eat the token budget and slow every passage down -> off.
//  - Vendors recommend temperature 0.7 (Qwen, non-thinking) / 1.0 (Gemma 4). That is right for "write it again",
//    but the first attempt should be close to deterministic (it is cached and compared in the review) -> low temperature.
//  - Ollama may pick a huge default context for these models (and reloads the model when it changes) -> a small, fixed one,
//    and the model stays loaded between passages (loading a 20 GB MoE model per passage would be absurd).

export type ProfileId = "qwen35" | "gemma4" | "granite4" | "mistral3" | "generic";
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
 * (temperature 0.7, top_p 0.8, top_k 20). The recommended presence_penalty of 1.5 is switched off on purpose: it fights endless
 * repetition in long answers, but in a 15-word rewrite it would push the model away from reusing the passage's own terms.
 * It has to be sent as 0: the Ollama library models set 1.5 themselves, which applies when the request says nothing.
 */
export const QWEN35: ModelProfile = {
	id: "qwen35",
	first: { temperature: 0.3, top_p: 0.8, top_k: 20, presence_penalty: 0 },
	retry: { temperature: 0.7, top_p: 0.8, top_k: 20, presence_penalty: 0 },
	think: { temperature: 0.6, top_p: 0.95, top_k: 20 }, // Qwen model card, thinking mode
	numCtx: 4096,
	keepAlive: "30m",
	chatTemplateKwargs: { enable_thinking: false },
	plainMaxTokens: 1500,
};

/** Gemma 3 and 4 (same recommended sampling). Thinking is opt-in in Gemma 4 (<|think|>) and absent in Gemma 3, so nothing to switch off. Vendor sampling: 1.0 / 0.95 / 64. */
export const GEMMA4: ModelProfile = {
	id: "gemma4",
	first: { temperature: 0.3, top_p: 0.95, top_k: 64 },
	retry: { temperature: 1.0, top_p: 0.95, top_k: 64 },
	think: { temperature: 1.0, top_p: 0.95, top_k: 64 },
	numCtx: 4096,
	keepAlive: "30m",
};

/** Granite 4: IBM recommends greedy decoding (temperature 0). "Write it again" needs some variation; 0.5 is our own choice. */
export const GRANITE4: ModelProfile = {
	id: "granite4",
	first: { temperature: 0, top_p: 1 },
	retry: { temperature: 0.5, top_p: 1 },
	numCtx: 4096,
	keepAlive: "30m",
};

/** Mistral Small 3.x: Mistral recommends a low temperature of 0.15. The retry value is our own choice. */
export const MISTRAL3: ModelProfile = {
	id: "mistral3",
	first: { temperature: 0.15, top_p: 1 },
	retry: { temperature: 0.5, top_p: 1 },
	numCtx: 4096,
	keepAlive: "30m",
};

const PROFILES: Record<ProfileId, ModelProfile> = { qwen35: QWEN35, gemma4: GEMMA4, granite4: GRANITE4, mistral3: MISTRAL3, generic: GENERIC };

/** Family of a model name such as "qwen3.5:35b-a3b", "Qwen/Qwen3-8B", "gemma4:12b", "hf.co/…/gemma-4-12b-it-GGUF". */
export function detectProfile(model: string): ProfileId {
	if (/qwen[\s_-]?3/i.test(model)) return "qwen35";
	if (/gemma[\s_-]?[34]/i.test(model)) return "gemma4";
	if (/granite[\s_-]?4/i.test(model)) return "granite4";
	if (/mistral[\s_-]?small[\s_-]?3/i.test(model)) return "mistral3";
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
	// low-end hardware (see README "Low-end hardware"); the 2B default tag is 8-bit, so the smaller 4-bit build is named
	{ label: "Qwen 3.5 4B · 8 GB RAM", model: "qwen3.5:4b" },
	{ label: "Qwen 3.5 2B · 4 GB RAM", model: "qwen3.5:2b-q4_K_M" },
	{ label: "Granite 4 Micro · 4 GB RAM", model: "granite4:micro" },
	// not "qwen3:4b": that tag always thinks and ignores the switch, which leaves the rewrite empty
	{ label: "Qwen 3 4B Instruct · 8 GB RAM", model: "qwen3:4b-instruct-2507-q4_K_M" },
	{ label: "Qwen 3 8B · 16 GB RAM", model: "qwen3:8b" },
	{ label: "Gemma 3 12B · 16 GB RAM", model: "gemma3:12b" },
	{ label: "Mistral Small 3.2 · 32 GB RAM", model: "mistral-small3.2:24b" },
];
