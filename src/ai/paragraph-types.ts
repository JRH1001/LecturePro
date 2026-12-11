// Types and settings of the paragraph mode. No Obsidian imports.
import type { BulletTag } from "../core";
import type { CustomTerm } from "../math";
import type { Flag } from "./ground";

/** How much work goes into each paragraph. */
export type Quality = "fast" | "balanced" | "thorough";

/** bullets = a structured bullet list (top-level bullets with sub-bullets); prose = continuous text. */
export type ParagraphFormat = "bullets" | "prose";

export interface ParagraphSettings {
	format: ParagraphFormat;
	quality: Quality;
	thinking: boolean; // switch the model's own reasoning on (models without it just ignore this; the pipeline reasons anyway)
	maxBullets: number; // source bullets per paragraph (longer sections are split)
	sources: boolean; // keep the source bullets under each paragraph in a folded callout
}

export const DEFAULT_PARAGRAPH: ParagraphSettings = { format: "bullets", quality: "balanced", thinking: false, maxBullets: 8, sources: true };

export function loadParagraph(saved: any): ParagraphSettings {
	const d = DEFAULT_PARAGRAPH;
	return {
		format: saved?.format === "prose" ? "prose" : saved?.format === "bullets" ? "bullets" : d.format,
		quality: ["fast", "balanced", "thorough"].includes(saved?.quality) ? saved.quality : d.quality,
		thinking: typeof saved?.thinking === "boolean" ? saved.thinking : d.thinking,
		maxBullets: typeof saved?.maxBullets === "number" && Number.isFinite(saved.maxBullets) ? Math.min(20, Math.max(3, Math.round(saved.maxBullets))) : d.maxBullets,
		sources: typeof saved?.sources === "boolean" ? saved.sources : d.sources,
	};
}

/** What a quality level means in model calls: plan -> write -> (verify -> revise) x revisions -> verify. */
export interface Pipeline {
	plan: boolean;
	verify: boolean;
	revisions: number;
}

export const pipelineFor = (q: Quality): Pipeline =>
	({ fast: { plan: false, verify: false, revisions: 1 }, balanced: { plan: true, verify: true, revisions: 1 }, thorough: { plan: true, verify: true, revisions: 2 } })[q];

/** One source bullet as the model sees it. */
export interface ParaSource {
	id: number; // 1-based, as numbered in the prompt
	node: number; // index in the note's node list
	tag: BulletTag;
	depth: number;
	parent?: number; // id of the line this one belongs to (nested bullets)
	text: string;
	page?: string;
}

/** The sources of one paragraph and what is needed to write, check, cache and place it. */
export interface ParagraphTask {
	trail: string[]; // heading texts, outermost first
	sources: ParaSource[];
	members: number[]; // node indices that are merged into the paragraph
	passthrough: number[]; // nodes in between (questions, excluded kinds): they stay bullets, right after the paragraph
	math: boolean; // the sources contain formulas (LaTeX rules)
	terms?: CustomTerm[];
	format: ParagraphFormat; // what to write: a bullet list or continuous text
	sig: string; // quality / thinking / format / model: part of the cache key
	retry?: boolean; // "write it again"
	avoid?: string[]; // earlier versions
}

export interface ParagraphResult {
	text: string; // the result as Markdown (paragraphs, or a nested "- " list); "" when rejected
	flags: Flag[]; // what the checks found (warnings, or the reasons of a rejection)
	calls: number; // model calls it took
	rejected?: boolean; // unusable (e.g. invented numbers): the original bullets stay
}

export type Stage = "plan" | "write" | "verify" | "revise";

export interface PlanParagraph {
	point: string;
	ids: number[];
	form: "prose" | "list";
}
export interface Plan {
	paragraphs: PlanParagraph[];
}

export interface Verdict {
	sentences: { n: number; verdict: "yes" | "partly" | "no"; reason: string }[];
	missing: number[];
}
