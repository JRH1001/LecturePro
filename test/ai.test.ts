import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, IncomingMessage, ServerResponse } from "node:http";
import { AddressInfo } from "node:net";
import { accept, chatPrompt, cleanOutput, isTooShort, protectedTokens, t5Prompt } from "../src/ai/prompts";
import { Http, listModels, makeGenerate } from "../src/ai/providers";
import { RewriteOptions, rewriteNodes } from "../src/ai/rewrite";
import { DEFAULT_AI, loadAi } from "../src/ai/types";
import { DEFAULT_ROLES, Node, buildNodes, renderNote, toAnn } from "../src/core";
import { setLang } from "../src/i18n";

setLang("en");

// ---------- prompts and guards ----------

test("chatPrompt: style, rules and examples; topic only when given", () => {
	const p = chatPrompt({ text: "foo bar baz", topic: "Ideal sources", style: "bullet" });
	assert.match(p.system, /elliptical \/ block style/);
	assert.match(p.system, /same language as the passage/);
	assert.match(p.system, /Examples:/);
	assert.equal(p.user, "Topic: Ideal sources\nPassage: foo bar baz\nNote:");
	assert.equal(chatPrompt({ text: "x y z", style: "nominal" }).user, "Passage: x y z\nNote:");
	assert.match(chatPrompt({ text: "x", style: "sentence" }).system, /exactly one complete/);
	assert.match(t5Prompt({ text: "abc def", topic: "T", style: "sentence" }), /^Topic: T\. Rewrite as one complete, grammatical sentence: abc def$/);
});

test("retry: earlier versions go into the user message; t5 prompt stays plain", () => {
	const p = chatPrompt({ text: "foo bar baz", topic: "T", style: "bullet", retry: 1, avoid: ["version one", "version two"] });
	assert.equal(p.user, "Topic: T\nEarlier versions (write a clearly different wording, do not repeat them):\n- version one\n- version two\nPassage: foo bar baz\nNote:");
	assert.equal(chatPrompt({ text: "x y z", style: "bullet", avoid: [] }).user, "Passage: x y z\nNote:");
});

test("cleanOutput: reasoning blocks, labels, bullets, quotes, nominal punctuation", () => {
	assert.equal(cleanOutput("<think>hmm\nwait</think>\nNote: - „Kein Stromfluss“", "bullet"), "Kein Stromfluss");
	assert.equal(cleanOutput("<think>never closed", "bullet"), "");
	assert.equal(cleanOutput("\n\n  First line\nsecond line", "bullet"), "First line");
	assert.equal(cleanOutput("Ideale Spannungsquelle:", "nominal"), "Ideale Spannungsquelle");
	assert.equal(cleanOutput("Ein Satz.", "sentence"), "Ein Satz.");
});

test("protectedTokens: numbers, formulas, abbreviations", () => {
	assert.deepEqual(protectedTokens("Der DMS misst U1 = 5,2 V bei 25°C (R_L) und die Kraft."), ["DMS", "U1", "=", "5,2", "25°C", "R_L"]);
});

test("accept: protects numbers/formulas/abbreviations, rejects refusals, echoes and rambling", () => {
	const orig = "der DMS ändert bei 5 N seinen Widerstand R = ρ·l/A";
	assert.equal(accept(orig, "DMS: Widerstand R = ρ·l/A ändert sich bei 5 N", "bullet"), true);
	assert.equal(accept(orig, "Dehnungsmessstreifen: Widerstand ändert sich bei 5 N", "bullet"), false); // DMS and formula lost
	assert.equal(accept(orig, "DMS: Widerstand R = ρ·l/A ändert sich bei 6 N", "bullet"), false); // invented number / 5 N lost
	assert.equal(accept("some words here", "I'm sorry, I cannot do that", "bullet"), false);
	assert.equal(accept("some words here", "Passage: some words here", "bullet"), false);
	assert.equal(accept("kurz genug text", "x".repeat(200), "bullet"), false);
	assert.equal(accept("ideale Spannungsquelle im Detail", "a b c d e f g h i j k l m", "nominal"), false);
	assert.equal(accept("a b c", "", "bullet"), false);
});

