import { test } from "node:test";
import assert from "node:assert/strict";
import { diffWords } from "../src/diff";

const join = (segs: { text: string }[]) => segs.map((s) => s.text).join("");

test("identical text has no changes", () => {
	const d = diffWords("die Spannung bleibt", "die Spannung bleibt");
	assert.deepEqual(d.left, [{ text: "die Spannung bleibt", changed: false }]);
	assert.deepEqual(d.right, d.left);
});

test("removed words are marked on the left, added words on the right; phrases stay one span", () => {
	const d = diffWords("dass die Leerlaufspannung der Quellenspannung entspricht", "Leerlaufspannung = Quellenspannung");
	assert.deepEqual(d.left, [
		{ text: "dass die", changed: true },
		{ text: " Leerlaufspannung ", changed: false },
		{ text: "der", changed: true },
		{ text: " Quellenspannung ", changed: false },
		{ text: "entspricht", changed: true },
	]);
	assert.deepEqual(d.right, [
		{ text: "Leerlaufspannung ", changed: false },
		{ text: "=", changed: true },
		{ text: " Quellenspannung", changed: false },
	]);
});

test("pure insertion and pure deletion", () => {
	assert.deepEqual(diffWords("a c", "a b c"), {
		left: [{ text: "a c", changed: false }],
		right: [{ text: "a ", changed: false }, { text: "b", changed: true }, { text: " c", changed: false }],
	});
	const del = diffWords("a b c", "a c");
	assert.deepEqual(del.left.filter((s) => s.changed).map((s) => s.text), ["b"]);
	assert.ok(del.right.every((s) => !s.changed));
});

test("punctuation counts on its own; umlauts and numbers are words; segments always rebuild the text", () => {
	assert.deepEqual(diffWords("Strom fließt.", "Strom fließt").left.filter((s) => s.changed), [{ text: ".", changed: true }]);
	const a = "Größe ändert sich bei 5 N – schnell!";
	const b = "Größe ändert sich bei 6 N";
	const d = diffWords(a, b);
	assert.equal(join(d.left), a);
	assert.equal(join(d.right), b);
	assert.deepEqual(d.right.filter((s) => s.changed).map((s) => s.text), ["6"]);
});

test("empty sides and very long texts", () => {
	assert.deepEqual(diffWords("", "neu"), { left: [], right: [{ text: "neu", changed: true }] });
	assert.deepEqual(diffWords("alt", ""), { left: [{ text: "alt", changed: true }], right: [] });
	const long = "wort ".repeat(800);
	const d = diffWords(long, long + "x");
	assert.equal(join(d.right), long + "x"); // falls back to "all changed" instead of a huge table
	assert.ok(d.right.some((s) => s.changed));
});
