// Rewrites the bullets/headings of a note with a text-to-text model. Pure orchestration: the model is injected.
import { BulletTag, Node } from "../core";
import { accept, cleanOutput, isTooShort, Task } from "./prompts";
import { CustomTerm, hasMath, needsLatex, termsKey } from "../math";
import type { Flag } from "./ground";
import type { ParagraphTask, Stage } from "./paragraph-types";
import { RewriteStyle, Style, Targets } from "./types";

/** Which target switch covers a bullet tag. Open questions are the reader's own wording and are never rewritten. */
const TARGET: Record<BulletTag, keyof Targets | null> = {
	fact: "fact",
	bold: "fact",
	definition: "fact",
	example: "example",
	comment: "comment",
	note: "note",
	question: null,
};

export type Generate = (task: Task) => Promise<string>;

export interface RewriteOptions {
	style: RewriteStyle; // for facts/examples/comments/notes (headings are always nominal)
	targets: Targets;
	minWords: number;
	concurrency: number;
	rewrite?: boolean; // style rewriting of the targets (default: on)
	terms?: CustomTerm[]; // the user's own notation list from the settings
	math?: boolean; // formulas that are not LaTeX yet are written as $...$ - for ALL passages, also when rewriting is off (default: off)
}

export interface RewriteStats {
	total: number; // passages the model was asked about
	rewritten: number;
	kept: number; // model answered, but the guard rejected the answer -> original kept
	failed: number; // request errors
	cached: number;
}

/** Session cache: same passage + topic + style -> same result (re-exports are instant). */
export type Cache = Map<string, string>;

const MAX_CONSECUTIVE_FAILURES = 3; // provider is down -> stop instead of waiting for every passage

/** Cache key: same passage + topic + style -> same result. */
export const cacheKey = (task: Task) => `${task.style}${task.math ? "+math" : ""}${task.terms?.length ? `+${termsKey(task.terms)}` : ""}\u0000${task.topic ?? ""}\u0000${task.text}`;

interface Item {
	index: number;
	task: Task;
}

/**
 * Which passages go to the model:
 *  - rewriting on + target enabled + long enough -> rewritten in the chosen style (with the math rules if it contains formulas);
 *  - math on + the passage still has formula-like content outside $...$ -> only the formulas are written as LaTeX (style "keep"),
 *    for every kind of passage (also open questions, comments, short ones) and independent of the rewriting switch.
 */
function collect(nodes: Node[], o: RewriteOptions): Item[] {
	const rewrite = o.rewrite !== false;
	const items: Item[] = [];
	let topic: string | undefined;
	const add = (index: number, text: string, style: Style | null) => {
		const terms = o.terms?.length ? { terms: o.terms } : {};
		if (style && !isTooShort(text, o.minWords)) items.push({ index, task: { text, topic, style, ...(o.math && hasMath(text, o.terms) ? { math: true, ...terms } : {}) } });
		else if (o.math && needsLatex(text, o.terms)) items.push({ index, task: { text, topic, style: "keep", math: true, ...terms } });
	};
	nodes.forEach((n, index) => {
		if (n.t === "heading") {
			add(index, n.text, rewrite && o.targets.heading ? "nominal" : null);
			topic = n.text;
		} else if (n.t === "bullet") {
			const target = TARGET[n.tag];
			add(index, n.text, rewrite && target && o.targets[target] ? o.style : null);
		}
	});
	return items;
}

/** How many passages an export would send to the model (0 = nothing to do, no server has to be started). */
export const countItems = (nodes: Node[], o: RewriteOptions): number => collect(nodes, o).length;

/** A passage that is going to be sent to the model (what the activity center lists up front). */
export interface PlannedItem {
	index: number; // position in the node list (of a paragraph: its first bullet)
	kind: "heading" | BulletTag | "paragraph";
	task: Task; // of a paragraph: a stand-in (text = the source lines)
	group?: ParagraphTask; // paragraph mode: the bullets that are written into one paragraph
}

/** Optional live view into a rewrite run (the activity center). All hooks are optional; without them nothing changes. */
export interface RewriteHooks {
	planned?: (items: PlannedItem[]) => void;
	/** true = the user already wrote this passage by hand: do not ask the model. */
	skip?: (index: number) => boolean;
	/** true = start no more passages (running ones are finished). */
	stopped?: () => boolean;
	started?: (index: number) => void;
	/** Paragraph mode: which step of the pipeline a passage is in. */
	stage?: (index: number, stage: Stage) => void;
	finished?: (index: number, result: { state: "done" | "kept" | "failed"; text?: string; ms: number; cached: boolean; error?: string; flags?: Flag[]; calls?: number }) => void;
}

export async function rewriteNodes(
	nodes: Node[],
	generate: Generate,
	o: RewriteOptions,
	cache: Cache = new Map(),
	onProgress?: (done: number, total: number) => void,
	hooks?: RewriteHooks
): Promise<{ nodes: Node[]; stats: RewriteStats }> {
	const items = collect(nodes, o);
	const out = nodes.map((n) => ({ ...n })) as Node[];
	const stats: RewriteStats = { total: items.length, rewritten: 0, kept: 0, failed: 0, cached: 0 };
	let next = 0;
	let done = 0;
	let streak = 0;
	let firstError: unknown;

	hooks?.planned?.(items.map(({ index, task }) => ({ index, task, kind: nodes[index].t === "bullet" ? (nodes[index] as { tag: BulletTag }).tag : "heading" })));

	const worker = async () => {
		while (next < items.length && streak < MAX_CONSECUTIVE_FAILURES && !hooks?.stopped?.()) {
			const { index, task } = items[next++];
			if (hooks?.skip?.(index)) {
				stats.kept++;
				onProgress?.(++done, items.length);
				continue;
			}
			hooks?.started?.(index);
			const started = Date.now();
			let cached = true;
			const key = cacheKey(task);
			try {
				let text = cache.get(key);
				if (text === undefined) {
					cached = false;
					text = cleanOutput(await generate(task), task.style);
					cache.set(key, text);
				} else stats.cached++;
				streak = 0;
				const node = out[index];
				if (accept(task.text, text, task.style, task.math, task.terms) && text !== task.text && (node.t === "heading" || node.t === "bullet")) {
					node.orig = task.text;
					node.text = text;
					node.ai = { style: task.style, ...(task.math ? { math: true } : {}), ...(task.terms ? { terms: task.terms } : {}) };
					stats.rewritten++;
					hooks?.finished?.(index, { state: "done", text, ms: Date.now() - started, cached });
				} else {
					stats.kept++;
					hooks?.finished?.(index, { state: "kept", ms: Date.now() - started, cached });
				}
			} catch (e: any) {
				stats.failed++;
				streak++;
				firstError ??= e;
				hooks?.finished?.(index, { state: "failed", ms: Date.now() - started, cached: false, error: e?.message ?? String(e) });
			}
			onProgress?.(++done, items.length);
		}
	};
	await Promise.all(Array.from({ length: Math.min(o.concurrency, items.length) }, worker));
	if (streak >= MAX_CONSECUTIVE_FAILURES) throw firstError; // provider unreachable: let the caller fall back to the originals
	return { nodes: out, stats };
}