test("isTooShort: counts words with letters only", () => {
	assert.equal(isTooShort("Verschaltungen", 3), true);
	assert.equal(isTooShort("zwei Wörter", 3), true);
	assert.equal(isTooShort("drei kurze Wörter", 3), false);
	assert.equal(isTooShort("= + 5", 1), true);
});

// ---------- rewriting ----------

const opts = (o: Partial<RewriteOptions> = {}): RewriteOptions => ({
	style: "bullet",
	targets: { ...DEFAULT_AI.targets },
	minWords: 3,
	concurrency: 2,
	...o,
});

const sample = (): Node[] => [
	{ t: "heading", level: 1, text: "Ideale Quellen im Überblick" },
	{ t: "bullet", depth: 0, text: "dass die Leerlaufspannung der Quellenspannung entspricht", tag: "fact" },
	{ t: "bullet", depth: 0, text: "bei der Reihenschaltung addieren sich die Spannungen", tag: "example" },
	{ t: "bullet", depth: 1, text: "Prof sagt das kommt in der Klausur", tag: "comment" },
	{ t: "bullet", depth: 0, text: "eigene Notiz zum Thema Quellen", tag: "note" },
	{ t: "bullet", depth: 0, text: "zu kurz", tag: "fact" },
	{ t: "image", key: "K", pageIndex: 0, rect: null },
];

test("rewriteNodes: default targets = facts + examples; topic = nearest heading; short passages skipped", async () => {
	const seen: { text: string; topic?: string; style: string }[] = [];
	const { nodes, stats } = await rewriteNodes(sample(), async (task) => (seen.push(task), `NEU ${task.text}`), opts());
	assert.deepEqual(seen.map((s) => s.text), ["dass die Leerlaufspannung der Quellenspannung entspricht", "bei der Reihenschaltung addieren sich die Spannungen"]);
	assert.ok(seen.every((s) => s.topic === "Ideale Quellen im Überblick" && s.style === "bullet"));
	assert.equal(stats.rewritten, 2);
	assert.equal((nodes[1] as any).text, "NEU dass die Leerlaufspannung der Quellenspannung entspricht");
	assert.equal((nodes[1] as any).orig, "dass die Leerlaufspannung der Quellenspannung entspricht");
	assert.equal((nodes[3] as any).text, "Prof sagt das kommt in der Klausur"); // comment untouched
	assert.equal((nodes[5] as any).text, "zu kurz");
	assert.equal(nodes[6].t, "image");
});

test("rewriteNodes: opt-in targets (headings nominal, comments, notes); input is not mutated", async () => {
	const input = sample();
	const styles: string[] = [];
	const targets = { fact: false, example: false, heading: true, comment: true, note: true };
	const { nodes, stats } = await rewriteNodes(input, async (task) => (styles.push(task.style), task.text + " ok"), opts({ targets }));
	assert.deepEqual(styles.sort(), ["bullet", "bullet", "nominal"]); // heading + comment + note
	assert.equal((nodes[0] as any).text, "Ideale Quellen im Überblick ok");
	assert.equal((input[0] as any).text, "Ideale Quellen im Überblick"); // original array untouched
	assert.equal(stats.rewritten, 3);
});

test("rewriteNodes: guard rejection keeps the original; identical output counts as kept", async () => {
	const nodes: Node[] = [
		{ t: "bullet", depth: 0, text: "die Spannung beträgt 12 V bei Leerlauf", tag: "fact" },
		{ t: "bullet", depth: 0, text: "die Kraft ist proportional zur Dehnung", tag: "fact" },
	];
	const out = await rewriteNodes(nodes, async (task) => (task.text.includes("12") ? "Spannung beträgt 13 V" : task.text), opts());
	assert.equal((out.nodes[0] as any).text, "die Spannung beträgt 12 V bei Leerlauf"); // 13 V is an invented number -> original kept
	assert.equal((out.nodes[0] as any).orig, undefined);
	assert.deepEqual([out.stats.rewritten, out.stats.kept, out.stats.failed], [0, 2, 0]);
});

