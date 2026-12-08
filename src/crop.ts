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
	} finally {
		page.cleanup();
	}
}
