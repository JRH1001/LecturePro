import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, IncomingMessage, ServerResponse } from "node:http";
import { AddressInfo } from "node:net";
import { GEMMA4, GENERIC, MODEL_PRESETS, QWEN35, detectProfile, profileFor } from "../src/ai/profiles";
import { cleanOutput } from "../src/ai/prompts";
import { Http, makeChat, makeGenerate } from "../src/ai/providers";
import { DEFAULT_AI, loadAi } from "../src/ai/types";
import { setLang } from "../src/i18n";

setLang("en");

test("detectProfile: Qwen 3.x and Gemma 4 names in all common spellings, everything else is generic", () => {
	for (const m of ["qwen3.5:35b-a3b", "Qwen/Qwen3.5-35B-A3B", "qwen3:14b", "Qwen/Qwen3-8B", "qwen3.6:27b", "hf.co/unsloth/Qwen3.5-35B-A3B-GGUF:Q4_K_M", "qwen-3-coder"])
		assert.equal(detectProfile(m), "qwen35", m);
	for (const m of ["gemma4:12b", "gemma4:26b", "gemma4:e4b", "gemma4:31b", "google/gemma-4-31b-it", "hf.co/x/gemma-4-12b-it-GGUF", "Gemma 4 12B"])
		assert.equal(detectProfile(m), "gemma4", m);
	for (const m of ["qwen2.5:7b", "llama3.2", "mistral-small4", "granite3.3:8b", "", "phi4"])
		assert.equal(detectProfile(m), "generic", m);
});

test("profileFor: automatic detection or a manual override", () => {
	assert.equal(profileFor("auto", "qwen3.5:35b-a3b"), QWEN35);
	assert.equal(profileFor("auto", "gemma4:12b"), GEMMA4);
	assert.equal(profileFor("auto", "llama3.2"), GENERIC);
	assert.equal(profileFor("generic", "qwen3.5:35b-a3b"), GENERIC); // user switched the tuning off
	assert.equal(profileFor("gemma4", "my-finetune"), GEMMA4); // user forces a profile for a renamed model
});

test("model presets point at models whose profile is detected, and the default model is one of them", () => {
	assert.deepEqual(MODEL_PRESETS.map((p) => detectProfile(p.model)), ["qwen35", "gemma4", "gemma4", "gemma4", "gemma4", "qwen35", "qwen35", "granite4", "qwen35", "qwen35", "gemma4", "mistral3"]);
	assert.ok(MODEL_PRESETS.some((p) => p.model === DEFAULT_AI.models.ollama));
});

test("profiles: first attempt (nearly) deterministic and cacheable, retry = vendor sampling, no presence penalty for short rewrites", () => {
	assert.deepEqual([GENERIC.first.temperature, GENERIC.retry.temperature], [0, 0.7]); // unchanged for other models
	assert.deepEqual(QWEN35.retry, { temperature: 0.7, top_p: 0.8, top_k: 20, presence_penalty: 0 });
	assert.deepEqual(GEMMA4.retry, { temperature: 1.0, top_p: 0.95, top_k: 64 });
	for (const p of [QWEN35, GEMMA4]) {
		assert.ok(p.first.temperature < p.retry.temperature);
		assert.equal(p.numCtx, 4096);
		assert.equal(p.keepAlive, "30m");
	}
});

test("presence penalty: Qwen requests override the 1.5 of the Ollama library models, Gemma stays untouched", () => {
	assert.equal(QWEN35.first.presence_penalty, 0);
	assert.equal(QWEN35.retry.presence_penalty, 0);
	assert.equal("presence_penalty" in GEMMA4.first, false);
});

test("new families: Gemma 3 shares the Gemma sampling, Granite and Mistral Small follow their vendors", () => {
	assert.equal(detectProfile("gemma3:12b"), "gemma4");
	assert.equal(detectProfile("granite4:micro"), "granite4");
	assert.equal(detectProfile("mistral-small3.2:24b"), "mistral3");
	assert.equal(profileFor("auto", "granite4:micro").first.temperature, 0);
	assert.equal(profileFor("auto", "mistral-small3.2:24b").first.temperature, 0.15);
	for (const p of MODEL_PRESETS) assert.equal(profileFor("auto", p.model).numCtx, 4096, p.model);
	assert.ok(!MODEL_PRESETS.some((p) => p.model === "qwen3:4b")); // thinking-only tag
	assert.equal(loadAi({ profile: "granite4" }).profile, "granite4");
	assert.equal(loadAi({ profile: "mistral3" }).profile, "mistral3");
});