test("rewriteNodes: failures are counted; a dead provider aborts early", async () => {
	const many: Node[] = Array.from({ length: 10 }, (_, i) => ({ t: "bullet", depth: 0, text: `fact number ${i} here`, tag: "fact" }));
	let calls = 0;
	await assert.rejects(rewriteNodes(many, async () => (calls++, Promise.reject(new Error("down"))), opts({ concurrency: 1 })), /down/);
	assert.ok(calls <= 3, `stopped after ${calls} calls`);
	// a single failure in between does not abort
	let n = 0;
	const r = await rewriteNodes(many, async (task) => (++n === 2 ? Promise.reject(new Error("blip")) : `${task.text} x`), opts({ concurrency: 1 }));
	assert.equal(r.stats.failed, 1);
	assert.equal(r.stats.rewritten, 9);
});

test("rewriteNodes: cache and concurrency limit", async () => {
	const nodes: Node[] = [1, 2, 3, 4, 5, 6].map((i) => ({ t: "bullet", depth: 0, text: `fact number ${i} here`, tag: "fact" }) as Node);
	const cache = new Map<string, string>();
	let running = 0;
	let peak = 0;
	const gen = async (task: { text: string }) => {
		peak = Math.max(peak, ++running);
		await new Promise((r) => setTimeout(r, 15));
		running--;
		return task.text + " +";
	};
	await rewriteNodes(nodes, gen, opts({ concurrency: 3 }), cache);
	assert.equal(peak, 3);
	let calls = 0;
	const again = await rewriteNodes(nodes, async (task) => (calls++, task.text), opts(), cache);
	assert.equal(calls, 0);
	assert.equal(again.stats.cached, 6);
	assert.equal(again.stats.rewritten, 6);
});

test("rewritten notes render, optionally with the original as a hidden %%comment%%", async () => {
	const a = toAnn({ key: "1", annotationType: "underline", annotationText: "dass die Leerlaufspannung der Quellenspannung entspricht", annotationColor: "#ffd400", annotationSortIndex: "1", annotationPosition: "{}" });
	const built = buildNodes([a], DEFAULT_ROLES);
	const { nodes } = await rewriteNodes(built.nodes, async () => "Leerlaufspannung = Quellenspannung", opts());
	const meta = { tags: [], attachmentKey: "K", sourceLabel: "x", footer: false };
	assert.equal(renderNote({ ...built, nodes }, meta, new Map()), "- Leerlaufspannung = Quellenspannung\n");
	assert.equal(
		renderNote({ ...built, nodes }, { ...meta, keepOriginal: true }, new Map()),
		"- Leerlaufspannung = Quellenspannung %%dass die Leerlaufspannung der Quellenspannung entspricht%%\n"
	);
});

test("AI: bold and definition bullets count as facts, open questions are never rewritten; decoration is added after rewriting", async () => {
	const nodes: Node[] = [
		{ t: "bullet", depth: 0, text: "dass die Leerlaufspannung der Quellenspannung entspricht", tag: "bold" },
		{ t: "bullet", depth: 0, text: "der Innenwiderstand begrenzt den Kurzschlussstrom", tag: "definition" },
		{ t: "bullet", depth: 0, text: "warum ist der Innenwiderstand so klein", tag: "question" },
	];
	const asked: string[] = [];
	const { nodes: out, stats } = await rewriteNodes(nodes, async (task) => (asked.push(task.text), task.text.replace(/^dass /, "")), opts());
	assert.equal(asked.length, 2); // the question was not sent to the model
	assert.equal(stats.rewritten, 1); // the definition text came back unchanged -> kept
	const md = renderNote({ nodes: out } as any, { tags: [], attachmentKey: "K", sourceLabel: "x", footer: false }, new Map());
	assert.equal(md, "- **die Leerlaufspannung der Quellenspannung entspricht**\n- **Def.:** der Innenwiderstand begrenzt den Kurzschlussstrom\n- [ ] **Question:** warum ist der Innenwiderstand so klein\n");
});

