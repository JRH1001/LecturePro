// Paragraph mode: instead of rewriting every bullet on its own, the bullets of a section are written into continuous text.
// Per paragraph several model calls: plan -> write -> verify -> revise, plus rule-based fidelity checks (ground.ts).
// Pure logic, no Obsidian imports; the model is injected (`Chat`).
import type { BulletTag, Node } from "../core";
import { t } from "../i18n";
import { hasMath, termsKey } from "../math";
import { Flag, checkParagraph, score, splitSentences } from "./ground";
import {
	cleanFor,
	defaultPlan,
	parsePlan,
	parseVerdict,
	planPrompt,
	revisePrompt,
	verifyPrompt,
	maxItems,
	writePrompt,
} from "./paragraph-prompts";
import { ParaSource, ParagraphResult, ParagraphSettings, ParagraphTask, Plan, Stage, pipelineFor } from "./paragraph-types";
import { AiError, Chat } from "./providers";
import type { Cache, PlannedItem, RewriteHooks, RewriteOptions, RewriteStats } from "./rewrite";
import type { Targets } from "./types";

type BulletNode = Extract<Node, { t: "bullet" }>;

const MAX_WORDS = 350; // per paragraph: keeps prompt + answer (+ reasoning) inside the 8k context
export const PARAGRAPH_CTX = 8192;
const THINK_TOKENS = 3500; // extra budget for the model's own reasoning
const MAX_FAILURES_IN_A_ROW = 3;

const wordCount = (s: string) => s.split(/\s+/).filter(Boolean).length;

// ---------- 1. grouping: which bullets become one paragraph ----------

export interface Group {
	members: number[];
	passthrough: number[];
	trail: string[];
}

export interface GroupOptions {
	maxBullets: number;
	maxWords: number;
	include: (n: BulletNode) => boolean;
}

/** Which bullets are written into paragraphs: the "what to rewrite" switches; open questions never. */
export const includeFor =
	(targets: Targets) =>
	(n: BulletNode): boolean =>
		n.tag === "question" ? false : n.tag === "example" ? targets.example : n.tag === "comment" ? targets.comment : n.tag === "note" ? targets.note : targets.fact;

/**
 * Splits the note into paragraph groups: a heading or an image ends a group; a section with many bullets is cut into chunks
 * (never between a bullet and its nested comments; a page change is a preferred cut). Bullets that are not included (questions, ...)
 * stay where they are, after the paragraph. Tiny groups are left alone.
 */
export function groupNodes(nodes: Node[], o: GroupOptions): Group[] {
	const groups: Group[] = [];
	const trail: { level: number; text: string }[] = [];
	let cur: Group | undefined;
	let words = 0;
	let lastPage: string | undefined;
	const flush = () => {
		if (cur && (cur.members.length >= 2 || words >= 12)) groups.push(cur);
		cur = undefined;
		words = 0;
		lastPage = undefined;
	};
	nodes.forEach((n, i) => {
		if (n.t === "heading") {
			flush();
			while (trail.length && trail[trail.length - 1].level >= n.level) trail.pop();
			trail.push({ level: n.level, text: n.text });
		} else if (n.t === "image") flush();
		else if (n.t === "bullet") {
			if (!o.include(n)) {
				cur?.passthrough.push(i);
				return;
			}
			const w = wordCount(n.text);
			const pageChange = lastPage !== undefined && n.page !== lastPage;
			if (cur && n.depth === 0 && (cur.members.length >= o.maxBullets || words + w > o.maxWords || (pageChange && cur.members.length >= Math.ceil(o.maxBullets * 0.6)))) flush();
			cur ??= { members: [], passthrough: [], trail: trail.map((x) => x.text) };
			cur.members.push(i);
			words += w;
			lastPage = n.page ?? lastPage;
		}
	});
	flush();
	return groups;
}

function sourcesOf(nodes: Node[], members: number[]): ParaSource[] {
	const out: ParaSource[] = [];
	members.forEach((node, k) => {
		const n = nodes[node] as BulletNode;
		let parent: number | undefined;
		for (let j = out.length - 1; j >= 0 && n.depth > 0; j--) if (out[j].depth < n.depth) { parent = out[j].id; break; }
		out.push({ id: k + 1, node, tag: n.tag, depth: n.depth, ...(parent ? { parent } : {}), text: n.text, ...(n.page ? { page: n.page } : {}) });
	});
	return out;
}

