// Starts and supervises the local T5 server (tools/t5_server.py) as a child process. Desktop only.
import type { ChildProcess } from "node:child_process";
import { t } from "../i18n";
import { Http } from "./providers";

export interface T5Spec {
	python: string; // executable, e.g. "python3"
	model: string; // Hugging Face id or local folder
	port: number;
	script: string; // path of t5_server.py
}

export type ServerState = "stopped" | "starting" | "running";

const defaultArgs = (s: T5Spec) => ["-u", s.script, "--model", s.model, "--port", String(s.port)];
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export const defaultPython = () => (process.platform === "win32" ? "python" : "python3");

export class LocalT5 {
	state: ServerState = "stopped";
	model = "";
	private child?: ChildProcess;
	private starting?: Promise<void>;
	private tail: string[] = []; // last output lines, used to explain a failed start

	/** `buildArgs`, `readyTimeoutMs`, `pollMs` and `healthTimeoutMs` can be overridden (tests). The first start may download gigabytes, hence the long ready timeout. */
	constructor(
		private http: Http,
		private opts: { buildArgs?: (s: T5Spec) => string[]; readyTimeoutMs?: number; pollMs?: number; healthTimeoutMs?: number } = {}
	) {}

	private async health(port: number): Promise<{ model: string } | null> {
		// Another service on the port may accept the connection and never answer: do not wait for it forever.
		const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), this.opts.healthTimeoutMs ?? 3000));
		try {
			const r = await Promise.race([this.http({ url: `http://127.0.0.1:${port}/health` }), timeout]);
			const j = r && r.status === 200 ? JSON.parse(r.text) : null;
			return j?.ok ? { model: String(j.model) } : null; // 503 = still loading
		} catch {
			return null;
		}
	}

	/** Makes sure a server with the wanted model answers on the port: reuses, restarts or starts it. */
	ensure(spec: T5Spec, onStatus?: (message: string) => void): Promise<void> {
		this.starting ??= this.doEnsure(spec, onStatus).finally(() => (this.starting = undefined));
		return this.starting;
	}

	/** For "auto-start off": only check that the right server is already running. */
	async requireRunning(spec: T5Spec): Promise<void> {
		if ((await this.health(spec.port))?.model !== spec.model) throw new Error(t("aiErrT5NotRunning"));
	}

	private async doEnsure(spec: T5Spec, onStatus?: (message: string) => void) {
		const h = await this.health(spec.port);
		if (h?.model === spec.model) {
			this.state = "running";
			this.model = spec.model;
			return;
		}
		if (h) {
			if (!this.child) throw new Error(t("t5ErrPort", spec.port)); // somebody else's server
			this.stop(); // our server with another model -> restart
			await sleep(500);
		}
		await this.start(spec, onStatus);
	}

	private async start(spec: T5Spec, onStatus?: (message: string) => void) {
		// eslint-disable-next-line @typescript-eslint/no-var-requires
		const { spawn } = require("child_process") as typeof import("child_process");
		this.tail = [];
		this.state = "starting";
		this.model = spec.model;
		const child = spawn(spec.python, (this.opts.buildArgs ?? defaultArgs)(spec), {
			windowsHide: true,
			stdio: ["ignore", "pipe", "pipe"],
			env: { ...process.env, PYTHONUNBUFFERED: "1", PYTHONIOENCODING: "utf-8" },
		});
		this.child = child;
		const collect = (b: Buffer) => {
			for (const line of b.toString().split(/\r?\n/)) if (line.trim()) this.tail.push(line.trim());
			this.tail = this.tail.slice(-40);
		};
		child.stdout?.on("data", collect);
		child.stderr?.on("data", collect);
		let spawnError: NodeJS.ErrnoException | undefined;
		let exited = false;
		child.on("error", (e) => (spawnError = e));
		child.on("exit", () => {
			exited = true;
			if (this.child === child) {
				this.child = undefined;
				this.state = "stopped";
			}
		});

		const started = Date.now();
		const timeout = this.opts.readyTimeoutMs ?? 20 * 60_000;
		for (;;) {
			if (spawnError) {
				this.stop();
				throw new Error(spawnError.code === "ENOENT" ? t("t5NoPython", spec.python) : spawnError.message);
			}
			if (exited) throw new Error(this.explain(spec));
			const h = await this.health(spec.port);
			if (h) {
				if (h.model !== spec.model) {
					this.stop();
					throw new Error(t("t5ErrPort", spec.port));
				}
				this.state = "running";
				return;
			}
			if (Date.now() - started > timeout) {
				this.stop();
				throw new Error(t("t5ErrTimeout"));
			}
			onStatus?.(t("t5Starting", Math.round((Date.now() - started) / 1000)));
			await sleep(this.opts.pollMs ?? 1000);
		}
	}

	/** Turns the server's last output into a readable message. */
	private explain(spec: T5Spec): string {
		const text = this.tail.join("\n");
		const last = this.tail[this.tail.length - 1] ?? "";
		const missing = text.match(/No module named '([^']+)'/);
		if (missing) return t("t5MissingModule", missing[1]);
		if (/address already in use|only one usage of each socket|Errno 98|Errno 48|WinError 10048|not available: port/i.test(text)) return t("t5ErrPort", spec.port);
		if (/MODEL ERROR/.test(text)) return t("t5ErrModel", spec.model, last.replace(/^.*MODEL ERROR:\s*/, ""));
		return t("t5ErrExit", last || "?");
	}

	stop() {
		const child = this.child;
		this.child = undefined;
		this.state = "stopped";
		child?.kill();
	}

	/** Checks that Python and the required packages are installed. */
	check(python: string): Promise<{ ok: boolean; text: string }> {
		// eslint-disable-next-line @typescript-eslint/no-var-requires
		const { execFile } = require("child_process") as typeof import("child_process");
		return new Promise((resolve) =>
			execFile(
				python,
				["-c", "import transformers, torch, sentencepiece; print(transformers.__version__, torch.__version__)"],
				{ timeout: 60_000, windowsHide: true },
				(err, stdout, stderr) => {
					if (!err) {
						const [tf, torch] = stdout.trim().split(/\s+/);
						return resolve({ ok: true, text: t("t5CheckOk", tf, torch) });
					}
					if ((err as NodeJS.ErrnoException).code === "ENOENT") return resolve({ ok: false, text: t("t5NoPython", python) });
					const missing = String(stderr).match(/No module named '([^']+)'/);
					resolve({ ok: false, text: missing ? t("t5MissingModule", missing[1]) : String(stderr).trim().split("\n").pop() || String(err.message) });
				}
			)
		);
	}
}
