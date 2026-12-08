import { requestUrl } from "obsidian";
import { Http } from "./providers";

/** Obsidian's requestUrl (no CORS restrictions, works on desktop and mobile). */
export const obsidianHttp: Http = async (req) => {
	const r = await requestUrl({ url: req.url, method: req.method ?? "GET", headers: req.headers, body: req.body, throw: false });
	return { status: r.status, text: r.text };
};
