import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createCanvas } from "@napi-rs/canvas";
import { renderRegion, renderRegions } from "../src/crop";

async function open() {
	const pdfjs: any = await import("pdfjs-dist/legacy/build/pdf.mjs");
	return pdfjs.getDocument({ data: new Uint8Array(readFileSync("test/fixtures/crop.pdf")), verbosity: 0 }).promise;
}
const px = (cv: any, x: number, y: number) => Array.from(cv.getContext("2d").getImageData(x, y, 1, 1).data);
const RECT = [100, 150, 220, 210]; // rotes Rechteck, 120 x 60 pt

test("renderRegion: Größe = Ausschnitt + Rand, Inhalt liegt richtig", async () => {
	const cv: any = await renderRegion(await open(), 0, RECT, 2, createCanvas);
	assert.equal(cv.width, (120 + 8) * 2); // 256
	assert.equal(cv.height, (60 + 8) * 2); // 136
	assert.deepEqual(px(cv, 128, 68), [255, 0, 0, 255]); // Mitte = rot
	assert.deepEqual(px(cv, 10, 10), [255, 0, 0, 255]); // knapp innerhalb der roten Fläche
	assert.deepEqual(px(cv, 3, 3), [255, 255, 255, 255]); // Rand = weiß
	assert.deepEqual(px(cv, cv.width - 3, cv.height - 3), [255, 255, 255, 255]);
});

test("renderRegion: Auflösung skaliert linear (dpi-Einstellung)", async () => {
	const doc = await open();
	const [a, b]: any[] = [await renderRegion(doc, 0, RECT, 2, createCanvas), await renderRegion(doc, 0, RECT, 4, createCanvas)];
	assert.equal(b.width, a.width * 2);
	assert.equal(b.height, a.height * 2);
});

test("renderRegion: absurd hohe Auflösung wird begrenzt", async () => {
	const cv: any = await renderRegion(await open(), 0, [0, 0, 400, 300], 100, createCanvas);
	assert.ok(cv.width * cv.height <= 16_100_000, `${cv.width}x${cv.height}`);
	assert.ok(cv.width > 1000);
});

// ---------- renderRegions: many crops at once ----------

const bookPages = async () => {
	const pdfjs: any = await import("pdfjs-dist/legacy/build/pdf.mjs");
	return pdfjs.getDocument({ data: new Uint8Array(readFileSync("test/fixtures/book.pdf")), verbosity: 0 }).promise;
};
/** Counts how often a page is opened and cleaned up. */
function spyOn(doc: any) {
	const calls = { getPage: [] as number[], cleanup: 0 };
	return {
		calls,
		doc: {
			getPage: async (n: number) => {
				calls.getPage.push(n);
				const page = await doc.getPage(n);
				return new Proxy(page, { get: (t, k) => (k === "cleanup" ? () => (calls.cleanup++, t.cleanup()) : typeof t[k] === "function" ? t[k].bind(t) : t[k]) });
			},
		},
	};
}
const png = async (cv: any) => ({ w: cv.width, h: cv.height, data: Array.from(cv.getContext("2d").getImageData(0, 0, cv.width, cv.height).data) });

test("renderRegions: same pixels as renderRegion, results in job order", async () => {
	const doc = await bookPages();
	const jobs = [
		{ pageIndex: 1, rect: [50, 50, 150, 120] },
		{ pageIndex: 0, rect: [20, 20, 120, 90] },
		{ pageIndex: 1, rect: [200, 300, 320, 380] },
		{ pageIndex: 0, rect: [100, 200, 220, 280] },
	];
	const many = await renderRegions(doc, jobs, 2, createCanvas, png);
	assert.equal(many.length, 4);
	for (const [i, job] of jobs.entries()) assert.deepEqual(many[i], await png(await renderRegion(doc, job.pageIndex, job.rect, 2, createCanvas)), `crop ${i}`);
});

test("renderRegions: a page is opened and cleaned up once, however many crops it has", async () => {
	const { doc, calls } = spyOn(await bookPages());
	const jobs = [0, 1, 0, 0, 1].map((pageIndex, i) => ({ pageIndex, rect: [20 + i, 20, 120 + i, 90] }));
	const res = await renderRegions(doc, jobs, 1, createCanvas, png, 2);
	assert.ok(res.every((r) => !(r instanceof Error)));
	assert.deepEqual([...calls.getPage].sort(), [1, 2]);
	assert.equal(calls.cleanup, 2);
});

test("renderRegions: one failing crop does not spoil the others", async () => {
	const { doc } = spyOn(await bookPages());
	const jobs = [
		{ pageIndex: 0, rect: [20, 20, 120, 90] },
		{ pageIndex: 99, rect: [20, 20, 120, 90] }, // no such page
		{ pageIndex: 0, rect: [30, 30, 130, 100] },
	];
	let encoded = 0;
	const res = await renderRegions(doc, jobs, 1, createCanvas, async (cv: any) => {
		if (++encoded === 2) throw new Error("encoder broke"); // the second crop that is encoded
		return cv.width;
	});
	assert.ok(res[1] instanceof Error);
	assert.equal(res.filter((r) => r instanceof Error).length, 2);
	assert.equal(typeof res[0] === "number" || typeof res[2] === "number", true);
	assert.deepEqual(await renderRegions(doc, [], 1, createCanvas, png), []);
});
