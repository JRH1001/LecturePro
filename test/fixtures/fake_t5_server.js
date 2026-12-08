// Stand-in for tools/t5_server.py in the process-manager tests. Behaviour via env FAKE_MODE.
const http = require("node:http");
const arg = (n) => process.argv[process.argv.indexOf(n) + 1];
const model = arg("--model");
const port = Number(arg("--port"));
const mode = process.env.FAKE_MODE || "ok";
const delay = Number(process.env.FAKE_DELAY || 300);

if (mode === "missing") (console.error("Traceback ...\nModuleNotFoundError: No module named 'torch'"), process.exit(1));
if (mode === "port") (console.error(`Address already in use or not available: port ${port}`), process.exit(2));
if (mode === "modelerror") (console.error("MODEL ERROR: OSError(\"nope is not a local folder and is not a valid model identifier\")"), process.exit(3));

let ready = false;
if (mode !== "hang") setTimeout(() => (ready = true), delay); // "hang" never gets ready
const reply = (res, status, body) => (res.writeHead(status, { "Content-Type": "application/json" }), res.end(JSON.stringify(body)));
http
	.createServer((req, res) => {
		if (req.url === "/health") return ready ? reply(res, 200, { ok: true, model: mode === "wrongmodel" ? "other/model" : model, device: "cpu" }) : reply(res, 503, { ok: false, loading: true, model });
		let raw = "";
		req.on("data", (c) => (raw += c));
		req.on("end", () => {
			const inputs = JSON.parse(raw || "{}").inputs;
			reply(res, 200, [].concat(inputs).map((x) => ({ generated_text: "T5: " + x })));
		});
	})
	.listen(port, "127.0.0.1", () => console.error(`LISTENING ${model}`));