/** The paragraphs an export would write (empty = nothing to do). Items carry the structured task in `group`. */
export function planParagraphs(nodes: Node[], o: RewriteOptions, s: ParagraphSettings, model = ""): PlannedItem[] {
	const sig = `${s.quality}|${s.thinking ? "think" : "plain"}|${s.format}|${model}`;
	return groupNodes(nodes, { maxBullets: s.maxBullets, maxWords: MAX_WORDS, include: includeFor(o.targets) }).map((g) => {
		const sources = sourcesOf(nodes, g.members);
		const joined = sources.map((x) => x.text).join("\n");
		const group: ParagraphTask = {
			trail: g.trail,
			sources,
			members: g.members,
			passthrough: g.passthrough,
			math: hasMath(joined, o.terms),
			...(o.terms?.length ? { terms: o.terms } : {}),
			format: s.format,
			sig,
		};
		return { index: g.members[0], kind: "paragraph", task: { text: sources.map((x) => `${"  ".repeat(x.depth)}• ${x.text}`).join("\n"), topic: g.trail.join(" > ") || undefined, style: "bullet" }, group };
	});
}

export const countParagraphs = (nodes: Node[], o: RewriteOptions, s: ParagraphSettings): number => planParagraphs(nodes, o, s).length;

// ---------- 2. the pipeline for one paragraph ----------

export interface PipelineDeps {
	chat: Chat;
	settings: ParagraphSettings;
	onStage?: (stage: Stage) => void;
}

const writeBudget = (task: ParagraphTask) => Math.min(1800, 300 + Math.ceil(wordCount(task.sources.map((s) => s.text).join(" ")) * 3.2) + (task.math ? 150 : 0));

const snippet = (s: string, n = 90) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Flags that are worth another writing round (a single "partly" or a long-winded text alone is not). */
function worthRevising(flags: Flag[]): boolean {
	const real = flags.filter((f) => f.kind !== "verbose" && !f.partial);
	return real.length > 0 || flags.filter((f) => f.partial).length >= 2;
}

/**
 * Writes one paragraph group: [plan] -> write -> [verify -> revise]*. The best version (fewest/lightest findings) wins.
 * Findings that make a text unusable (invented numbers, a text that is mostly new) reject it: `rejected` = the original bullets stay.
 * Network errors are thrown (the caller counts them); unreadable answers of the optional steps are skipped.
 */
export async function writeParagraph(task: ParagraphTask, d: PipelineDeps): Promise<ParagraphResult> {
	const pipe = pipelineFor(d.settings.quality);
	const sources = task.sources.map((s) => s.text);
	const context = [task.trail.join(" ")];
	let calls = 0;

	const ask = async (stage: Stage, p: { system: string; user: string }, maxTokens: number): Promise<string> => {
		d.onStage?.(stage);
		calls++;
		const think = d.settings.thinking;
		const req = { ...p, maxTokens: maxTokens + (think ? THINK_TOKENS : 0), think, numCtx: PARAGRAPH_CTX, sampling: stage === "write" && task.retry ? ("retry" as const) : ("first" as const) };
		try {
			return await d.chat(req);
		} catch (e) {
			// reasoning used up the whole budget (empty answer): once more without it
			if (think && e instanceof AiError && e.message === t("aiErrEmpty")) {
				calls++;
				return d.chat({ ...req, think: false, maxTokens });
			}
			throw e;
		}
	};

	let plan: Plan | undefined;
	if (pipe.plan && task.sources.length >= 2) {
		try {
			plan = parsePlan(await ask("plan", planPrompt(task), 500), task.sources.map((s) => s.id), maxItems(task.format));
		} catch (e) {
			if (!(e instanceof AiError) || e.status !== undefined || e.message !== t("aiErrEmpty")) throw e; // only an empty plan answer is forgiven
		}
	}
	plan ??= pipe.plan ? defaultPlan(task.sources.map((s) => s.id)) : undefined;

	const examine = async (text: string, allowVerify: boolean) => {
		const report = checkParagraph(sources, text, context);
		const flags = [...report.flags];
		if (pipe.verify && allowVerify && !report.hard && text) {
			const sentences = splitSentences(text);
			let verdict;
			try {
				verdict = parseVerdict(await ask("verify", verifyPrompt(task, sentences), 250 + sentences.length * 45), sentences.length, task.sources.length);
			} catch (e) {
				if (!(e instanceof AiError) || e.status !== undefined || e.message !== t("aiErrEmpty")) throw e;
			}
			for (const s of verdict?.sentences ?? []) {
				if (s.verdict === "yes") continue;
				flags.push({ kind: "unsupported", text: snippet(sentences[s.n - 1] ?? ""), detail: s.reason || undefined, ...(s.verdict === "partly" ? { partial: true } : {}) });
			}
			for (const n of verdict?.missing ?? []) {
				const src = task.sources[n - 1];
				if (src && !flags.some((f) => f.kind === "missing" && f.text === snippet(src.text, 70))) flags.push({ kind: "missing", text: snippet(src.text, 70) });
			}
		}
		return { text, flags, score: score(flags) };
	};

	const clean = cleanFor(task.format);
	let best = await examine(clean(await ask("write", writePrompt(task, plan), writeBudget(task))), true);
	let current = best;
	for (let round = 0; round < pipe.revisions && worthRevising(current.flags); round++) {
		const revised = clean(await ask("revise", revisePrompt(task, current.text, current.flags, plan), writeBudget(task)));
		if (!revised) break;
		current = await examine(revised, true);
		if (current.score < best.score) best = current;
	}
	if (!best.text || best.flags.some((f) => f.hard)) return { text: "", flags: best.flags, calls, rejected: true };
	return { text: best.text, flags: best.flags, calls };
}

