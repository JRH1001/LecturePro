# Changelog

All notable changes. Versions follow `manifest.json`; releases are tagged with the plain version number.

## Unreleased
- **Presets for low-end hardware:** Qwen 3.5 4B (8 GB RAM) and Qwen 3.5 2B, 4-bit (4 GB RAM), with a model comparison in the README.
- More presets: Granite 4 Micro, Qwen 3 4B Instruct, Qwen 3 8B, Gemma 3 12B and Mistral Small 3.2, with German and faithfulness benchmarks in the README.
- New profiles for Granite 4 and Mistral Small 3; Gemma 3 models now use the Gemma profile (before: generic).
- Fix: Qwen requests to Ollama now send `presence_penalty: 0`. The Ollama library models set 1.5, which applied although the profile meant to leave it off.

## 0.18.0
- **Output form of the section mode: structured bullets (new default) or continuous text.** With bullets the notes stay a bullet list: what belongs together becomes one top-level bullet with sub-bullets (up to three levels), duplicates are merged, logical order, defined terms in bold, compact wording. Own plan, prompts and cleaning for the list form; the same fidelity checks and pipeline; in the note they are ordinary outline bullets. Hand edits keep their indentation.
- The mode is now called *Per section* (it was *Per paragraph*). New setting and dropdown in the export dialog: output form.

## 0.17.0
- **Paragraph mode.** Instead of rewriting every bullet on its own, the marked bullets of each section are written into continuous, structured text – only from the bullets. Per paragraph a pipeline of model calls: plan (grouping and order) → write → verify (sentence by sentence against the bullets) → revise with the exact list of problems; the best version wins. Quality levels *Fast / Balanced / Thorough* (1–2 / 3–5 / 3–7 calls); optional **thinking** (the model's own reasoning; falls back when unsupported or when the budget is used up).
- **Hallucination checks** without a model: invented numbers or a mostly new text reject the paragraph (the bullets stay); changed formulas, unbacked sentences, dropped bullets/numbers and bloated text are warnings shown in the activity center and trigger a revision.
- Output: each paragraph is a foldable list item, short lists become sub-items, the source bullets follow in a folded callout (switchable). Activity center rows for paragraphs show the step, call count and findings; hand edits keep their line breaks.
- New settings: rewriting mode, quality, thinking, bullets per group, keep sources (also a mode dropdown in the export dialog).
- Providers: a general chat call with thinking support (Ollama `think`, Qwen `enable_thinking`, `reasoning_effort`), larger context (8k) for paragraph prompts, the model's recommended sampling in thinking mode.
- Fixes found while testing: reasoning flags were never sent to models without extra sampling fields; list markers swallowed the blank line before a list.

## 0.16.1
Performance, measured with `npm run bench`:
- **Image export is about 2× faster or more** on pages with several images: crops of one page now share the opened page (before, pdf.js parsed the whole page again for every crop), different pages render in parallel (one at a time on mobile), and PNG encoding overlaps with the next crop. 12 crops on a heavy page: 3.1 s → 1.3 s (and the new time includes the PNG encoding).
- **Fewer AI requests:** if a server rejects `think` (Ollama) or the extra sampling fields (OpenAI-compatible), that is remembered for the rest of the run. Before, every passage cost a rejected request plus the retry.
- **Zotero:** annotation lists with more than 100 entries fetch the remaining pages in parallel (using `Total-Results`) instead of page after page; a local PDF is read asynchronously, so Obsidian does not freeze on big files.
- Fix: releasing the PDF after an export no longer throws on pdf.js versions without `destroy()` on the document (it could turn a finished export into an error message).
- The rule based text processing was already fast (about 50 ms for 4500 passages) and is unchanged.

## 0.16.0
- **Activity center.** The dialog opens as soon as the AI starts: phase, progress bar, elapsed time, average time per passage, estimated time left, counts and model. Results are listed as soon as they are ready and can be **edited by hand right away**; a passage written by hand is not sent to the model any more and is never overwritten. Stop, minimize (progress notice, click to reopen) and “Stop and save”. New command *Open activity center* with the recent activity of the session.
- The center is also the review at the end (replaces the separate review dialog); without a review it closes by itself and saves your hand edits. New export option “Activity center while the AI works” (off = progress notice and review after the AI is done, as before).

## 0.15.0
- Settings → Formulas: **own terms and notation** (one per line, `term` or `term => \latex`, e.g. `integral => \int`). With a LaTeX target the term is replaced inside recognized formulas and accepted as an equivalent notation by the AI guard; without a target it is a hint that sends the passage to the AI.

## 0.14.0
- **Formulas as LaTeX.** Rule based, instant, no AI: `x^{1-p}`, `\sum_{i=1}^{n} x_i`, `E = mc^2`, `p<1`, `x²`, `∑`, … are written as `$…$` (also unicode symbols, Greek letters, `%` → `\%`).
- AI step for the rest (`alpha <= 1`, `sum x_i`, formulas torn apart by the PDF), independent of AI rewriting. The AI may only change the notation; a notation-insensitive guard keeps the original otherwise.
- New export options: “Format formulas as LaTeX automatically”, “Format remaining formulas with AI”.

## 0.13.0 and earlier
Not recorded here, see the git history.
