// `npm run bench`: timings of the CPU-heavy parts on synthetic but realistic data (no Obsidian, no network).
// Median of several runs, in milliseconds. Use it before and after a performance change.
import { readFileSync } from "node:fs";
import { createCanvas } from "@napi-rs/canvas";
import { ActivityRun } from "../src/activity";
import { DEFAULT_AI } from "../src/ai/types";
import { accept } from "../src/ai/prompts";
import { countItems, rewriteNodes } from "../src/ai/rewrite";
import { DEFAULT_ROLES, Node, buildNodes, renderNote, toAnn } from "../src/core";
import { renderRegion, renderRegions } from "../src/crop";
import { diffWords } from "../src/diff";
import { setLang } from "../src/i18n";
import { canon, latexNodes, latexify, needsLatex, parseTerms } from "../src/math";
import { checkParagraph } from "../src/ai/ground";
import { planParagraphs } from "../src/ai/paragraphs";
import { DEFAULT_PARAGRAPH } from "../src/ai/paragraph-types";

setLang("en");

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
async function time(name: string, fn: () => unknown | Promise<unknown>, runs = 7) {
	await fn(); // warm-up (JIT, regex compilation)
	const ms: number[] = [];
	for (let i = 0; i < runs; i++) {
		const t0 = performance.now();
		await fn();
		ms.push(performance.now() - t0);
	}
	console.log(`${name.padEnd(58)} ${median(ms).toFixed(2).padStart(9)} ms`);
}

// ---------- data ----------
const WORDS = "die Funktion ist auf dem Intervall konvex wenn der Grenzwert existiert und die Folge beschränkt bleibt sodass der Satz gilt".split(" ");
const sentence = (n: number, seed: number) => Array.from({ length: n }, (_, i) => WORDS[(seed * 7 + i * 3) % WORDS.length]).join(" ");
const FORMULAS = ["x^{1-p}", "\\sum_{i=1}^{n} x_i", "E = mc^2", "σ² = 1/n ∑ (x_i − µ)²", "alpha <= 1", "p<1", "int_0^1 f(x) dx", "U = R · I"];
const passage = (i: number) => (i % 5 < 3 ? `${sentence(10 + (i % 9), i)} ${FORMULAS[i % FORMULAS.length]} ${sentence(4, i)}` : sentence(14 + (i % 7), i));
const annotations = (n: number) =>
	Array.from({ length: n }, (_, i) =>
		toAnn({
			key: `K${i}`, annotationType: "highlight", annotationText: passage(i), annotationComment: i % 4 === 0 ? `- ${sentence(6, i)}\n  - ${FORMULAS[i % FORMULAS.length]}` : "",
			annotationColor: i % 40 === 0 ? "#ffd400" : i % 7 === 3 ? "#e56eee" : "#a28ae5", // yellow = heading, pink = example, purple = fact (default roles) annotationSortIndex: `${String(Math.floor(i / 40)).padStart(5, "0")}|${String(i).padStart(6, "0")}|00100`,
			dateAdded: "2026-11-04T10:00:00Z", annotationPosition: JSON.stringify({ pageIndex: Math.floor(i / 40), rects: [[10, 20, 110, 70]] }),
		})
	);

