// ZoteroClient against a fake `obsidian` module: how many pages are requested, in which order, and how many at once.
import Module from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import { setLang } from "../src/i18n";

setLang("en");

let handler: (url: URL) => Promise<{ status: number; json: unknown; headers: Record<string, string> }>;
const load = (Module as any)._load;
(Module as any)._load = function (request: string, ...rest: unknown[]) {
	return request === "obsidian" ? { requestUrl: async ({ url }: { url: string }) => handler(new URL(url)) } : load.call(this, request, ...rest);
};
const { ZoteroClient } = require("../src/zotero");

const conn = { mode: "local" } as any;
const annotation = (i: number) => ({ key: `A${i}`, data: { itemType: "annotation", key: `A${i}` } });
const delay = () => new Promise((r) => setTimeout(r, 5));

/** A server with `total` annotations; records requests and the highest number in flight. */
function server(total: number, withCount: boolean) {
	const log = { starts: [] as number[], inFlight: 0, maxInFlight: 0 };
	handler = async (url) => {
		const start = Number(url.searchParams.get("start") ?? 0);
		const limit = Number(url.searchParams.get("limit") ?? 100);
		log.starts.push(start);
		log.maxInFlight = Math.max(log.maxInFlight, ++log.inFlight);
		await delay();
		log.inFlight--;
		const items = Array.from({ length: Math.max(0, Math.min(limit, total - start)) }, (_, k) => annotation(start + k));
		return { status: 200, json: items, headers: (withCount ? { "total-results": String(total) } : {}) as Record<string, string> };
	};
	return log;
}

test("annotationsOf: a short list needs one request", async () => {
	const log = server(42, true);
	const anns = await new ZoteroClient(() => conn).annotationsOf("ATT");
	assert.equal(anns.length, 42);
	assert.deepEqual(log.starts, [0]);
});

test("annotationsOf: with a total count the remaining pages are fetched in parallel, in order", async () => {
	const log = server(950, true);
	const anns = await new ZoteroClient(() => conn).annotationsOf("ATT");
	assert.equal(anns.length, 950);
	assert.deepEqual(anns.map((a: any) => a.key), Array.from({ length: 950 }, (_, i) => `A${i}`)); // order kept
	assert.deepEqual([...log.starts].sort((a, b) => a - b), [0, 100, 200, 300, 400, 500, 600, 700, 800, 900]);
	assert.equal(log.starts[0], 0); // the first page goes alone: it tells the total
	assert.ok(log.maxInFlight > 1 && log.maxInFlight <= 4, `max in flight: ${log.maxInFlight}`);
});

test("annotationsOf: an exact multiple of the page size and a missing count are handled", async () => {
	let log = server(200, true);
	assert.equal((await new ZoteroClient(() => conn).annotationsOf("ATT")).length, 200);
	assert.deepEqual([...log.starts].sort((a, b) => a - b), [0, 100]);

	log = server(250, false); // no Total-Results header: page by page until a page is not full
	const anns = await new ZoteroClient(() => conn).annotationsOf("ATT");
	assert.equal(anns.length, 250);
	assert.deepEqual(log.starts, [0, 100, 200]);
	assert.equal(log.maxInFlight, 1);

	log = server(100, false); // a full last page: one more request finds out that it was the last
	assert.equal((await new ZoteroClient(() => conn).annotationsOf("ATT")).length, 100);
	assert.deepEqual(log.starts, [0, 100]);
});

test("annotationsOf: never more than 5000 items", async () => {
	const log = server(9000, true);
	assert.equal((await new ZoteroClient(() => conn).annotationsOf("ATT")).length, 5000);
	assert.equal(Math.max(...log.starts), 4900);
});