test("loadAi: profile preference is validated; default Ollama model is Gemma 4", () => {
	assert.equal(loadAi(undefined).profile, "auto");
	assert.equal(loadAi({ profile: "qwen35" }).profile, "qwen35");
	assert.equal(loadAi({ profile: "nope" }).profile, "auto");
	assert.equal(loadAi(undefined).models.ollama, "gemma4:12b");
	assert.equal(loadAi({ models: { ollama: "qwen3.5:35b-a3b" } }).models.ollama, "qwen3.5:35b-a3b"); // saved choice stays
});

test("cleanOutput: answers wrapped in markdown emphasis are unwrapped, real emphasis inside stays", () => {
	assert.equal(cleanOutput("**Leerlaufspannung = Quellenspannung**", "bullet"), "Leerlaufspannung = Quellenspannung");
	assert.equal(cleanOutput("`Strom fließt`", "bullet"), "Strom fließt");
	assert.equal(cleanOutput("Die **Spannung** steigt", "bullet"), "Die **Spannung** steigt");
});

// ---------- requests per profile (mock servers) ----------

const http: Http = async (req) => {
	const r = await fetch(req.url, { method: req.method ?? "GET", headers: req.headers, body: req.body });
	return { status: r.status, text: await r.text() };
};
async function mock(handler: (req: IncomingMessage, res: ServerResponse, body: any) => void) {
	const log: { url: string; body: any }[] = [];
	const server = createServer((req, res) => {
		let raw = "";
		req.on("data", (c) => (raw += c));
		req.on("end", () => {
			const body = raw ? JSON.parse(raw) : undefined;
			log.push({ url: req.url!, body });
			handler(req, res, body);
		});
	});
	await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
	return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, log, close: () => server.close() };
}
const reply = (res: ServerResponse, status: number, body: unknown) => (res.writeHead(status, { "Content-Type": "application/json" }), res.end(JSON.stringify(body)));
const task = { text: "dass die Leerlaufspannung der Quellenspannung entspricht", style: "bullet" as const };
const conn = (provider: "ollama" | "openai" | "huggingface", url: string, model: string, profile: any = "auto") => ({
	ai: loadAi({ provider, profile, urls: { [provider]: url }, models: { [provider]: model } }),
	apiKey: "key",
});

test("Ollama: Qwen 3.5 and Gemma 4 get their tuned options; other models are sent exactly as before", async () => {
	const s = await mock((_, res) => reply(res, 200, { message: { content: "ok" } }));
	try {
		const bodies = async (model: string, retry = 0) => {
			s.log.length = 0;
			await makeGenerate(conn("ollama", s.url, model), http)({ ...task, ...(retry ? { retry } : {}) });
			return s.log[0].body;
		};
		const q = await bodies("qwen3.5:35b-a3b");
		assert.equal(q.think, false);
		assert.equal(q.keep_alive, "30m");
		assert.equal(q.stream, false);
		assert.deepEqual(q.options, { temperature: 0.3, num_predict: 160, top_p: 0.8, top_k: 20, presence_penalty: 0, num_ctx: 4096 });
		assert.deepEqual((await bodies("qwen3.5:35b-a3b", 1)).options, { temperature: 0.7, num_predict: 160, top_p: 0.8, top_k: 20, presence_penalty: 0, num_ctx: 4096 });
		assert.equal((await bodies("qwen3.5:4b")).options.presence_penalty, 0); // low-RAM preset

		const g = await bodies("gemma4:12b");
		assert.equal(g.keep_alive, "30m");
		assert.deepEqual(g.options, { temperature: 0.3, num_predict: 160, top_p: 0.95, top_k: 64, num_ctx: 4096 });
		assert.equal((await bodies("gemma4:26b", 1)).options.temperature, 1.0);
		assert.equal(g.messages[0].role, "system"); // Gemma 4 has real system roles: same message layout as before

		const other = await bodies("llama3.2");
		assert.deepEqual(other.options, { temperature: 0, num_predict: 160 });
		assert.equal("keep_alive" in other, false);
		assert.deepEqual((await bodies("llama3.2", 1)).options, { temperature: 0.7, num_predict: 160 });

		s.log.length = 0; // manual override: tuning off although the name says Qwen
		await makeGenerate(conn("ollama", s.url, "qwen3.5:35b-a3b", "generic"), http)(task);
		assert.deepEqual(s.log[0].body.options, { temperature: 0, num_predict: 160 });
	} finally {
		s.close();
	}
});

