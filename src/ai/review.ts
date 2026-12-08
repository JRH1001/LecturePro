// Review step between AI rewriting and saving: what changed, apply the user's decisions, "write it again". Pure logic.
import { BulletTag, Node } from "../core";
import type { CustomTerm } from "../math";
import { accept, cleanOutput } from "./prompts";
import { Cache, Generate, cacheKey } from "./rewrite";
import { RewriteStyle, Style } from "./types";

/** The user cancelled in the review dialog: nothing more is saved. */
export class ExportCancelled extends Error {}

export interface ReviewItem {
	index: number; // position in the node list
	kind: "heading" | BulletTag;
	original: string;
	rewritten: string;
	topic?: string; // nearest heading above (context for the model)
	style: Style;
	math?: boolean; // the passage has formulas (LaTeX rules apply when it is written again)
	terms?: CustomTerm[]; // the user's own notation list that was in effect
}

export interface ReviewResult {
	index: number;
	accepted: boolean; // false = keep the original
	text: string; // the (possibly edited) rewritten text
}

/** What the review dialog gets: the changed passages and a way to "write it again". */
export interface ReviewRequest {
	title: string; // name of the note being reviewed
	items: ReviewItem[];
	regenerate: (item: ReviewItem, attempt: number, previous: string[]) => Promise<string | null>;
}

export type ReviewOutcome =
	| { action: "save"; results: ReviewResult[] }
	| { action: "originals" } // discard the AI result, save the original text
	| { action: "cancel" };

/** Every passage the AI actually changed, in note order. */
export function reviewItems(nodes: Node[], bulletStyle: RewriteStyle): ReviewItem[] {
	const items: ReviewItem[] = [];
	let topic: string | undefined;
	nodes.forEach((n, index) => {
		if (n.t !== "heading" && n.t !== "bullet") return;
		if (n.orig !== undefined && n.orig !== n.text)
			items.push({
				index,
				kind: n.t === "heading" ? "heading" : n.tag,
				original: n.orig,
				rewritten: n.text,
				topic,
				style: n.ai?.style ?? (n.t === "heading" ? "nominal" : bulletStyle),
				...(n.ai?.math ? { math: true } : {}),
				...(n.ai?.terms ? { terms: n.ai.terms } : {}),
			});
		if (n.t === "heading") topic = n.orig ?? n.text;
	});
	return items;
}

/** Applies the decisions: accepted (and non-empty) text is used, everything else goes back to the original. */
export function applyReview(nodes: Node[], results: ReviewResult[]): Node[] {
	const out = nodes.map((n) => ({ ...n })) as Node[];
	for (const r of results) {
		const node = out[r.index];
		if ((node.t !== "heading" && node.t !== "bullet") || node.orig === undefined) continue;
		const text = r.text.trim().replace(/\s+/g, " ");
		if (r.accepted && text && text !== node.orig) node.text = text;
		else {
			node.text = node.orig;
			delete node.orig;
			delete node.ai;
		}
	}
	return out;
}

export const restoreOriginals = (nodes: Node[], items: ReviewItem[]) =>
	applyReview(nodes, items.map((i) => ({ index: i.index, accepted: false, text: i.original })));

/** "Write it again": a new version, or null if the model's answer is unusable, identical or a repeat. */
export async function regenerate(item: ReviewItem, generate: Generate, attempt: number, previous: string[]): Promise<string | null> {
	const text = cleanOutput(await generate({ text: item.original, topic: item.topic, style: item.style, math: item.math, terms: item.terms, retry: attempt, avoid: [...previous] }), item.style);
	return text !== item.original && !previous.includes(text) && accept(item.original, text, item.style, item.math, item.terms) ? text : null;
}

/** What the review step needs from the AI hook. */
export interface ReviewHook {
	options: { style: RewriteStyle };
	generate: Generate;
	cache: Cache;
	review?: (request: ReviewRequest) => Promise<ReviewOutcome>;
}

/**
 * Review step of an export: show the changed passages, apply the user's decisions, remember them.
 * Returns the nodes to save; throws ExportCancelled if the user cancels.
 */
export async function reviewRewritten(rewritten: Node[], title: string, ai: ReviewHook): Promise<Node[]> {
	const items = ai.review ? reviewItems(rewritten, ai.options.style) : [];
	if (!ai.review || !items.length) return rewritten;

	const outcome = await ai.review({ title, items, regenerate: (item, attempt, previous) => regenerate(item, ai.generate, attempt, previous) });
	if (outcome.action === "cancel") throw new ExportCancelled();
	const results: ReviewResult[] = outcome.action === "save" ? outcome.results : items.map((i) => ({ index: i.index, accepted: false, text: i.original }));
	rememberDecisions(ai.cache, items, results);
	return applyReview(rewritten, results);
}

/** Remember the user's final decisions, so a re-export proposes the same wording (or the original if it was rejected). */
export function rememberDecisions(cache: Cache, items: ReviewItem[], results: ReviewResult[]) {
	for (const r of results) {
		const item = items.find((i) => i.index === r.index);
		if (item) cache.set(cacheKey({ text: item.original, topic: item.topic, style: item.style, math: item.math, terms: item.terms }), r.accepted && r.text.trim() ? r.text.trim() : item.original);
	}
}
