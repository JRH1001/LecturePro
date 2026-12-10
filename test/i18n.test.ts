import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DICTIONARIES, resolveLang, setLang } from "../src/i18n";
import { DEFAULT_ROLES, buildNodes, renderNote, toAnn } from "../src/core";
import { formatRanges, parsePageRange } from "../src/sections";

const placeholders = (s: string) => [...s.matchAll(/\{(\d+)\}/g)].map((m) => m[1]).sort().join(",");

test("both dictionaries have the same keys and the same placeholders", () => {
	const { de, en } = DICTIONARIES;
	assert.deepEqual(Object.keys(en).sort(), Object.keys(de).sort());
	for (const k of Object.keys(de) as (keyof typeof de)[]) {
		assert.equal(placeholders(en[k]), placeholders(de[k]), `placeholders differ for "${k}"`);
		assert.ok(en[k].trim() && de[k].trim(), `empty text for "${k}"`);
	}
});

test("resolveLang: auto follows Obsidian, German only for de*, else English; explicit choice wins", () => {
	assert.equal(resolveLang("auto", "de"), "de");
	assert.equal(resolveLang("auto", "de-AT"), "de");
	assert.equal(resolveLang("auto", "en-GB"), "en");
	assert.equal(resolveLang("auto", "fr"), "en");
	assert.equal(resolveLang("en", "de"), "en");
	assert.equal(resolveLang("de", "en"), "de");
});

test("English note: labels, ISO date, page labels", () => {
	setLang("en");
	const a = (type: string, color: string, idx: string, text: string, page: number) =>
		toAnn({
			key: idx, annotationType: type, annotationText: text, annotationColor: color, annotationSortIndex: idx,
			dateAdded: "2026-11-04T10:00:00Z", annotationPosition: JSON.stringify({ pageIndex: page, rects: [[0, 0, 1, 1]] }),
		});
	const color = (r: string) => Object.entries(DEFAULT_ROLES.highlight).find(([, v]) => v === r)![0];
	const b = buildNodes([a("highlight", color("h1"), "1", "Topic", 0), a("highlight", color("example"), "2", "An example", 2)], DEFAULT_ROLES);
	const md = renderNote(b, { tags: [], attachmentKey: "KEY", sourceLabel: "slides.pdf", pageLinks: "all" }, new Map());
	assert.match(md, /- \*\*Ex\.:\*\* An example \[p\. 3\]\(zotero:\/\/open-pdf\/library\/items\/KEY\?page=3\)/);
	assert.match(md, /\*\*Source:\*\* \[slides\.pdf\]\(zotero:\/\/open-pdf\/library\/items\/KEY\) · Lecture of 2026-11-0[34] · pp\. 1–3/);
	assert.equal(formatRanges(parsePageRange("1-5, 8, 12-")!), "pp. 1–5, 8, 12–end");
	assert.equal(formatRanges(parsePageRange("8")!), "p. 8");
	setLang("de");
	assert.equal(formatRanges(parsePageRange("8")!), "S. 8");
});

test("no hard-coded German left in src (everything goes through i18n.ts)", () => {
	const german = /[äöüÄÖÜß]|\b(Notiz|Notizen|Vorlesung|Markierung|Markierungen|Bitte|Keine|nicht|Seite|Seiten|Bild|Bilder|Quelle|Abschnitt|Einstellung|Einstellungen|Erstellen|Abbrechen|Fehler|Überschrift)\b/;
	// prompts.ts / paragraph-prompts.ts contain German few-shot examples, lexicon.ts German stop words, on purpose
	const files = [...readdirSync("src").map((f) => `src/${f}`), ...readdirSync("src/ai").map((f) => `src/ai/${f}`)].filter(
		(f) => f.endsWith(".ts") && !f.endsWith("i18n.ts") && !f.endsWith("prompts.ts") && !f.endsWith("lexicon.ts")
	);
	for (const f of files) {
		readFileSync(f, "utf8").split("\n").forEach((line, i) => {
			// "Deutsch" (language name in the language picker) is intentional and not in the pattern
			assert.ok(!german.test(line), `${f}:${i + 1}: ${line.trim()}`);
		});
	}
});