test("OpenAI-compatible server: tuned fields first; a server that rejects them gets the plain request with room for thinking", async () => {
	const strict = await mock((_, res, body) =>
		"top_k" in body || "chat_template_kwargs" in body ? reply(res, 400, { error: "unknown field" }) : reply(res, 200, { choices: [{ message: { content: "ok" } }] })
	);
	const lenient = await mock((_, res) => reply(res, 200, { choices: [{ message: { content: "ok" } }] }));
	try {
		assert.equal(await makeGenerate(conn("openai", `${strict.url}/v1`, "Qwen/Qwen3.5-35B-A3B"), http)(task), "ok");
		const [first, plain] = strict.log.map((l) => l.body);
		assert.deepEqual([first.top_k, first.top_p, first.chat_template_kwargs, first.temperature, first.max_tokens], [20, 0.8, { enable_thinking: false }, 0.3, 160]);
		assert.equal(strict.log.length, 2);
		assert.deepEqual([plain.top_p, "top_k" in plain, "chat_template_kwargs" in plain, plain.max_tokens], [0.8, false, false, 1500]); // thinking may run: bigger budget

		await makeGenerate(conn("openai", `${lenient.url}/v1`, "google/gemma-4-31b-it"), http)(task);
		const g = lenient.log[lenient.log.length - 1].body;
		assert.deepEqual([g.top_k, g.top_p, g.temperature, "chat_template_kwargs" in g, g.max_tokens], [64, 0.95, 0.3, false, 160]); // Gemma: no thinking switch needed
		await makeGenerate(conn("openai", `${lenient.url}/v1`, "llama3.2"), http)(task);
		const o = lenient.log[lenient.log.length - 1].body;
		assert.deepEqual([o.temperature, "top_p" in o, "top_k" in o], [0, false, false]); // generic: exactly as before
	} finally {
		strict.close();
		lenient.close();
	}
});

test("a real server error is not swallowed by the plain retry", async () => {
	const down = await mock((_, res) => reply(res, 500, { error: "boom" }));
	try {
		await assert.rejects(makeGenerate(conn("openai", `${down.url}/v1`, "qwen3.5:35b-a3b"), http)(task), /AI server error 500: boom/);
		assert.equal(down.log.length, 1); // 500 is not retried
	} finally {
		down.close();
	}
});

test("a rejected optional field is remembered: only the first passage pays for it (Ollama think, OpenAI-compatible extras)", async () => {
	const ollama = await mock((_, res, body) => ("think" in body ? reply(res, 400, { error: '"gemma3:4b" does not support thinking' }) : reply(res, 200, { message: { content: "ok" } })));
	const strict = await mock((_, res, body) =>
		"top_k" in body || "chat_template_kwargs" in body ? reply(res, 400, { error: "unknown field" }) : reply(res, 200, { choices: [{ message: { content: "ok" } }] })
	);
	try {
		const a = makeGenerate(conn("ollama", ollama.url, "gemma3:4b"), http);
		for (let i = 0; i < 4; i++) assert.equal(await a(task), "ok");
		assert.deepEqual(ollama.log.map((l) => "think" in l.body), [true, false, false, false, false]); // 5 requests instead of 8

		const b = makeGenerate(conn("openai", `${strict.url}/v1`, "Qwen/Qwen3.5-35B-A3B"), http);
		for (let i = 0; i < 4; i++) assert.equal(await b(task), "ok");
		assert.deepEqual(strict.log.map((l) => "top_k" in l.body), [true, false, false, false, false]);
	} finally {
		ollama.close();
		strict.close();
	}
});

