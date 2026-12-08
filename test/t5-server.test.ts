// Tests tools/t5_server.py (HTTP protocol, loading state, error codes, parameter limits, UTF-8) against stub torch/transformers.
// The real model inference is NOT exercised here (torch is too large for the test environment).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { AddressInfo } from "node:net";
import { resolve } from "node:path";
import { LocalT5, T5Spec } from "../src/ai/local-t5";
import { Http } from "../src/ai/providers";
import { setLang } from "../src/i18n";

setLang("en");

const http: Http = async (req) => {
	const r = await fetch(req.url, { method: req.method ?? "GET", headers: req.headers, body: req.body });
	return { status: r.status, text: await r.text() };
};
const freePort = () =>
	new Promise<number>((res) => {
		const s = createServer().listen(0, "127.0.0.1", () => {
			const port = (s.address() as AddressInfo).port;
			s.close(() => res(port));
		});
	});

const python = process.env.PYTHON || "python3";
const spec = async (model = "stub/t5"): Promise<T5Spec> => ({ python, model, port: await freePort(), script: resolve("tools/t5_server.py") });
const post = (port: number, body: string) => http({ url: `http://127.0.0.1:${port}/`, method: "POST", headers: { "Content-Type": "application/json" }, body });
const get = (port: number, path: string) => http({ url: `http://127.0.0.1:${port}${path}` });

async function withEnv(env: Record<string, string>, fn: () => Promise<void>) {
	const saved = { ...process.env };
	Object.assign(process.env, { PYTHONPATH: resolve("test/fixtures/pystubs"), ...env });
	try {
		await fn();
	} finally {
		for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
		Object.assign(process.env, saved);
	}
}

test("server answers /health with 503 while the model loads, then serves requests", async () => {
	await withEnv({ STUB_LOAD_DELAY: "2" }, async () => {
		const s = await spec();
		const m = new LocalT5(http, { pollMs: 100 });
		const ready = m.ensure(s);
		try {
			let loadingSeen = false; // while loading: /health = 503 (not a hang), POST = 503
			for (let i = 0; i < 60 && !loadingSeen; i++) {
				await new Promise((r) => setTimeout(r, 50));
				const h = await get(s.port, "/health").catch(() => null);
				if (h?.status === 503) {
					loadingSeen = true;
					assert.deepEqual(JSON.parse(h.text), { ok: false, loading: true, model: "stub/t5" });
					assert.equal((await post(s.port, '{"inputs":"x"}')).status, 503);
				}
			}
			assert.ok(loadingSeen, "never saw the loading state");
			await ready;
			assert.equal(m.state, "running");
			assert.deepEqual(JSON.parse((await get(s.port, "/health")).text), { ok: true, model: "stub/t5", device: "cpu" });
		} finally {
			m.stop();
		}
	});
});

test("server: single and batch inputs, defaults, clamped parameters, UTF-8, validation errors", async () => {
	await withEnv({}, async () => {
		const s = await spec();
		const m = new LocalT5(http, { pollMs: 100 });
		await m.ensure(s);
		try {
			const one = await post(s.port, JSON.stringify({ inputs: "Größe ändert sich – ß ö ü" }));
			assert.equal(one.status, 200);
			assert.deepEqual(JSON.parse(one.text), [{ generated_text: "[128/4] Größe ändert sich – ß ö ü" }]); // defaults + UTF-8 round trip

			const batch = await post(s.port, JSON.stringify({ inputs: ["a", "b"], parameters: { max_new_tokens: 9999, num_beams: 0 } }));
			assert.deepEqual(JSON.parse(batch.text), [{ generated_text: "[512/1] a" }, { generated_text: "[512/1] b" }]); // clamped to 512 / 1

			const small = await post(s.port, JSON.stringify({ inputs: "x", parameters: { max_new_tokens: 60, num_beams: 20 } }));
			assert.deepEqual(JSON.parse(small.text), [{ generated_text: "[60/8] x" }]); // beams capped at 8

			const sampled = await post(s.port, JSON.stringify({ inputs: "x", parameters: { do_sample: true, temperature: 0.5 } }));
			assert.deepEqual(JSON.parse(sampled.text), [{ generated_text: "[128/1s0.5] x" }]); // "write it again": sampling instead of beams
			const hot = await post(s.port, JSON.stringify({ inputs: "x", parameters: { do_sample: true, temperature: 9 } }));
			assert.deepEqual(JSON.parse(hot.text), [{ generated_text: "[128/1s1.5] x" }]); // temperature capped at 1.5

			for (const bad of ['{"inputs": "a", "parameters": {"do_sample": true, "temperature": "hot"}}', "not json", "{}", '{"inputs": 5}', '{"inputs": []}', '{"inputs": ["a", 3]}', '{"inputs": "a", "parameters": 3}', '{"inputs": "a", "parameters": {"max_new_tokens": "many"}}']) {
				const r = await post(s.port, bad);
				assert.equal(r.status, 400, bad);
				assert.ok(JSON.parse(r.text).error, bad);
			}
			assert.equal((await get(s.port, "/nope")).status, 404);
		} finally {
			m.stop();
		}
	});
});

test("server exit codes are explained: model cannot be loaded, port taken", async () => {
	await withEnv({ STUB_FAIL_LOAD: "1" }, async () => {
		const m = new LocalT5(http, { pollMs: 100 });
		await assert.rejects(m.ensure(await spec("nope/model")), /Model “nope\/model” could not be loaded: .*not a local folder/);
		assert.equal(m.state, "stopped");
	});
	await withEnv({}, async () => {
		const s = await spec();
		const busy = createServer().listen(s.port, "127.0.0.1"); // owns the port, accepts connections, never answers
		await new Promise((r) => busy.once("listening", r));
		try {
			await assert.rejects(new LocalT5(http, { pollMs: 100, healthTimeoutMs: 400 }).ensure(s), /Port \d+ is in use/);
		} finally {
			busy.closeAllConnections();
			busy.close();
		}
	});
});

test("server only listens on 127.0.0.1", () => {
	const src = readFileSync("tools/t5_server.py", "utf8");
	assert.match(src, /ThreadingHTTPServer\(\("127\.0\.0\.1", args\.port\)/);
	assert.doesNotMatch(src, /0\.0\.0\.0/);
});
