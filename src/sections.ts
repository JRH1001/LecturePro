// Scope and section selection: pages, chapters (table of contents), title highlights. Pure logic.
import { Ann, RoleMaps, buildNodes, byPosition, clean, repairSelection, roleOf } from "./core";
import { pageRange, t } from "./i18n";

/** One note to create. Name: title > the only title highlight > PDF name (+ suffix). */
export interface Job {
	anns: Ann[];
	title?: string;
	suffix?: string;
}

/** A selectable section (from title highlights or the PDF table of contents). */
export interface Section {
	title: string;
	label: string; // e.g. "pp. 3–9"
	anns: Ann[];
	count: number; // entries that actually end up in the note
}

export function makeSection(title: string, anns: Ann[], roles: RoleMaps, label?: string): Section {
	const pages = anns.map((a) => a.pageIndex + 1);
	const lo = Math.min(...pages);
	const hi = Math.max(...pages);
	return {
		title,
		anns,
		label: label ?? (anns.length ? pageRange(lo, hi) : ""),
		count: buildNodes(anns, roles).nodes.length,
	};
}


/** 0-based, inclusive page indexes. to = Infinity means "to the end". */
export interface Range {
	from: number;
	to: number;
}

/** "1-5, 8, 12-" (PDF page numbers, 1-based) -> ranges; invalid -> null. */
export function parsePageRange(input: string): Range[] | null {
	const out: Range[] = [];
	for (const part of input.split(/[,;\s]+/).filter(Boolean)) {
		let m: RegExpMatchArray | null;
		let from: number;
		let to: number;
		if ((m = part.match(/^(\d+)$/))) from = to = Number(m[1]) - 1;
		else if ((m = part.match(/^(\d+)?[-–](\d+)?$/)) && (m[1] || m[2])) {
			from = m[1] ? Number(m[1]) - 1 : 0;
			to = m[2] ? Number(m[2]) - 1 : Infinity;
		} else return null;
		if (from < 0 || to < from) return null;
		out.push({ from, to });
	}
	return out.length ? out : null;
}

/** "S. 1–5, 8, 12–Ende" / "pp. 1–5, 8, 12–end"; a single page reads "p. 8". */
export function formatRanges(rs: Range[]): string {
	const list = rs.map((r) => (r.from === r.to ? `${r.from + 1}` : `${r.from + 1}–${r.to === Infinity ? t("pageEnd") : r.to + 1}`)).join(", ");
	return rs.length === 1 && rs[0].from === rs[0].to ? t("pageOne", list) : t("pageMany", list);
}

export function filterAnns(anns: Ann[], ranges: Range[] | null): Ann[] {
	return ranges ? anns.filter((a) => ranges.some((r) => a.pageIndex >= r.from && a.pageIndex <= r.to)) : anns;
}

export interface OutlineItem {
	title: string;
	pageIndex: number;
	level: number; // 1 = oberste Ebene
}
export interface Chapter extends Range {
	title: string;
}

/** Chapters = entries of the chosen outline level; a chapter ends before the next entry of the same or a higher level. */
export function chaptersFromOutline(items: OutlineItem[], level: number, numPages: number): Chapter[] {
	const out: Chapter[] = [];
	items.forEach((it, i) => {
		const title = clean(it.title);
		if (it.level !== level || !title) return;
		const next = items.slice(i + 1).find((x) => x.level <= level);
		const to = next ? Math.max(next.pageIndex - 1, it.pageIndex) : Math.max(numPages - 1, it.pageIndex);
		out.push({ title, from: it.pageIndex, to });
	});
	return out;
}

export const maxOutlineLevel = (items: OutlineItem[]) => items.reduce((m, i) => Math.max(m, i.level), 0);

// Title highlights (h0) = the main topic of a file

const isTitle = (a: Ann, roles: RoleMaps) =>
	(a.type === "highlight" || a.type === "underline") && !!clean(a.text) && roleOf(a, roles) === "h0";

/** Texts of all title highlights in document order. */
export function titlesOf(anns: Ann[], roles: RoleMaps): string[] {
	return [...anns].sort(byPosition).filter((a) => isTitle(a, roles)).map((a) => repairSelection(a.text));
}

/** Sections = one group per title highlight; content before the first title gets `preTitle`. */
export function sectionsByTitle(anns: Ann[], roles: RoleMaps, preTitle: string): { title: string; anns: Ann[] }[] {
	const out: { title: string; anns: Ann[] }[] = [];
	for (const a of [...anns].sort(byPosition)) {
		if (isTitle(a, roles)) out.push({ title: repairSelection(a.text), anns: [a] });
		else if (out.length) out[out.length - 1].anns.push(a);
		else out.push({ title: preTitle, anns: [a] });
	}
	return out;
}
