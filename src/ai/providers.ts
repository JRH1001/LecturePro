// Model backends behind one function: Ollama, Hugging Face (router), OpenAI-compatible servers, T5-style text2text endpoints.
// HTTP is injected so everything can be tested against local mock servers.
import { t } from "../i18n";
import { chatPrompt, t5Prompt, Task } from "./prompts";
import { ModelProfile, Sampling, profileFor } from "./profiles";
import { AiSettings, HF_BASE, Provider, Style } from "./types";

export interface HttpRequest {
	url: string;
	method?: "GET" | "POST";
	headers?: Record<string, string>;
	body?: string;
}
export interface HttpResponse {
	status: number;
	text: string;
}
export type Http = (req: HttpRequest) => Promise<HttpResponse>;

/** Settings plus the secret token. */
export interface AiConn {
	ai: AiSettings;
	apiKey: string;
}

export class AiError extends Error {
	constructor(message: string, public status?: number) {
		super(message);
	}
}

const MAX_TOKENS: Record<Style, number> = { bullet: 160, sentence: 220, nominal: 60, keep: 220 };
const MATH_EXTRA_TOKENS = 120; // LaTeX needs many more tokens than the same formula as plain text
const trimSlash = (u: string) => u.trim().replace(/\/+$/, "");

/** Base URL actually used for the chosen provider (Hugging Face is fixed). */
export const baseUrl = (c: AiConn): string => (c.ai.provider === "huggingface" ? HF_BASE : trimSlash(c.ai.urls[c.ai.provider]));

function serverMessage(text: string): string {
	try {
		const j = JSON.parse(text);
		const e = j?.error;
		return String(typeof e === "string" ? e : e?.message ?? j?.message ?? text).slice(0, 160);
	} catch {
		return text.slice(0, 160);
	}
}

async function send(c: AiConn, http: Http, req: HttpRequest): Promise<HttpResponse> {
	const p: Provider = c.ai.provider;
	let res: HttpResponse;
	try {
		res = await http(req);
	} catch {
		throw new AiError(
			p === "ollama" ? t("aiErrOllamaDown", baseUrl(c)) : p === "t5local" ? t("aiErrT5Down", baseUrl(c)) : t("aiErrServerDown", req.url)
		);
	}
	if (res.status >= 200 && res.status < 300) return res;
	if (res.status === 401 || res.status === 403) throw new AiError(t("aiErrAuth"));
	if (res.status === 404 && p === "ollama") throw new AiError(t("aiErrModel", c.ai.models.ollama));
	throw new AiError(t("aiErrHttp", res.status, serverMessage(res.text)), res.status);
}

function auth(c: AiConn): Record<string, string> {
	return c.apiKey.trim() ? { Authorization: `Bearer ${c.apiKey.trim()}` } : {};
}

const parse = (text: string): any => {
	try {
		return JSON.parse(text);
	} catch {
		throw new AiError(t("aiErrEmpty"));
	}
};

/** Ollama request options for a model profile (the generic profile sends just temperature and the token limit, as before). */
function ollamaOptions(profile: ModelProfile, s: Sampling, maxTokens: number): Record<string, number> {
	const o: Record<string, number> = { temperature: s.temperature, num_predict: maxTokens };
	if (s.top_p !== undefined) o.top_p = s.top_p;
	if (s.top_k !== undefined) o.top_k = s.top_k;
	if (s.presence_penalty !== undefined) o.presence_penalty = s.presence_penalty;
	if (profile.numCtx) o.num_ctx = profile.numCtx;
	return o;
}

const hasExtras = (p: ModelProfile) => p.first.top_k !== undefined || !!p.chatTemplateKwargs;

/** OpenAI-style body. `extras` adds the non-standard fields; without them thinking models get a larger token budget. */
function chatBody(model: string, messages: unknown[], profile: ModelProfile, s: Sampling, maxTokens: number, extras: boolean) {
	const body: Record<string, unknown> = { model, messages, temperature: s.temperature, max_tokens: maxTokens, stream: false };
	if (s.top_p !== undefined) body.top_p = s.top_p;
	if (extras) {
		if (s.top_k !== undefined) body.top_k = s.top_k;
		if (profile.chatTemplateKwargs) body.chat_template_kwargs = profile.chatTemplateKwargs;
	} else if (profile.chatTemplateKwargs && profile.plainMaxTokens) {
		body.max_tokens = Math.max(maxTokens, profile.plainMaxTokens); // thinking could not be switched off: leave room for it
	}
	return body;
}

