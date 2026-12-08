import { requestUrl } from "obsidian";
import { Conn } from "./core";
import { t } from "./i18n";
import { extractPdf } from "./zip";

export interface Candidate {
	key: string; // attachment key
	title: string;
	parentTitle?: string;
	tags: string[];
	last: string;
}
export interface Check {
	ok: boolean;
	text: string;
}

const LOCAL = "http://127.0.0.1:23119/api/users/0";
const API = "https://api.zotero.org";

const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
// Load Node modules only when needed (they do not exist on mobile).
const nodeFs = () => require("fs") as typeof import("fs");
const nodeUrl = () => require("url") as typeof import("url");
const toBuf = (u: Uint8Array) => u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;

export class ZoteroClient {
	constructor(private s: () => Conn) {}

	private base() {
		const s = this.s();
		if (s.mode === "local") return LOCAL;
		if (!s.apiKey) throw new Error(t("errNoKey"));
		if (!s.userId) throw new Error(t("errNoUserId"));
		return `${API}/users/${s.userId.trim()}`;
	}

	private headers(): Record<string, string> {
		const s = this.s();
		const h: Record<string, string> = { "Zotero-API-Version": "3", "Zotero-Allowed-Request": "1" };
		if (s.mode === "web") h["Zotero-API-Key"] = s.apiKey.trim();
		return h;
	}

	private async raw(path: string, params: Record<string, string | number> = {}) {
		const q = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString();
		const url = this.base() + path + (q ? "?" + q : "");
		let res;
		try {
			res = await requestUrl({ url, headers: this.headers(), throw: false });
		} catch {
			throw new Error(
				this.s().mode === "local"
					? t("errLocalDown")
					: t("errWebDown")
			);
		}
		if (res.status === 403)
			throw new Error(
				this.s().mode === "local"
					? t("errLocalForbidden")
					: t("errKeyForbidden")
			);
		if (res.status === 429) throw new Error(t("errRateLimit"));
		if (res.status >= 400) throw new Error(t("errApi", res.status));
		return res;
	}

	private async get(path: string, params: Record<string, string | number> = {}): Promise<any[]> {
		return (await this.raw(path, params)).json;
	}

	private async getAll(path: string, params: Record<string, string | number> = {}): Promise<any[]> {
		const out: any[] = [];
		for (let start = 0; start < 5000; start += 100) {
			const page = await this.get(path, { ...params, limit: 100, start });
			out.push(...page);
			if (page.length < 100) break;
		}
		return out;
	}

	/** Recently edited PDFs that have annotations, newest first. */
	async recentPdfs(): Promise<Candidate[]> {
		const anns = await this.get("/items", { itemType: "annotation", sort: "dateModified", direction: "desc", limit: 100 });
		const last = new Map<string, string>();
		for (const a of anns) {
			const p = a.data?.parentItem;
			if (p && !last.has(p)) last.set(p, a.data.dateModified ?? "");
		}
		const keys = [...last.keys()].slice(0, 20);
		if (!keys.length) return [];
		const atts = (await this.get("/items", { itemKey: keys.join(",") })).filter(
			(a) => a.data?.contentType === "application/pdf"
		);
		const pKeys = [...new Set(atts.map((a) => a.data.parentItem).filter(Boolean))] as string[];
		const parents = new Map<string, any>();
		if (pKeys.length) for (const p of await this.get("/items", { itemKey: pKeys.join(",") })) parents.set(p.key, p.data);
		return atts
			.map((a) => {
				const p = parents.get(a.data.parentItem);
				return {
					key: a.key as string,
					title: (a.data.title || a.data.filename || t("defaultNoteName")) as string,
					parentTitle: p?.title as string | undefined,
					tags: [...(a.data.tags ?? []), ...(p?.tags ?? [])].map((t: any) => t.tag as string),
					last: last.get(a.key) ?? "",
				};
			})
			.sort((x, y) => y.last.localeCompare(x.last));
	}

