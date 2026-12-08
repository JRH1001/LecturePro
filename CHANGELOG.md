# Changelog

All notable changes. Versions follow `manifest.json`; releases are tagged with the plain version number.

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
