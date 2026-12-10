import { Platform, loadPdfJs } from "obsidian";
import { OutlineItem } from "./sections";
import { CropJob, renderRegion, renderRegions } from "./crop";
import { readOutline } from "./outline";

const makeCanvas = (w: number, h: number) => {
	const c = document.createElement("canvas");
	c.width = w;
	c.height = h;
	return c;
};

const toPng = async (canvas: HTMLCanvasElement): Promise<ArrayBuffer> => {
	const blob: Blob = await new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error("PNG encoding failed"))), "image/png"));
	canvas.width = canvas.height = 0; // free memory
	return blob.arrayBuffer();
};

/** An opened PDF: page count, table of contents and image crops (using Obsidian's own pdf.js). */
export class PdfFile {
	private doc: any;
	private task: any; // the loading task: releases the document (newer pdf.js versions have no destroy() on the document itself)
	constructor(private bytes: ArrayBuffer) {}

	async open() {
		const pdfjs = await loadPdfJs();
		this.task = pdfjs.getDocument({ data: new Uint8Array(this.bytes) });
		this.doc = await this.task.promise;
	}

	get numPages(): number {
		return this.doc?.numPages ?? 0;
	}

	/** Table of contents (bookmarks) as a flat list; empty if the PDF has none. */
	outline(): Promise<OutlineItem[]> {
		return readOutline(this.doc);
	}

	/** Image crop as PNG; scale = pixels per PDF point (3 ≈ 216 dpi). */
	crop(pageIndex: number, rect: number[], scale: number): Promise<ArrayBuffer> {
		return renderRegion(this.doc, pageIndex, rect, scale, makeCanvas).then((canvas) => toPng(canvas as HTMLCanvasElement));
	}

	/** Many crops at once (see renderRegions): an Error in a slot = that crop failed. Two pages in parallel on desktop, one on mobile (memory). */
	cropMany(jobs: CropJob[], scale: number): Promise<(ArrayBuffer | Error)[]> {
		return renderRegions(this.doc, jobs, scale, makeCanvas, (canvas) => toPng(canvas as HTMLCanvasElement), Platform.isMobile ? 1 : 2);
	}

	destroy() {
		try {
			const released = (this.task ?? this.doc)?.destroy?.();
			if (released && typeof released.catch === "function") released.catch(() => undefined);
		} catch {
			// releasing is best effort: a failure here must never turn a finished export into an error
		}
	}
}