test("a request that fails for another reason does not make the generator forget its optional fields", async () => {
	let calls = 0;
	const flaky = await mock((_, res, body) => (++calls === 1 ? reply(res, 500, { error: "overloaded" }) : reply(res, 200, { message: { content: "ok" }, seen: "think" in body })));
	try {
		const gen = makeGenerate(conn("ollama", flaky.url, "gemma3:4b"), http);
		await assert.rejects(gen(task), /overloaded/);
		assert.equal(await gen(task), "ok");
		assert.deepEqual(flaky.log.map((l) => "think" in l.body), [true, true]);
	} finally {
		flaky.close();
	}
});

// ---------- makeChat: thinking, context size ----------

const ask = { system: "S", user: "U", maxTokens: 800 };

test("makeChat (Ollama): thinking on = think:true, the profile's thinking sampling, a larger context; off = think:false", async () => {
	const srv = await mock((_, res) => reply(res, 200, { message: { content: "ok" } }));
	try {
		const chat = makeChat(conn("ollama", srv.url, "gemma4:12b"), http);
		await chat({ ...ask, think: true, numCtx: 8192, maxTokens: 4300 });
		await chat({ ...ask, numCtx: 8192 });
		await chat(ask);
		const [on, off, plain] = srv.log.map((l) => l.body);
		assert.deepEqual([on.think, on.options.num_ctx, on.options.temperature, on.options.num_predict, on.options.top_k], [true, 8192, 1.0, 4300, 64]);
		assert.deepEqual([off.think, off.options.temperature, off.options.num_ctx], [false, 0.3, 8192]);
		assert.equal(plain.options.num_ctx, 4096); // the profile's default context when the caller does not ask for more
		assert.deepEqual(on.messages.map((m: any) => m.role), ["system", "user"]);
	} finally {
		srv.close();
	}
});

test("makeChat (Ollama): a model without thinking support is asked once, then never again", async () => {
	const srv = await mock((_, res, body) => ("think" in body ? reply(res, 400, { error: '"x" does not support thinking' }) : reply(res, 200, { message: { content: "ok" } })));
	try {
		const chat = makeChat(conn("ollama", srv.url, "gemma3:4b"), http);
		assert.equal(await chat({ ...ask, think: true }), "ok");
		assert.equal(await chat({ ...ask, think: true }), "ok");
		assert.deepEqual(srv.log.map((l) => "think" in l.body), [true, false, false]);
	} finally {
		srv.close();
	}
});

test("makeChat (OpenAI-compatible): Qwen gets enable_thinking, other models reasoning_effort; a server that rejects it gets the plain request", async () => {
	const qwen = await mock((_, res) => reply(res, 200, { choices: [{ message: { content: "ok" } }] }));
	const strict = await mock((_, res, body) => ("reasoning_effort" in body ? reply(res, 400, { error: "unknown field reasoning_effort" }) : reply(res, 200, { choices: [{ message: { content: "ok" } }] })));
	try {
		const q = makeChat(conn("openai", `${qwen.url}/v1`, "Qwen/Qwen3.5-35B-A3B"), http);
		await q({ ...ask, think: true });
		await q(ask);
		const [on, off] = qwen.log.map((l) => l.body);
		assert.deepEqual([on.chat_template_kwargs, on.temperature, on.top_p, on.top_k], [{ enable_thinking: true }, 0.6, 0.95, 20]);
		assert.deepEqual([off.chat_template_kwargs, off.temperature], [{ enable_thinking: false }, 0.3]);

		const g = makeChat(conn("openai", `${strict.url}/v1`, "some/reasoner"), http);
		assert.equal(await g({ ...ask, think: true }), "ok");
		assert.equal(await g({ ...ask, think: true }), "ok");
		assert.deepEqual(strict.log.map((l) => l.body.reasoning_effort), ["medium", undefined, undefined]); // rejected once, remembered
	} finally {
		qwen.close();
		strict.close();
	}
});

test("makeChat: T5 endpoints cannot chat", () => {
	assert.throws(() => makeChat(conn("ollama", "http://x", "m", "auto") && { ai: { ...DEFAULT_AI, provider: "t5local" }, apiKey: "" }, http), /T5/);
});