test("loadAi: defaults, clamping and wrong types", () => {
	assert.deepEqual(loadAi(undefined), DEFAULT_AI);
	const a = loadAi({ provider: "nope", style: "sentence", minWords: 99, concurrency: 0, keepOriginal: "x", targets: { heading: true, fact: "x" }, models: { ollama: "m" }, urls: { t5: 5 } });
	assert.equal(a.provider, "ollama");
	assert.equal(a.style, "sentence");
	assert.equal(a.minWords, 20);
	assert.equal(a.concurrency, 1);
	assert.equal(a.keepOriginal, false);
	assert.equal(a.targets.heading, true);
	assert.equal(a.targets.fact, true); // wrong type -> default
	assert.equal(a.models.ollama, "m");
	assert.equal(a.urls.t5, DEFAULT_AI.urls.t5);
});

// ---------- providers against mock servers ----------

const http: Http = async (req) => {
	const r = await fetch(req.url, { method: req.method ?? "GET", headers: req.headers, body: req.body });
	return { status: r.status, text: await r.text() };
};

async function mock(handler: (req: IncomingMessage, res: ServerResponse, body: any) => void) {
	const log: { url: string; headers: IncomingMessage["headers"]; body: any }[] = [];
	const server = createServer((req, res) => {
		let raw = "";
		req.on("data", (c) => (raw += c));
		req.on("end", () => {
			const body = raw ? JSON.parse(raw) : undefined;
			log.push({ url: req.url!, headers: req.headers, body });
			handler(req, res, body);
		});
	});
	await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
	return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, log, close: () => server.close() };
}
const reply = (res: ServerResponse, status: number, body: unknown) => (res.writeHead(status, { "Content-Type": "application/json" }), res.end(JSON.stringify(body)));
const conn = (provider: "ollama" | "huggingface" | "openai" | "t5", url: string, model: string, apiKey = "") => ({
	ai: loadAi({ provider, urls: { [provider]: url }, models: { [provider]: model } }),
	apiKey,
});
const task = { text: "dass die Leerlaufspannung der Quellenspannung entspricht", style: "bullet" as const };

test("Ollama: /api/chat request shape, answer, model list; retries without 'think' when rejected", async () => {
	let rejectThink = true;
	const s = await mock((req, res, body) => {
		if (req.url === "/api/tags") return reply(res, 200, { models: [{ name: "qwen3:8b" }, { name: "gemma3:4b" }] });
		if (body.model === "missing") return reply(res, 404, { error: "model 'missing' not found" });
		if (rejectThink && "think" in body) return reply(res, 400, { error: '"gemma3:4b" does not support thinking' });
		reply(res, 200, { message: { role: "assistant", content: "<think>x</think>Kein Stromfluss: Leerlaufspannung = Quellenspannung" } });
	});
	try {
		const out = await makeGenerate(conn("ollama", s.url, "llama3.2:3b"), http)(task);
		assert.equal(cleanOutput(out, "bullet"), "Kein Stromfluss: Leerlaufspannung = Quellenspannung");
		const chats = s.log.filter((l) => l.url === "/api/chat");
		assert.equal(chats.length, 2); // first with think:false (rejected), then without
		assert.equal(chats[0].body.think, false);
		assert.equal("think" in chats[1].body, false);
		assert.equal(chats[1].body.stream, false);
		assert.equal(chats[1].body.options.temperature, 0);
		assert.equal(chats[1].body.messages[0].role, "system");
		assert.match(chats[1].body.messages[1].content, /^Passage: dass die Leerlaufspannung/);
		assert.deepEqual(await listModels(conn("ollama", s.url, "x"), http), ["gemma3:4b", "qwen3:8b"]);
		await assert.rejects(makeGenerate(conn("ollama", s.url, "missing"), http)(task), /ollama pull missing/);
	} finally {
		s.close();
	}
});

test("Hugging Face router / OpenAI-compatible: Bearer token, chat/completions, model list, auth errors", async () => {
	const s = await mock((req, res, body) => {
		if (req.headers.authorization !== "Bearer hf_secret") return reply(res, 401, { error: "bad token" });
		if (req.url === "/v1/models") return reply(res, 200, { data: [{ id: "b/model" }, { id: "a/model" }] });
		reply(res, 200, { choices: [{ message: { content: "Leerlaufspannung = Quellenspannung" } }], echo: body.model });
	});
	try {
		const c = conn("openai", `${s.url}/v1`, "a/model", "hf_secret");
		assert.equal(await makeGenerate(c, http)(task), "Leerlaufspannung = Quellenspannung");
		const sent = s.log.find((l) => l.url === "/v1/chat/completions")!;
		assert.equal(sent.body.model, "a/model");
		assert.equal(sent.body.temperature, 0);
		assert.equal(sent.body.stream, false);
		assert.deepEqual(await listModels(c, http), ["a/model", "b/model"]);
		await assert.rejects(makeGenerate(conn("openai", `${s.url}/v1`, "m", "wrong"), http)(task), /access denied/);
	} finally {
		s.close();
	}
});