	async annotationsOf(attKey: string): Promise<any[]> {
		return (await this.getAll(`/items/${attKey}/children`)).map((i) => i.data).filter((d) => d.itemType === "annotation");
	}

	private davBase(key: string) {
		return `${this.s().webdavUrl.trim().replace(/\/+$/, "")}/zotero/${key}`;
	}

	private async dav(key: string, ext: "zip" | "prop") {
		const s = this.s();
		try {
			return await requestUrl({
				url: `${this.davBase(key)}.${ext}`,
				headers: { Authorization: "Basic " + b64(`${s.webdavUser}:${s.davPass}`) },
				throw: false,
			});
		} catch {
			throw new Error(t("errDavDown"));
		}
	}

	private davError(status: number) {
		if (status === 401 || status === 403) return t("errDavAuth");
		if (status === 404) return t("errDavNotFound");
		return t("errDav", status);
	}

	/** PDF bytes: from disk in local mode; in web mode via WebDAV (zip) or Zotero storage. */
	async pdfBytes(attKey: string): Promise<ArrayBuffer> {
		const s = this.s();
		if (s.mode === "local") return toBuf(nodeFs().readFileSync(await this.localFile(attKey)));
		if (!s.webdavUrl.trim()) return (await this.raw(`/items/${attKey}/file`)).arrayBuffer;
		const res = await this.dav(attKey, "zip");
		if (res.status >= 400) throw new Error(this.davError(res.status));
		const pdf = extractPdf(new Uint8Array(res.arrayBuffer));
		if (!pdf) throw new Error(t("errNoPdfInZip"));
		return toBuf(pdf);
	}

	private async localFile(attKey: string): Promise<string> {
		const url = (await this.raw(`/items/${attKey}/file/view/url`)).text.trim();
		return nodeUrl().fileURLToPath(url);
	}

	/** End-to-end check: Zotero → annotations → file access. */
	async test(setUserId: (id: string) => void): Promise<Check[]> {
		const out: Check[] = [];
		const s = this.s();
		const fail = (e: any) => {
			out.push({ ok: false, text: String(e?.message ?? e) });
			return out;
		};
		try {
			if (s.mode === "web") {
				if (!s.apiKey) return fail(new Error(t("testNoKey")));
				let res;
				try {
					res = await requestUrl({ url: `${API}/keys/${s.apiKey.trim()}`, headers: this.headers(), throw: false });
				} catch {
					return fail(new Error(t("errWebDown")));
				}
				if (res.status >= 400) return fail(new Error(t("testKeyInvalid")));
				const k = res.json;
				if (!k.access?.user?.library) return fail(new Error(t("testKeyNoRead")));
				if (!s.userId || s.userId.trim() !== String(k.userID)) setUserId(String(k.userID));
				out.push({ ok: true, text: t("testKeyOk", `${k.userID}${k.username ? ", " + k.username : ""}`) });
			} else {
				await this.raw("/items", { limit: 1 });
				out.push({ ok: true, text: t("testLocalOk") });
			}

			const recent = await this.recentPdfs();
			if (!recent.length) {
				out.push({ ok: false, text: t("testNoPdfs") });
				return out;
			}
			const c = recent[0];
			out.push({ ok: true, text: t("testPdfs", recent.length, c.parentTitle ?? c.title) });

			if (s.mode === "local") {
				const exists = nodeFs().existsSync(await this.localFile(c.key));
				out.push({
					ok: exists,
					text: exists ? t("testPdfLocalOk") : t("testPdfLocalMissing"),
				});
			} else if (s.webdavUrl.trim()) {
				const r = await this.dav(c.key, "prop");
				out.push({
					ok: r.status < 400,
					text: r.status < 400 ? t("testDavOk") : this.davError(r.status),
				});
			} else {
				out.push({ ok: true, text: t("testStorage") });
			}
		} catch (e) {
			fail(e);
		}
		return out;
	}
}
