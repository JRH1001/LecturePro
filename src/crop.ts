/** Minimal canvas interface (browser canvas in Obsidian, @napi-rs/canvas in the tests). */
export interface CanvasLike {
	width: number;
	height: number;
	getContext(type: "2d"): any;
}

const PAD = 4; // margin around the crop in PDF points
const MAX_PIXELS = 16_000_000; // guard against oversized canvases (mainly mobile)

type Matrix = number[]; // pdf.js-Viewport-Matrix [a, b, c, d, e, f]

/** Bounding box of the crop corners in viewport space (rotation-safe; avoids version-dependent pdf.js helpers). */
function viewportBounds(t: Matrix, rect: number[]) {
	const [x1, y1, x2, y2] = rect;
	const pts = [[x1, y1], [x1, y2], [x2, y1], [x2, y2]].map(([x, y]) => [t[0] * x + t[2] * y + t[4], t[1] * x + t[3] * y + t[5]]);
	const xs = pts.map((p) => p[0]);
	const ys = pts.map((p) => p[1]);
	return { minX: Math.min(...xs), minY: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
}

/** Renders `rect` on an already opened page. Does not clean the page up: that is up to the caller (see renderRegions). */
async function renderOnPage(page: any, rect: number[], scale: number, makeCanvas: (w: number, h: number) => CanvasLike): Promise<CanvasLike> {
	const base = viewportBounds(page.getViewport({ scale: 1 }).transform, rect);
	const w1 = base.w + 2 * PAD;
	const h1 = base.h + 2 * PAD;
	const s = Math.min(scale, Math.sqrt(MAX_PIXELS / (w1 * h1)));
	const vp = page.getViewport({ scale: s });
	const b = viewportBounds(vp.transform, rect);

	const canvas = makeCanvas(Math.ceil(w1 * s), Math.ceil(h1 * s));
	await page.render({
		canvas,
		canvasContext: canvas.getContext("2d"),
		viewport: vp,
		transform: [1, 0, 0, 1, -(b.minX - PAD * s), -(b.minY - PAD * s)], // shift the region into the canvas corner
		background: "#ffffff",
	}).promise;
	return canvas;
}

/**
 * Renders only the region `rect` (PDF coordinates) at `scale` pixels per PDF point (72 dpi × scale).
 * If the pixel count gets too large, the resolution is reduced automatically.
 */
export async function renderRegion(
	doc: any,
	pageIndex: number,
	rect: number[],
	scale: number,
	makeCanvas: (w: number, h: number) => CanvasLike
): Promise<CanvasLike> {
	const page = await doc.getPage(pageIndex + 1);
	try {
		return await renderOnPage(page, rect, scale, makeCanvas);
	} finally {
		page.cleanup();
	}
}

export interface CropJob {
	pageIndex: number;
	rect: number[];
}

const asError = (e: unknown): Error => (e instanceof Error ? e : new Error(String(e)));

/**
 * Many crops at once, much faster than calling renderRegion in a loop:
 *  - crops of the same page share the opened page (cleaning it up after every crop made pdf.js parse the whole page again each time),
 *  - different pages are processed in parallel (`concurrency`),
 *  - `encode` (PNG) of one crop runs while the next one renders.
 * result[i] belongs to jobs[i]; a crop that fails is an Error in its slot, all others still come.
 */
export async function renderRegions<T>(
	doc: any,
	jobs: CropJob[],
	scale: number,
	makeCanvas: (w: number, h: number) => CanvasLike,
	encode: (canvas: CanvasLike) => Promise<T>,
	concurrency = 2
): Promise<(T | Error)[]> {
	const results = new Array<T | Error>(jobs.length);
	const pages = new Map<number, number[]>(); // page -> job numbers, in order of first appearance
	jobs.forEach((job, i) => pages.set(job.pageIndex, [...(pages.get(job.pageIndex) ?? []), i]));
	const queue = [...pages.entries()];
	let next = 0;

	const worker = async () => {
		while (next < queue.length) {
			const [pageIndex, ids] = queue[next++];
			let page: any;
			try {
				page = await doc.getPage(pageIndex + 1);
			} catch (e) {
				for (const i of ids) results[i] = asError(e);
				continue;
			}
			const encoding: Promise<void>[] = [];
			try {
				for (const i of ids) {
					try {
						const canvas = await renderOnPage(page, jobs[i].rect, scale, makeCanvas);
						encoding.push(encode(canvas).then((value) => void (results[i] = value), (e) => void (results[i] = asError(e))));
					} catch (e) {
						results[i] = asError(e);
					}
				}
			} finally {
				await Promise.all(encoding);
				page.cleanup();
			}
		}
	};
	await Promise.all(Array.from({ length: Math.min(Math.max(1, concurrency), queue.length) }, worker));
	return results;
}
