import { loadPdfJs } from "obsidian";
import { OutlineItem } from "./sections";
import { renderRegion } from "./crop";
import { readOutline } from "./outline";

/** An opened PDF: page count, table of contents and image crops (using Obsidian's own pdf.js). */
export class PdfFile {
	private doc: any;
	constructor(private bytes: ArrayBuffer) {}

	async open() {
		const pdfjs = await loadPdfJs();
		this.doc = await pdfjs.getDocument({ data: new Uint8Array(this.bytes) }).promise;
	}

	get numPages(): number {
		return this.doc?.numPages ?? 0;
	}

	/** Table of contents (bookmarks) as a flat list; empty if the PDF has none. */
	outline(): Promise<OutlineItem[]> {
		return readOutline(this.doc);
	}

	/** Image crop as PNG; scale = pixels per PDF point (3 ≈ 216 dpi). */
	async crop(pageIndex: number, rect: number[], scale: number): Promise<ArrayBuffer> {
		const canvas = (await renderRegion(this.doc, pageIndex, rect, scale, (w, h) => {
			const c = document.createElement("canvas");
			c.width = w;
			c.height = h;
			return c;
		})) as HTMLCanvasElement;
		const blob: Blob = await new Promise((res, rej) =>
			canvas.toBlob((b) => (b ? res(b) : rej(new Error("PNG-Erzeugung fehlgeschlagen"))), "image/png")
		);
		canvas.width = canvas.height = 0; // free memory
		return blob.arrayBuffer();
	}

	destroy() {
		this.doc?.destroy();
	}
}