/** Builds the generate function for the configured provider. Throws AiError with a readable message. */
export function makeGenerate(c: AiConn, http: Http): (task: Task) => Promise<string> {
	const { provider, models } = c.ai;
	const model = models[provider].trim();
	if (!model) throw new AiError(t("aiErrNoModel"));
	if (provider === "huggingface" && !c.apiKey.trim()) throw new AiError(t("aiErrNoKey"));
	const json = { "Content-Type": "application/json" };
	const profile = profileFor(c.ai.profile, model);

	return async (task) => {
		const maxTokens = MAX_TOKENS[task.style] + (task.math ? MATH_EXTRA_TOKENS : 0);
		const sampling = task.retry ? profile.retry : profile.first; // first attempt (nearly) deterministic, "write it again" varies
		const temperature = sampling.temperature;
		let answer: unknown;

		if (provider === "t5" || provider === "t5local") {
			const res = await send(c, http, {
				url: provider === "t5" ? baseUrl(c).replace("{model}", model) : `${baseUrl(c)}/`, // the local server loads its model at start-up
				method: "POST",
				headers: { ...json, ...auth(c) },
				body: JSON.stringify({ inputs: t5Prompt(task), parameters: { max_new_tokens: maxTokens, ...(task.retry ? { do_sample: true, temperature } : {}) } }),
			});
			const j = parse(res.text);
			const first = Array.isArray(j) ? j[0] : j;
			answer = first?.generated_text ?? first?.summary_text ?? first?.translation_text;
		} else {
			const { system, user } = chatPrompt(task);
			const messages = [
				{ role: "system", content: system },
				{ role: "user", content: user },
			];
			if (provider === "ollama") {
				const body: any = { model, messages, stream: false, think: false, options: ollamaOptions(profile, sampling, maxTokens) };
				if (profile.keepAlive) body.keep_alive = profile.keepAlive;
				const url = `${baseUrl(c)}/api/chat`;
				let res = await send(c, http, { url, method: "POST", headers: json, body: JSON.stringify(body) }).catch((e) => e);
				if (res instanceof AiError && /think/i.test(res.message)) {
					// older Ollama versions / models without thinking support reject the flag -> retry without it
					delete body.think;
					res = await send(c, http, { url, method: "POST", headers: json, body: JSON.stringify(body) });
				}
				if (res instanceof Error) throw res;
				answer = parse(res.text)?.message?.content;
			} else {
				const url = `${baseUrl(c)}/chat/completions`;
				const post = (extras: boolean) =>
					send(c, http, { url, method: "POST", headers: { ...json, ...auth(c) }, body: JSON.stringify(chatBody(model, messages, profile, sampling, maxTokens, extras)) });
				const tuned = hasExtras(profile);
				// Non-standard fields (top_k, chat_template_kwargs, ...) may be rejected by some servers: retry once with the plain request
				let res = await post(tuned).catch((e) => e);
				if (res instanceof AiError && tuned && (res.status === 400 || res.status === 422)) res = await post(false);
				if (res instanceof Error) throw res;
				answer = parse(res.text)?.choices?.[0]?.message?.content;
			}
		}
		if (typeof answer !== "string" || !answer.trim()) throw new AiError(t("aiErrEmpty"));
		return answer;
	};
}

/** Installed (Ollama) or available (OpenAI-compatible / Hugging Face router) model names; none for T5 endpoints. */
export async function listModels(c: AiConn, http: Http): Promise<string[]> {
	if (c.ai.provider === "t5" || c.ai.provider === "t5local") return [];
	const ollama = c.ai.provider === "ollama";
	const res = await send(c, http, { url: `${baseUrl(c)}${ollama ? "/api/tags" : "/models"}`, headers: auth(c) });
	const j = parse(res.text);
	const names: unknown[] = ollama ? (j?.models ?? []).map((m: any) => m?.name) : (j?.data ?? []).map((m: any) => m?.id);
	return names.filter((n): n is string => typeof n === "string").sort();
}
