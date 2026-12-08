import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { AddressInfo } from "node:net";
import { LocalT5, T5Spec } from "../src/ai/local-t5";
import { Http, makeGenerate } from "../src/ai/providers";
import { loadAi } from "../src/ai/types";
import { setLang } from "../src/i18n";

setLang("en");

const http: Http = async (req) => {
	const r = await fetch(req.url, { method: req.method ?? "GET", headers: req.headers, body: req.body });
	return { status: r.status, text: await r.text() };
};
const freePort = () =>
	new Promise<number>((resolve) => {
		const s = createServer().listen(0, "127.0.0.1", () => {
			const port = (s.address() as AddressInfo).port;
			s.close(() => resolve(port));
		});
	});

const FAKE = "test/fixtures/fake_t5_server.js";
/** Manager that runs the Node fake instead of Python. */
const manager = (opts = {}) =>
	new LocalT5(http, { buildArgs: (s: T5Spec) => [FAKE, "--model", s.model, "--port", String(s.port)], pollMs: 50, ...opts });
const spec = async (model = "google/flan-t5-base"): Promise<T5Spec> => ({ python: process.execPath, model, port: await freePort(), script: "unused" });
const withMode = async (mode: string, fn: () => Promise<void>) => {
	process.env.FAKE_MODE = mode;
	try {
		await fn();
	} finally {
		delete process.env.FAKE_MODE;
	}
};

test("ensure: starts the server, waits while it loads (503), reports progress, then reuses it", async () => {
	const m = manager();
	const s = await spec();
	const msgs: string[] = [];
	try {
		await m.ensure(s, (x) => msgs.push(x));
		assert.equal(m.state, "running");
		assert.equal(m.model, s.model);
		assert.ok(msgs.length > 0 && msgs.every((x) => /Local T5 server starting/.test(x)), msgs.join("|"));
		const started = Date.now();
		await m.ensure(s); // already running with this model -> immediate
		assert.ok(Date.now() - started < 200);
		await m.requireRunning(s); // does not throw
	} finally {
		m.stop();
	}
	assert.equal(m.state, "stopped");
});

test("ensure: a different model restarts our server", async () => {
	const m = manager({ readyTimeoutMs: 10_000 });
	const s = await spec("model/a");
	try {
		await m.ensure(s);
		await m.ensure({ ...s, model: "model/b" });
		assert.equal(m.model, "model/b");
		assert.equal(m.state, "running");
		await assert.rejects(m.requireRunning(s), /not running/); // asking for model/a again: the running one is model/b
	} finally {
		m.stop();
	}
});

test("stop() really stops the server", async () => {
	const m = manager();
	const s = await spec();
	await m.ensure(s);
	m.stop();
	await new Promise((r) => setTimeout(r, 300));
	await assert.rejects(m.requireRunning(s), /not running/);
});

test("start failures are explained: missing package, port, model error", async () => {
	for (const [mode, expected] of [
		["missing", /Python package “torch” is missing.*pip install transformers torch sentencepiece/],
		["port", /Port \d+ is in use/],
		["modelerror", /Model “google\/flan-t5-base” could not be loaded: .*not a local folder/],
	] as const)
		await withMode(mode, async () => {
			const m = manager();
			await assert.rejects(m.ensure(await spec()), expected, mode);
			assert.equal(m.state, "stopped");
		});
});

test("a server that never gets ready times out and is stopped", async () => {
	await withMode("hang", async () => {
		const m = manager({ readyTimeoutMs: 600 });
		await assert.rejects(m.ensure(await spec()), /did not become ready in time/);
		assert.equal(m.state, "stopped");
	});
});

test("a foreign server on the port is never killed or replaced", async () => {
	const s = await spec();
	const foreign = createServer((_, res) => (res.writeHead(200), res.end(JSON.stringify({ ok: true, model: "somebody/else" }))));
	await new Promise<void>((r) => foreign.listen(s.port, "127.0.0.1", r));
	try {
		await assert.rejects(manager().ensure(s), /Port \d+ is in use/);
	} finally {
		foreign.close();
	}
	await withMode("wrongmodel", async () => {
		const m = manager({ readyTimeoutMs: 5000 });
		await assert.rejects(m.ensure(await spec()), /Port \d+ is in use/); // started, but another model answered
		assert.equal(m.state, "stopped");
	});
});

test("a missing executable gives a readable message", async () => {
	const m = manager();
	const s = { ...(await spec()), python: "definitely-not-a-python-xyz" };
	await assert.rejects(m.ensure(s), /Python “definitely-not-a-python-xyz” not found/);
	assert.match((await m.check("definitely-not-a-python-xyz")).text, /not found/);
});

test("check(): reports ready or names the missing package", async () => {
	const r = await manager().check("python3");
	assert.match(r.text, r.ok ? /Python ready \(transformers .+, torch .+\)/ : /(is missing|not found|Error)/);
});

test("t5local provider: posts {inputs} to the local server root, readable error when it is down", async () => {
	const s = await spec();
	const m = manager();
	try {
		await m.ensure(s);
		const ai = loadAi({ provider: "t5local", urls: { t5local: `http://127.0.0.1:${s.port}` }, models: { t5local: s.model } });
		const out = await makeGenerate({ ai, apiKey: "" }, http)({ text: "dass die Leerlaufspannung der Quellenspannung entspricht", style: "bullet" });
		assert.match(out, /^T5: Rewrite as a short, grammatical note in compact style: dass die Leerlaufspannung/);
	} finally {
		m.stop();
	}
	const down = loadAi({ provider: "t5local", urls: { t5local: "http://127.0.0.1:9" }, models: { t5local: "x" } });
	await assert.rejects(makeGenerate({ ai: down, apiKey: "" }, http)({ text: "a b c", style: "bullet" }), /Local T5 server not reachable \(http:\/\/127\.0\.0\.1:9\)/);
});