test("Hugging Face provider needs a token and a model; connection errors are readable", async () => {
	assert.throws(() => makeGenerate(conn("huggingface", "", "Qwen/Qwen2.5-7B-Instruct", ""), http), /token missing/);
	assert.throws(() => makeGenerate(conn("ollama", "http://127.0.0.1:9", "", ""), http), /no model set/);
	await assert.rejects(makeGenerate(conn("ollama", "http://127.0.0.1:9", "gemma3:4b"), http)(task), /Ollama not reachable at http:\/\/127\.0\.0\.1:9/);
	await assert.rejects(makeGenerate(conn("openai", "http://127.0.0.1:9/v1", "m"), http)(task), /AI server not reachable/);
});

test("first attempt is deterministic, \"write it again\" varies (all providers)", async () => {
	const s = await mock((req, res) => reply(res, 200, req.url === "/api/chat" ? { message: { content: "x" } } : req.url!.startsWith("/models") ? [{ generated_text: "x" }] : { choices: [{ message: { content: "x" } }] }));
	try {
		const retry = { ...task, retry: 1, avoid: ["alt"] };
		const ollama = conn("ollama", s.url, "m");
		await makeGenerate(ollama, http)(task);
		await makeGenerate(ollama, http)(retry);
		const [first, again] = s.log.filter((l) => l.url === "/api/chat");
		assert.equal(first.body.options.temperature, 0);
		assert.equal(again.body.options.temperature, 0.7);
		assert.match(again.body.messages[1].content, /Earlier versions/);

		const openai = conn("openai", `${s.url}/v1`, "m");
		await makeGenerate(openai, http)(task);
		await makeGenerate(openai, http)(retry);
		const calls = s.log.filter((l) => l.url === "/v1/chat/completions");
		assert.deepEqual(calls.map((c) => c.body.temperature), [0, 0.7]);

		const t5 = conn("t5", `${s.url}/models/{model}`, "m");
		await makeGenerate(t5, http)(task);
		await makeGenerate(t5, http)(retry);
		const t5calls = s.log.filter((l) => l.url.startsWith("/models"));
		assert.equal("do_sample" in t5calls[0].body.parameters, false);
		assert.deepEqual([t5calls[1].body.parameters.do_sample, t5calls[1].body.parameters.temperature], [true, 0.7]);
	} finally {
		s.close();
	}
});

test("T5 / text2text endpoint: {model} template, inputs payload, response shapes", async () => {
	const s = await mock((req, res, body) => {
		if (req.url === "/models/google/flan-t5-large") return reply(res, 200, [{ generated_text: "Leerlaufspannung = Quellenspannung" }]);
		if (req.url === "/models/obj") return reply(res, 200, { generated_text: "from object" });
		reply(res, 500, { error: "boom" });
		void body;
	});
	try {
		const url = `${s.url}/models/{model}`;
		assert.equal(await makeGenerate(conn("t5", url, "google/flan-t5-large", "tok"), http)(task), "Leerlaufspannung = Quellenspannung");
		const sent = s.log[0];
		assert.match(sent.body.inputs, /^Rewrite as a short, grammatical note in compact style: dass die/);
		assert.equal(sent.body.parameters.max_new_tokens, 160);
		assert.equal(sent.headers.authorization, "Bearer tok");
		assert.equal(await makeGenerate(conn("t5", url, "obj"), http)(task), "from object");
		await assert.rejects(makeGenerate(conn("t5", url, "other"), http)(task), /AI server error 500: boom/);
		assert.deepEqual(await listModels(conn("t5", url, "x"), http), []);
	} finally {
		s.close();
	}
});
