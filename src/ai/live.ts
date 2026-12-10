// The AI step as a live run (activity center): the dialog opens right away, results appear as they arrive and can be edited
// by hand at once. Pure orchestration: the dialog (`show`) and the model (`generate`) are injected.
import { ActivityRun, applyRun } from "../activity";
import { Node } from "../core";
import { regenerateParagraph, rewriteParagraphs } from "./paragraphs";
import { ParagraphSettings } from "./paragraph-types";
import type { Chat } from "./providers";
import { ExportCancelled, ReviewOutcome, ReviewRequest, regenerate, rememberDecisions } from "./review";
import { Cache, Generate, RewriteOptions, rewriteNodes } from "./rewrite";

export interface LiveDeps {
	generate: Generate;
	options: RewriteOptions;
	cache: Cache;
	/** Runs before the first request, e.g. starts the local T5 server. */
	prepare?: (onStatus: (message: string) => void) => Promise<void>;
	/**
	 * Shows the activity center for this run. Resolves when the user decides (save / use originals / cancel) or,
	 * if no confirmation is wanted, when the run is complete. Must wait for `run.idle()` before it resolves.
	 */
	show: (run: ActivityRun, regenerate: ReviewRequest["regenerate"]) => Promise<ReviewOutcome>;
	info?: { model?: string };
	now?: () => number;
	/** Paragraph mode: the bullets of a section are written into paragraphs (several model calls each) instead of rewriting every bullet. */
	paragraphs?: { chat: Chat; settings: ParagraphSettings };
}

/** Returns the nodes to save; throws ExportCancelled if the user cancels. The AI's failure is not an error: the run shows it and the originals (plus manual edits) can still be saved. */
export async function liveRewrite(nodes: Node[], title: string, d: LiveDeps): Promise<Node[]> {
	const run = new ActivityRun(title, { model: d.info?.model, concurrency: d.options.concurrency }, d.now);
	const p = d.paragraphs;
	const decision = d.show(run, async (item, attempt, previous) => {
		if (!item.group || !p) return regenerate(item, d.generate, attempt, previous);
		const r = await regenerateParagraph(item.group, previous, { chat: p.chat, settings: p.settings });
		return r.rejected || !r.text || previous.includes(r.text) ? null : { text: r.text, flags: r.flags };
	});

	void (async () => {
		try {
			await d.prepare?.((message) => run.setStatus(message));
			if (run.stopped) return;
			run.setPhase("rewriting");
			if (p) await rewriteParagraphs(nodes, p.chat, d.options, p.settings, d.cache, run.hooks(), d.info?.model);
			else await rewriteNodes(nodes, d.generate, d.options, d.cache, undefined, run.hooks());
			run.complete();
		} catch (e: any) {
			run.fail(e?.message ?? String(e));
		}
	})();

	const outcome = await decision;
	run.stop(); // no more requests from here on (no-op when the run is over)
	if (outcome.action === "cancel") {
		run.close("cancelled");
		throw new ExportCancelled();
	}
	await run.idle(); // never save while the model still works on a passage
	const results = outcome.action === "save" ? outcome.results : run.rows.map((r) => ({ index: r.item.index, accepted: false, text: r.item.original }));
	rememberDecisions(d.cache, run.processed(), results);
	const out = applyRun(nodes, run.rows, results);
	run.close(outcome.action === "save" ? "saved" : "originals");
	return out;
}