/** "Write again" from the activity center: a new version that differs from the earlier ones. */
export function regenerateParagraph(group: ParagraphTask, previous: string[], d: PipelineDeps): Promise<ParagraphResult> {
	return writeParagraph({ ...group, retry: true, avoid: previous.slice(-2) }, d);
}

// ---------- 3. all paragraphs of a note ----------

export const paragraphKey = (g: ParagraphTask): string =>
	`P\u0000${g.sig}\u0000${g.trail.join(">")}\u0000${g.math ? "m" : ""}${termsKey(g.terms)}\u0000${g.sources.map((s) => `${s.tag}:${s.depth}:${s.text}`).join("\u0001")}`;

const readCached = (raw: string | undefined): ParagraphResult | undefined => {
	if (!raw) return undefined;
	try {
		const j = JSON.parse(raw);
		return typeof j?.text === "string" && Array.isArray(j.flags) ? (j as ParagraphResult) : undefined;
	} catch {
		return undefined;
	}
};

export interface Placed {
	group: ParagraphTask;
	text: string;
	flags?: Flag[];
}

/** Replaces each group's bullets by its paragraph (at the place of the first bullet); bullets in between come right after it. */
export function placeParagraphs(nodes: Node[], placed: Placed[]): Node[] {
	const first = new Map<number, Placed>();
	const consumed = new Set<number>();
	const moved = new Set<number>();
	for (const p of placed) {
		first.set(p.group.members[0], p);
		p.group.members.forEach((i) => consumed.add(i));
		p.group.passthrough.forEach((i) => moved.add(i));
	}
	const out: Node[] = [];
	nodes.forEach((n, i) => {
		const p = first.get(i);
		if (p) {
			out.push({ t: "paragraph", text: p.text, format: p.group.format, sources: p.group.members.map((m) => nodes[m] as BulletNode), ...(p.flags?.length ? { flags: p.flags } : {}) });
			for (const k of p.group.passthrough) out.push(nodes[k]);
		} else if (!consumed.has(i) && !moved.has(i)) out.push(n);
	});
	return out;
}

/**
 * Runs the pipeline over all paragraph groups of a note (like rewriteNodes does for bullets: parallel workers, cache, hooks for
 * the activity center, give up after repeated failures). Returns the note with the accepted paragraphs placed.
 */
export async function rewriteParagraphs(
	nodes: Node[],
	chat: Chat,
	o: RewriteOptions,
	settings: ParagraphSettings,
	cache: Cache = new Map(),
	hooks?: RewriteHooks,
	model = ""
): Promise<{ nodes: Node[]; stats: RewriteStats }> {
	const items = planParagraphs(nodes, o, settings, model);
	const stats: RewriteStats = { total: items.length, rewritten: 0, kept: 0, failed: 0, cached: 0 };
	const placed: Placed[] = [];
	let next = 0;
	let streak = 0;
	let firstError: unknown;
	hooks?.planned?.(items);

	const worker = async () => {
		while (next < items.length && streak < MAX_FAILURES_IN_A_ROW && !hooks?.stopped?.()) {
			const { index, group } = items[next++];
			if (!group) continue;
			if (hooks?.skip?.(index)) {
				stats.kept++;
				continue;
			}
			hooks?.started?.(index);
			const started = Date.now();
			const key = paragraphKey(group);
			let cached = true;
			try {
				let result = readCached(cache.get(key));
				if (result) stats.cached++;
				else {
					cached = false;
					result = await writeParagraph(group, { chat, settings, onStage: (stage) => hooks?.stage?.(index, stage) });
					if (!result.rejected) cache.set(key, JSON.stringify(result)); // a rejection is worth another try next time
				}
				streak = 0;
				const ms = Date.now() - started;
				if (result.rejected || !result.text) {
					stats.kept++;
					hooks?.finished?.(index, { state: "kept", ms, cached, flags: result.flags, calls: result.calls });
				} else {
					stats.rewritten++;
					placed.push({ group, text: result.text, flags: result.flags });
					hooks?.finished?.(index, { state: "done", text: result.text, ms, cached, flags: result.flags, calls: result.calls });
				}
			} catch (e: any) {
				stats.failed++;
				streak++;
				firstError ??= e;
				hooks?.finished?.(index, { state: "failed", ms: Date.now() - started, cached: false, error: e?.message ?? String(e) });
			}
		}
	};
	await Promise.all(Array.from({ length: Math.min(o.concurrency, items.length) }, worker));
	if (streak >= MAX_FAILURES_IN_A_ROW) throw firstError;
	return { nodes: placeParagraphs(nodes, placed), stats };
}
