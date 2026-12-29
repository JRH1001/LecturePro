# Lecture Pro

Turn your Zotero highlights into a ready-made lecture summary in Obsidian – structured like hand-written notes, with clean LaTeX formulas and quiet source references. The core is purely algorithmic; **AI is optional** (local or cloud), and every AI result is checked against your own bullets.


Works best with [Zotflow-lecture](https://github.com/JRH1001/zotflow-lecture) for a stable preset.

🇩🇪 [Deutsche Version](README.de.md) · The interface and the generated notes come in **English and German** (setting “Language”, default: same as Obsidian).

## Features

**From highlights to notes**
- **Colors are roles.** Highlights carry structure (title, headings 1–4), underlines carry content (fact, bold, definition, example, open question); sticky notes take digressions, rectangles take images. Every color can get every role.
- **Notes like hand-written ones.** A foldable outline (`- ## Heading`, content indented below); a bullet list inside one highlight is split into real bullets; text that PDFs capture twice is cleaned up; images are cropped from the PDF; Zotero tags and a source footer are added. Existing notes are never overwritten.
- **Flexible export.** Everything, a page range, or ticked sections (from title highlights or the PDF's table of contents) – one note per section. See [Export dialog](#export-dialog).
- **Local or web Zotero.** Desktop (local API) or tablet/phone (web API, WebDAV for images). Keys are kept in Obsidian's SecretStorage.

**Formulas and references**
- **[Formulas as LaTeX](#formulas-as-latex).** `x^{1-p}`, `\sum`, `x²`, `∑ x_i`, `E = mc^2` become clean `$…$` automatically (rule based, instant); an optional AI step handles what rules cannot decide; own terms such as `integral => \int` extend the recognition.
- **[Quiet source references](#source-references).** A footnote, a small superscript page number or a hidden comment instead of a visible “p. 3” – or make the heading itself the link.

**Optional AI** (off by default; local with Ollama or a local T5 server, or a cloud/own server)
- **[Per bullet](#per-bullet-default-mode).** A fragment you marked in the middle of a sentence becomes a compact, standalone bullet.
- **[Per section](#section-mode-bullets-or-paragraphs).** The bullets under a heading are combined into **one structured bullet list** (or continuous text): grouped, merged, logically ordered. Plan → write → verify → revise, three quality levels, optional model thinking.
- **No hallucinated notes.** Numbers, formulas and abbreviations must survive; invented numbers reject a result; unbacked sentences and dropped bullets are flagged; if anything looks wrong your original stays, and the source bullets can be kept in a folded callout.
- **[Activity center](#activity-center).** Live progress with elapsed time and time left, results listed as they arrive and **editable by hand while the rest still runs**, stop / minimize, history, side-by-side review with the changes marked.
- **[Providers and models](#providers-and-models).** Ollama, Hugging Face, OpenAI-compatible servers (LM Studio, llama.cpp, vLLM), local T5; tuned profiles for Qwen 3 / 3.5 and Gemma 4.

**Also**
- English and German interface and notes · fast image export · tests that run without Obsidian.

## Quick start
1. [Install](#installation) the plugin, enter your Zotero connection and click **Test connection**.
2. In the Zotero reader mark while you listen: **underline** facts (Alt+2, color 1), **highlight** slide titles (Alt+1, colors 1–4). See [Workflow](#workflow-during-the-lecture).
3. Afterwards: ribbon icon 🎓 or command **Import lecture from Zotero** → Enter.
4. Optional: in the export dialog (*Advanced*) switch on *AI rewriting* and choose *Per bullet* or *Per section*.

## Installation
1. Download `main.js` and `manifest.json` from the [latest release](../../releases/latest) into a new folder `<vault>/.obsidian/plugins/lecture-pro/` (or install with [BRAT](https://github.com/TfTHacker/obsidian42-brat) using this repository, or build from source, see Development).
2. Obsidian: Settings → Community plugins → enable *Lecture Pro*.
3. Pick a language (Settings → Lecture Pro → Language; “Automatic” follows Obsidian). It also applies to the generated notes (“Ex.:” / “Bsp.:”, source footer, date format) and to the default tags/folder on first start.
4. Connection (plugin settings), then always click **“Test connection”**:
   - **Zotflow reader / phone / tablet:** mode **Web**. Just paste a read-only API key (zotero.org/settings/keys) – the test fills in the user ID automatically.
   - **Zotero files on WebDAV:** additionally enter the WebDAV URL (as in Zotero, without `/zotero`), user and password. Needed for images in web mode; the test checks the file of your latest lecture on the server.
   - **Zotero reader on desktop:** mode **Local**; in Zotero go to Settings → Advanced and enable “Allow other applications on this computer to communicate with Zotero”. Images are read from disk (WebDAV does not matter).
   - API key and WebDAV password are stored in Obsidian’s SecretStorage (per device, not in the vault/data.json) – enter them again on a second device.

## Colors: highlights = structure, underlines = content
Filled highlights quickly cover a page; underlines keep it readable. So the two tools carry different meanings. Zotero keeps a separate color palette per tool, and the same digits (**1–8**) switch the color in both. Everything is changeable per tool in the settings, and any color can get any role (e.g. an underline color as a heading).

**Highlights (Alt+1) – structure**
| Key | Color | Role |
|---|---|---|
| 1 | Yellow | Heading 1 |
| 2 | Red | Heading 2 |
| 3 | Green | Heading 3 |
| 4 | Blue | Heading 4 |
| 5 | Purple | Fact (fallback) |
| 6 | Magenta | Example (fallback) |
| 7 | Orange | **Title (h0)** = main topic: names the note (no heading in the text). Several titles in one PDF (book) → **selectable** in the export dialog under “Sections” |
| 8 | Gray | ignored |

**Underlines (Alt+2) – content**
| Key | Color | Role |
|---|---|---|
| 1 | Yellow | **Fact** → bullet (default) |
| 2 | Red | **Bold** → `**important**` |
| 3 | Green | **Example** → bullet with “**Ex.:**” |
| 4 | Blue | **Definition** → bullet with “**Def.:**” |
| 5 | Purple | **Open question** → checkbox task `- [ ] **Question:** …` (collect them with Obsidian search or the Tasks plugin) |
| 6, 7 | Magenta, Orange | Fact |
| 8 | Gray | ignored |

## Workflow during the lecture
1. **Alt+2** → underline tool, **1** → yellow. From now on just underline facts – the PDF stays readable.
2. Bold / example / definition / open question: key **2 / 3 / 4 / 5**, underline, key **1** back to yellow.
3. New slide/topic: **Alt+1** (highlight tool), key **1–4** for the heading level, mark the slide title, **Alt+2** back to underlining. Tip: highlight the slide titles *before* the lecture, then you never leave the underline tool.
4. The professor says something extra: click the annotation → add a comment.
5. Digression: **Alt+3** (sticky note) at the spot. Line 1 `!Heading`, then one `- point` per line.
6. Image: **Alt+5** (rectangle) around the region; comment = caption (any color).

*The shortcuts come from the source code of the Zotero reader (Zotflow fork) and should be double-checked in the reader – in particular whether each tool remembers its own color when you switch back. On a tablet you tap the colors in the toolbar.*

After the lecture: ribbon icon 🎓 or command **“Import lecture from Zotero”** → Enter (the most recently edited PDF is on top). The note is newly created; existing notes are **never overwritten**.

## Export dialog
After picking the lecture a dialog appears. **Enter = create right away** (one note with all annotations). Below, collapsed, **“Advanced”**. The **scope** decides what is created:

| Scope | Result |
|---|---|
| **Everything** | one note. Name = the only title highlight (key 7), otherwise the PDF name |
| **Pages** | one note from PDF page numbers, e.g. `1-5, 8, 12-` (“12-” = to the end) |
| **Sections** | **you tick** which sections to export – one note per section, file name = section title |

**Sections** come either from the **title highlights** (key 7; content before the first title = “… (Preamble)”) or from the **table of contents of the PDF** (bookmarks; level selectable, the PDF is loaded for this). Nothing is preselected unless only one section has content. For **one combined note from several chapters** use “Pages”.

More options (remembered as defaults): include images · **image resolution** (Low 144 dpi · Standard 216 dpi · High 288 dpi · Very high 432 dpi; oversized crops are limited automatically) · **source references** (see [Source references](#source-references)) · source footer · use Zotero tags · target folder · open note.

## Source references
The proof that a statement comes from page N of the PDF (a link that makes Zotero open that page) should not clutter the note. Two settings: *Page links* decides **where** (none / on headings / on every bullet; a section-mode result gets one reference for all its pages) and *Look of the references* decides **how**:
- **Footnote** (default): only a small superscript number behind the text. The link sits in the footnote, which Obsidian shows on hover and collects at the end of the note (one footnote per page, shared by all bullets of that page).
- **Small superscript page number:** the page number itself is the link, small and raised.
- **Hidden:** an Obsidian comment (`%%…%%`): invisible in reading view and live preview, there as proof in the source (not clickable).
- **Visible:** “p. 3” as a link behind the text, as before.

*Heading itself as link* additionally makes the heading text the link, so nothing extra stands behind headings at all (it replaces the chosen look for headings only).

## Formulas as LaTeX
No time to type perfect LaTeX during a lecture? Type it sloppily (or not at all) and let the plugin clean it up. Both steps run on export, in the highlights, comments and notes:

1. **Rule based, instant, no AI** (on by default, “Format formulas as LaTeX automatically”): recognizes `x^{1-p}`, `\sum_{i=1}^{n} x_i`, `E = mc^2`, `p<1`, `x_i`, `(a+b)^2 = a^2 + 2ab + b^2` as well as PDF leftovers like `x²`, `σ²`, `∑`, `≤`, `√` and writes them as `$…$`. Unicode symbols and Greek letters become LaTeX commands, spelled-out `alpha` inside a formula becomes `\alpha`, `%` becomes `\%` (it would start a MathJax comment). Prose, `snake_case`, code, links and anything already in `$…$` are left alone; running it twice changes nothing.
2. **AI for the rest** (on by default, “Format remaining formulas with AI”, needs a chat model such as Ollama / Hugging Face / OpenAI-compatible – not T5): passages that still contain formula-like content afterwards (`alpha <= 1`, `sum x_i`, `U = R I`, formulas torn apart by the PDF such as `x 1−p`) go to the model with the instruction to **only change the notation**. This also works when “AI rewriting” is off, and covers every kind of passage (open questions, short comments, …). If nothing is left over, no model is called.

**Your own terms** (Settings → Lecture Pro → Formulas): one entry per line, either `term` or `term => \latex`, e.g. `integral => \int`, `int => \int`, `lim => \lim`, `dx`. Case does not matter, one word per term, `#` starts a comment. With a LaTeX target the term is replaced inside recognized formulas (`int_0^1 f(x) dx` → `$\int_0^1 f(x) dx$`) and the AI may write it that way (`integral` = `int` = `\int` = `∫` for the safety net). A term without target is a hint: passages containing it go to the AI, and inside a formula it stays as typed. A term alone in prose is never turned into a formula by the rules.

**Safety net:** the answer is only used if, after ignoring the notation (`x²` = `x^{2}`, `∑` = `\sum`, `1/n` = `\frac{1}{n}`), the words, letters and numbers are identical, the `$` are balanced and no `$$` block or `\( \)` appears. Otherwise the original is kept. The review dialog shows the changes like any other AI change.

## AI (optional)
Everything in this chapter is **off by default**. Switch it on per export under *Advanced → AI rewriting*; the model is configured under Settings → Lecture Pro → AI rewriting. There are two ways to use a model:

| Mode | What it does | Good for |
|---|---|---|
| **Per bullet** (default) | rewrites every fact/example on its own, so that a fragment becomes a standalone bullet | quick clean-up; small or fast models |
| **Per section** | combines the bullets under a heading into a structured bullet list or continuous text | finished, readable notes; chat models |

Both follow the same principle: **the model only gets your own text, its answer is checked against it, and whatever looks wrong is dropped in favor of your original.** The AI step for formulas (see [Formulas as LaTeX](#formulas-as-latex)) is independent of both and also works when AI rewriting is off.

### Per bullet (default mode)
On export, each highlighted **fact and example** can be rewritten on its own, so that a fragment you marked in the middle of a sentence becomes grammatical and understandable without the PDF.

**Which style? (analysis of the four German note-taking styles)**

| Style | Verdict |
|---|---|
| Telegram style (only content words) | **not offered** – drops too much; relations (“causes”, “is limited by”) become ambiguous |
| Nominal style (nouns instead of verbs) | used for **headings** – ideal for titles, but hides the relation in facts |
| Elliptical + block style (drop what the reader can restore, keep the key verb/relation) | **default for facts and examples** (“Bullet”) – compact, still correct and standalone |
| Complete sentence | optional (“Full sentence”) – safest for standalone reading, but longest |

**What gets rewritten:** facts and examples by default; headings (nominal style), comments/image captions and sticky-note lines can be added in the settings. Passages shorter than N words (default 3) are skipped.

### Section mode: bullets or paragraphs
Instead of rewriting every bullet on its own, the **section mode** combines the marked bullets of each section into **one structured piece of notes** – only from your bullets. Choose *Rewriting mode → Per section* in the export dialog or in the settings (needs a chat model: Ollama, Hugging Face, OpenAI-compatible; not T5). The **output form** decides what comes out:

- **Structured bullets (default):** the notes stay a bullet list, but a cleaned-up one: what belongs together becomes one top-level bullet with sub-bullets (details, conditions, examples, your own remarks, up to three levels), duplicates are merged, the order is logical (definition → properties → example → consequence), defined terms are **bold**, the wording is compact and telegram-like instead of full sentences. In the note they are ordinary outline bullets, so folding and navigation work as usual.
- **Continuous text:** connected paragraphs (two to five sentences each, short lists where three or more parallel items occur).

Everything below (grouping, pipeline, checks, activity center) works the same for both forms.

**Which bullets become one paragraph:** a heading or an image ends a group; a long section is cut into groups of at most *N bullets* (setting, default 8, preferably at a page change; nested comments always stay with their bullet). The “what to rewrite” switches decide which bullets are included; open questions and excluded kinds stay as bullets, directly after the paragraph. Tiny groups are left alone.

**What happens per paragraph (several model calls):**
1. **Plan** – the model decides how the bullets are grouped and ordered (e.g. definition → property → example) and whether a short list fits; it must use every bullet.
2. **Write** – the bullet list (or text) with the lines' roles in mind: defined terms in **bold**, examples introduced as examples, your own comments marked as remarks, formulas as `$…$`, no invented causes, same language as the bullets.
3. **Verify** – a second call judges every sentence against the bullets (“supported / partly / not”) and lists bullets that are missing.
4. **Revise** – if something was found, the model gets the exact list of problems and rewrites; the best version of all rounds is kept.

**Quality** sets how much of this runs: *Fast* (write, one correction if the checks find something; 1–2 calls), *Balanced* (all four steps, one revision; 3–5 calls), *Thorough* (up to two revisions; 3–7 calls). **Thinking** additionally switches on the model's own reasoning where it has one (Qwen 3.x, Gemma 4, gpt-oss, DeepSeek-R1 …; much slower); without it the pipeline itself does the “thinking”. If a model rejects the thinking flag or spends its whole budget on thinking, the plugin falls back to a normal call.

**Hallucination checks.** Besides the verifier, every text goes through rule based checks without a model: a number that is not in the bullets or a text that mostly consists of new words **rejects the paragraph** (your bullets stay as they are); a changed formula, a sentence made of unbacked words, a dropped bullet (or a dropped number/formula) and a text much longer than the bullets are reported as **warnings** next to the result in the activity center and trigger a revision. Nothing is silently invented or lost: with *Keep the source bullets* (default) every paragraph is followed by a folded callout with the original bullets.

**In the activity center** each group (paragraph or bullet list) is a row: source bullets on the left, the text on the right, the current step (planning / writing / verifying / revising), the number of model calls and the findings as ⚠ lines. You can edit a paragraph by hand (Ctrl/Cmd+Enter saves, Enter writes a line break), switch it off (the bullets stay) or **write it again** (a clearly different version; the last two versions are given to the model). Section mode always runs in the activity center.

### Activity center
On by default (“Activity center while the AI works” in the export dialog). The dialog opens as soon as the AI starts and shows what is going on – the phase (e.g. “Starting the local server …”), a progress bar, **elapsed time, average time per passage, estimated time left**, the counts (rewritten / unchanged / failed / by hand) and the model. All passages that go to the model are listed up front and fill with their **results as soon as they are ready**. You can **edit any passage by hand right away** while the rest is still running – a passage you wrote yourself is no longer given to the model, and your wording is never overwritten. Buttons: *Stop* (running passages finish, the rest stays as it was), *Minimize* (a notice shows the progress; click it, or use the command **Open activity center**, to come back), *Stop and save*. The command also lists the **recent activity** of this session (note, outcome, duration, counts). Without a review at the end (“Review AI changes before saving” off) the dialog closes by itself when the AI is done, and your hand edits are saved; if the AI cannot be reached it says why, and you can still save the originals plus your edits. Switch the center off to get a plain progress notice and the review only after the AI is done.

### Review before saving
On by default. When the AI is done, the activity center (or, with the center off, a dialog) shows **the original on the left and the AI version on the right, with the changes marked** (removed words struck through on the left, added words highlighted on the right). Per passage you can **use** it, **edit** it by hand, or have it **rewritten again** (a new wording, never a repeat of an earlier one). Buttons: *Save note*, *Use originals* (discard the AI result) and *Cancel*. Your decisions are remembered for the session, so a re-export proposes your final wording. Switch it off in the export dialog (“Review AI changes before saving”) to save the AI result directly.

### Safety net
In per bullet mode the model gets one passage at a time (plus the nearest heading as context) with (nearly) deterministic sampling. The answer is only used if numbers, formulas, symbols and ALL-CAPS abbreviations of the original survive, no new numbers appear, and it is not a refusal, an echo of the prompt or absurdly long – otherwise the **original text is kept**. If the provider is unreachable, the note is exported with the originals. Optionally keep the original as a hidden `%%comment%%`. “Test model” in the settings rewrites a sample sentence. Results are cached for the session, so re-exports are instant.

### Providers and models
**Providers** (choose under *Provider*; the model is selectable, “Choose” lists what the server offers):
- **Ollama (local)** – recommended; everything stays on your computer. Tuned for **Qwen 3.5 35B-A3B** (`qwen3.5:35b-a3b`: fast because only about 3B parameters are active per token, but the whole model must fit in memory) and **Gemma 4** (`gemma4:12b`, `gemma4:26b`, `gemma4:e4b`, `gemma4:31b`) – see “Model profiles”. Pick one under *Model preset*, then run `ollama pull <name>` once.
- **Hugging Face (Inference Providers)** – OpenAI-compatible chat router (`router.huggingface.co/v1`), needs a token with the “Make calls to Inference Providers” permission. The highlighted text is sent to Hugging Face.
- **OpenAI-compatible server** – LM Studio, llama.cpp server, vLLM, …
- **T5 (local, Python server)** – see below; runs T5-family models fully on your computer.
- **T5 / text-to-text endpoint (experimental)** – posts `{"inputs": …}` to an endpoint URL (`{model}` is replaced), e.g. your own Hugging Face Inference Endpoint. Honest note: the free HF router usually no longer serves T5, I could not confirm T5 in Ollama, and Flan-T5 is weak for German and tends to copy the prompt – instruction-tuned chat models are the better choice for this task.

#### Local models by hardware
Pick under *Model preset*, then pull once with `ollama pull <model>`. Needs a current Ollama (0.17.1 or newer).

| RAM | Preset / model | Download | German summarization¹ | German reading¹ | Made-up content² |
|---|---|---|---|---|---|
| 4 GB | `qwen3.5:2b-q4_K_M` | 1.9 GB | 31.7 | 57.5 | not tested |
| 4 GB | `granite4:micro` | 2.1 GB | **36.1** | 54.3 | not tested |
| 8 GB | `qwen3:4b-instruct-2507-q4_K_M` | 2.5 GB | not tested | 55.4 | not tested³ |
| 8 GB | `qwen3.5:4b` | 3.4 GB | see⁴ | see⁴ | not tested |
| 16 GB | `qwen3:8b` | 5.2 GB | 34.5 | 55.4 | 4.8 % |
| 16 GB | `gemma3:12b` | 8.1 GB | 34.4 | 54.8 | **4.4 %** |
| 32 GB | `mistral-small3.2:24b` | 15 GB | 36.0 | **64.9** | not tested³ |

¹ [EuroEval](https://euroeval.com) German, snapshot of April 2026: chrF3++ on MLSUM-de and F1 on GermanQuAD, higher is better. Measured on the original weights, not on Ollama's 4-bit builds. The summary score measures closeness to a reference text, not faithfulness.
² [Vectara hallucination leaderboard](https://github.com/vectara/hallucination-leaderboard), 30 November 2026, English summaries, lower is better.
³ Related versions were tested: the first Qwen 3 4B 5.7 %, Mistral Small 2501 5.1 %.
⁴ EuroEval ran Qwen 3.5 4B with thinking **on**; the plugin turns it off, so those scores do not apply.

**Where to start:** 4 GB: Granite 4 Micro. 8 GB: Qwen 3 4B Instruct, then compare with Qwen 3.5 4B. 16 GB: Gemma 3 12B. 32 GB: Mistral Small 3.2. None of these was measured on German lecture notes, so check on your own: `OLLAMA_MODEL=granite4:micro npm run compare`, then read `bench/out/`.

On weak hardware use **Per bullet** mode and set *Parallel requests* to 1. Do not use the plain `qwen3:4b` tag: it always thinks, so rewrites can come back empty.

**Sampling per family** (first attempt / "write it again"): Qwen 0.3 / 0.7, Gemma 0.3 / 1.0, Granite 0 / 0.5, Mistral Small 0.15 / 0.5. All use a 4096-token context per bullet.

#### Local T5 (own computer, no cloud)
Provider **“T5 (local, Python server)”** runs a T5-family model on your computer. The plugin ships a small server (`t5_server.py`, listens on `127.0.0.1` only) and starts it for you (desktop app only).

1. Install Python 3 and, once, the packages: `python -m pip install transformers torch sentencepiece`
2. Settings → Lecture Pro → AI rewriting → Provider **T5 (local, Python server)**, pick a model (default `google/flan-t5-base`; better: `google/flan-t5-large`; multilingual: `bigscience/mt0-large`; or a local folder with your own fine-tuned T5).
3. **Check the Python setup** (tells you which package is missing), then **Test model**. The first start downloads the model once (flan-t5-base ≈ 1 GB, large ≈ 3 GB) – a progress message shows the time.
4. With “Start the server automatically” (default) the server starts on the first export with AI rewriting and stops when Obsidian closes; otherwise use Start/Stop in the settings.

Everything stays on your computer; no text is sent anywhere. If the server cannot start (missing package, port in use, model not found), the message says why and the note is exported with the original text. Honest note on quality: Flan-T5 follows instructions but is clearly weaker than modern chat models, especially for German – try `bigscience/mt0-large` or an Ollama model if the results disappoint. The guards (numbers, formulas, abbreviations) apply to every provider.

**Model profiles (Qwen 3 / 3.5, Gemma 4):** the model name is recognized automatically (override under *Model profile*) and the requests are tuned for that family:
- **Thinking off** for Qwen 3 / 3.5, which think by default (Ollama `think: false`; for OpenAI-compatible servers `chat_template_kwargs.enable_thinking = false`, and if a server rejects such fields the request is repeated plainly with a larger token budget). Gemma 4 thinks only on request, nothing to switch off.
- **Sampling:** the first attempt is nearly deterministic (temperature 0.3; it is cached and compared in the review), “Rewrite again” uses the vendors’ own recommendations – Qwen temperature 0.7 / top_p 0.8 / top_k 20, Gemma 4 temperature 1.0 / top_p 0.95 / top_k 64. The recommended presence penalty for Qwen is deliberately left out: for a 15-word rewrite it would push the model away from reusing the passage’s own terms.
- **Ollama:** a small fixed context (4096 tokens; large defaults waste memory and a changed context reloads the model) and the model stays loaded for 30 minutes (loading a 20 GB model per passage would be absurd).
- Answers wrapped in markdown (`**…**`) are unwrapped. All other models are sent exactly as before.

## Settings reference
**Export dialog** (the options under *Advanced* are remembered as defaults):

| Option | Default | Effect |
|---|---|---|
| Include images | on | crop rectangle annotations from the PDF |
| Image resolution | Standard (216 dpi) | Low 144 · Standard 216 · High 288 · Very high 432 dpi |
| Split bullet lists | on | one highlight over several bullets → real bullets |
| Page links | none | where [source references](#source-references) go: none / on headings / on every bullet |
| Look of the references | Footnote | footnote · small superscript · hidden · visible |
| Heading itself as link | off | heading text is the link, nothing extra behind it |
| Source footer | on | link to the PDF, date, page range |
| Use Zotero tags | on | the PDF's Zotero tags become `#tags` |
| Target folder | language dependent | where notes are created |
| Open note after creating | on | |
| Format formulas as LaTeX automatically | on | rule based, no AI |
| Format remaining formulas with AI | on | needs a chat model; works without AI rewriting |
| AI rewriting | off | master switch for rewriting |
| Rewriting mode | Per bullet | Per bullet / Per section |
| Output form | Structured bullets | section mode only: structured bullets / continuous text |
| AI rewriting style | Bullet | per bullet mode: Bullet / Full sentence |
| Review AI changes before saving | on | wait for your decision in the activity center |
| Activity center while the AI works | on | live progress and editable results |

**Settings → Lecture Pro:**

| Section | What you set |
|---|---|
| Language | Automatic (follows Obsidian) / Deutsch / English – also for the generated notes |
| Zotero connection | mode Local / Web, API key, user ID, WebDAV URL/user/password, **Test connection** |
| Defaults | default tags, target folder |
| AI rewriting (optional) | provider (default Ollama), server URL, token/API key, model, model preset, model profile · **rewriting mode**, **output form**, **quality** (default Balanced), **thinking** (off), **bullets per group** (8), **keep source bullets** (on) · what gets rewritten (facts and examples on; headings, comments, notes off), minimum length (3 words), parallel requests (2), keep original as hidden comment (off), **Test model** · for local T5: Python path, automatic start, setup check |
| Formulas | own terms and notation (`integral => \int`) |
| Colors | one table for highlights, one for underlines (roles: title, heading 1–4, fact, bold, definition, example, open question, ignore) |

## Commands
- **Import lecture from Zotero** (also the ribbon icon 🎓) – opens the lecture picker and the export dialog.
- **Open activity center** – brings back a minimized run, or shows the recent activity of this session.

## Privacy
- AI is **off by default**. Without it, nothing leaves your computer except the requests to your own Zotero (local API, or the Zotero web API / WebDAV you configured).
- **Ollama** and **local T5** run on your computer; no text is sent anywhere else.
- **Hugging Face** and **OpenAI-compatible servers** that are not on your machine receive the text they are asked to process: per bullet, the marked passage and its nearest heading; in section mode, the bullets of a section with the heading trail (more text per request, several requests per group).
- The plugin makes network requests only through the Zotero connection and the model server you set up. API keys and the WebDAV password are stored in Obsidian's SecretStorage, per device – not in the vault and not in `data.json`.

## Output format (like hand-written notes)
`# Heading 1` is a real heading. Levels 2–4 are **indented list headings** (`- ## …`, `\t- ### …`, `\t\t- #### …`), and the content is indented one step below – so everything can be folded in Obsidian.

## Rules
- Order = position in the PDF, not the time of highlighting.
- Sticky note `!Heading` = new heading one level below the current one; everything after it goes under it until the next heading.
- Sticky note lines: `- ` at the start of a line = bullet (indentation = sub-bullet); `->` and other symbols stay plain text; plain lines become bullets as well.
- Text-box annotations behave like sticky notes.
- One highlight/underline over **several bullet points** is split into separate bullets: the text before the first bullet becomes the parent, the items are nested under it (a selection that starts with a bullet gives sibling bullets). Text that PDFs capture twice or cut off at the edges (“A B C … A B C.”, “… Messverfahren gnetische Messverfahren”, “Doppler-basierte • Doppler-basierte Messverfahren”) is cleaned up. “•”, “●”, “▪”, “➢” and the Symbol/Wingdings bullets are recognized; hyphens, dashes and “·” are not (formulas!). Switch it off in the export dialog (“Split bullet lists”). Limits: a selection that starts in the middle of a word keeps its stub (“gt den …”), and a lead-in is only nested if it comes first in the selection.
- Settings → Colors: one table for highlights, one for underlines (roles: title, heading 1–4, fact, bold, definition, example, open question, ignore). Old settings are migrated; an untouched old table becomes the new defaults.
- Images are cropped from the PDF (attachment folder follows your Obsidian settings).
- At the end: link to the PDF in Zotero, date of the first highlight, page range. The PDF’s Zotero tags become `#tags`.

## Development
`npm ci && npm test && npm run build`; `npm run bench` times the CPU-heavy parts and image crops (details: [CONTRIBUTING.md](CONTRIBUTING.md), changes: [CHANGELOG.md](CHANGELOG.md)). License: MIT.

```
.github/            CI (tests + build on every push), release workflow, issue/PR templates
src/                plugin source (TypeScript); src/ai/ = optional AI part
test/               tests, run without Obsidian; test/fixtures/ = real PDFs and mock servers
bench/              `npm run bench`: timings for before/after a performance change
tools/              t5_server.py, the optional local T5 server (bundled into main.js)
manifest.json       plugin metadata; versions.json maps plugin version -> minimum Obsidian version
esbuild.config.mjs  bundler (npm run dev = watch, npm run build = production)
version-bump.mjs    keeps package.json, manifest.json and versions.json in sync (npm version ...)
```

Releases: `npm version patch && git push --follow-tags` – the Release workflow builds and attaches `main.js` + `manifest.json`.

| File | Purpose |
|---|---|
| `core.ts` | Settings, color roles, annotations → note (Markdown) |
| `sections.ts` | Pages, chapters, title highlights, section selection |
| `i18n.ts` | Texts in German/English (interface and notes) |
| `ai/` | Optional AI rewriting: `profiles.ts` (Qwen/Gemma tuning), `prompts.ts` (styles, output guards), `rewrite.ts` (batch logic, cache), `providers.ts` (Ollama, Hugging Face, OpenAI-compatible, T5), `types.ts` |
| `math.ts` | Formula detection: rule based `latexify()`, plus the notation-insensitive comparison that guards the AI output |
| `ai/local-t5.ts`, `tools/t5_server.py` | Local T5: process manager and the bundled Python server |
| `diff.ts`, `ai/review.ts` | Review before saving: word diff, apply/“write again” logic |
| `ai/paragraphs.ts`, `ai/paragraph-prompts.ts`, `ai/paragraph-types.ts` | Paragraph mode: grouping, the plan → write → verify → revise pipeline, prompts and answer parsing, settings |
| `ai/ground.ts`, `ai/lexicon.ts` | Rule based fidelity checks (invented numbers/formulas, unbacked sentences, dropped bullets) and their word lists |
| `activity.ts`, `activity-modal.ts`, `ai/live.ts` | Activity center: run model (rows, time, ETA, hand edits), the dialog with minimize and history, and the live orchestration of the AI step |
| `crop.ts` | Render an image crop (resolution, pixel cap) |
| `outline.ts`, `zip.ts` | PDF table of contents, unzip WebDAV archives |
| `zotero.ts` | Zotero access (local/web/WebDAV), connection test |
| `pdf.ts` | Open a PDF (Obsidian’s pdf.js) |
| `exporter.ts` | Write notes and images into the vault |
| `modals.ts`, `settings-tab.ts`, `main.ts` | UI and plugin flow |

Tests (`test/`) run without Obsidian, including against real PDFs (bookmarks, image crop) and mock servers for the model backends. A test ensures both languages are complete and no text is hard-coded. To add a language, extend the tables in `i18n.ts`.