/** A one-page PDF whose content stream has `n` filled rectangles and text lines: stands in for a slide with a big figure. */
function heavyPdf(n: number): Uint8Array {
	const ops: string[] = [];
	for (let i = 0; i < n; i++) {
		const x = (i * 37) % 560, y = (i * 53) % 740;
		ops.push(`${(i % 10) / 10} ${(i % 7) / 7} ${(i % 3) / 3} rg ${x} ${y} 24 12 re f`);
		if (i % 3 === 0) ops.push(`BT /F1 7 Tf ${x} ${y} Td (cell ${i}) Tj ET`);
	}
	const stream = ops.join("\n");
	const objs = [
		"<< /Type /Catalog /Pages 2 0 R >>",
		"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
		"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
		`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
		"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
	];
	let pdf = "%PDF-1.4\n";
	const offsets: number[] = [];
	objs.forEach((o, i) => ((offsets[i] = pdf.length), (pdf += `${i + 1} 0 obj\n${o}\nendobj\n`)));
	const xref = pdf.length;
	pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
	pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
	return new TextEncoder().encode(pdf);
}

async function main() {
const N = 3000;
const anns = annotations(N);
const built = buildNodes(anns, DEFAULT_ROLES, { splitBullets: true });
const nodes = built.nodes;
const terms = parseTerms("integral => \\int\nint => \\int\nlim => \\lim\ndx");
const bullets = nodes.filter((n) => n.t === "bullet" || n.t === "heading").length;
console.log(`${N} annotations -> ${nodes.length} nodes (${bullets} text passages)\n`);

// ---------- text pipeline ----------
await time("buildNodes", () => buildNodes(anns, DEFAULT_ROLES, { splitBullets: true }));
await time("renderNote", () => renderNote(built, { tags: [], attachmentKey: "K", sourceLabel: "x", footer: true, pageLinks: true, keepOriginal: false }, new Map()));
await time("latexNodes (rule based, no terms)", () => latexNodes(nodes));
await time("latexNodes (rule based, 4 own terms)", () => latexNodes(nodes, terms));
const latexed = latexNodes(nodes, terms);
await time("needsLatex over all passages", () => latexed.forEach((n) => n.t === "bullet" && needsLatex(n.text, terms)));
const opts = { style: "bullet" as const, targets: DEFAULT_AI.targets, minWords: 3, concurrency: 2, rewrite: true, math: true, terms };
await time("countItems / collect (math + terms)", () => countItems(latexed, opts));
const samples = latexed.flatMap((n) => (n.t === "bullet" ? [n.text] : [])).slice(0, 2000);
await time("canon x2000", () => samples.forEach((s) => canon(s, terms)));
await time("accept (keep, math) x2000", () => samples.forEach((s) => accept(s, s.replace(/\$/g, ""), "keep", true, terms)));

// ---------- paragraph mode (everything except the model calls) ----------
await time("planParagraphs (grouping + sources)", () => planParagraphs(latexed, opts, DEFAULT_PARAGRAPH));
const groups = planParagraphs(latexed, opts, DEFAULT_PARAGRAPH).slice(0, 300);
console.log(`  (${groups.length} groups used below)`);
await time("checkParagraph x300 (rule based fidelity checks)", () => groups.forEach((g) => { const src = g.group!.sources.map((s) => s.text); checkParagraph(src, src.join(" ")); }));

// ---------- diff (review rows) ----------
const long = (n: number, seed: number) => sentence(n, seed);
await time("diffWords 40 words x1000", () => { for (let i = 0; i < 1000; i++) diffWords(long(40, i), long(36, i + 1)); });
await time("diffWords 300 words x20", () => { for (let i = 0; i < 20; i++) diffWords(long(300, i), long(280, i + 1)); }, 5);

// ---------- activity center model ----------
await time("ActivityRun: 300 rows, stats()+changed() per event", () => {
	const run = new ActivityRun("x", { concurrency: 2 });
	run.plan(Array.from({ length: 300 }, (_, i) => ({ index: i, kind: "fact" as const, task: { text: `o${i}`, style: "bullet" as const } })));
	run.subscribe(() => { run.stats(); run.changed(); });
	for (let i = 0; i < 300; i++) { run.start(i); run.finish(i, { state: "done", text: `n${i}`, ms: 5, cached: false }); }
});

// ---------- scheduler overhead and image crops ----------
const uid = (i: number) => `w${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}`; // unique, no digits
	const aiNodes: Node[] = Array.from({ length: 200 }, (_, i) => ({ t: "bullet", depth: 0, tag: "fact", text: `${uid(i)} ${sentence(12, i)}` }));
await time("rewriteNodes: 200 passages, 5 ms model, 4 parallel", () => rewriteNodes(aiNodes, async (t) => (await new Promise((r) => setTimeout(r, 5)), t.text.split(" ").slice(0, 6).join(" ")), { ...opts, math: false, concurrency: 4 }), 3);

const pdfjs: any = await import("pdfjs-dist/legacy/build/pdf.mjs");
const heavy = heavyPdf(8000);
const load = () => pdfjs.getDocument({ data: heavy.slice(), verbosity: 0 });
const rects = Array.from({ length: 12 }, (_, i) => [20 + i * 4, 100 + i * 10, 220 + i * 4, 180 + i * 10]);
await time("renderRegion: 12 crops, heavy page (one by one)", async () => {
	const task = load();
	const doc = await task.promise;
	for (const r of rects) await renderRegion(doc, 0, r, 3, createCanvas);
	await task.destroy();
}, 5);
await time("renderRegions: the same 12 crops (page shared)", async () => {
	const task = load();
	const doc = await task.promise;
	await renderRegions(doc, rects.map((rect) => ({ pageIndex: 0, rect })), 3, createCanvas, async (cv: any) => cv.encode("png"));
	await task.destroy();
}, 5);
}

void main();
