// Pure logic (annotations -> Markdown note), no Obsidian imports, fully testable.
import { AiSettings, DEFAULT_AI, Style } from "./ai/types";
import type { Flag } from "./ai/ground";
import type { CustomTerm } from "./math";
import { Key, LangPref, getLang, pageRange, t } from "./i18n";

/** Headings and the title (h0 names the note, it is not a heading in the text). */
export type StructureRole = "h0" | "h1" | "h2" | "h3" | "h4";
/** Content roles become bullets: fact = plain, bold = important, definition, example, question = open question (task). */
export type ContentRole = "fact" | "bold" | "definition" | "example" | "question";
export type Role = StructureRole | ContentRole | "ignore";
export const ROLE_LIST: Role[] = ["h0", "h1", "h2", "h3", "h4", "fact", "bold", "definition", "example", "question", "ignore"];
const isHeading = (r: Role): r is "h1" | "h2" | "h3" | "h4" => /^h[1-4]$/.test(r);

/** Highlights and underlines have their own color -> role tables (Zotero keeps a separate palette per tool). */
export interface RoleMaps {
	highlight: Record<string, Role>;
	underline: Record<string, Role>;
}

/** Options in the "Advanced" section of the export dialog (remembered as defaults). */
export interface ExportOptions {
	images: boolean; // crop image annotations from the PDF
	footer: boolean; // source footer (link, date, pages)
	pageLinks: "off" | "headings" | "all"; // links back into the PDF
	zoteroTags: boolean; // use the Zotero item's tags
	open: boolean; // open the note after creating it
	aiRewrite: boolean; // rewrite facts/examples with a text-to-text model (opt-in)
	aiReview: boolean; // compare original and rewritten text side by side before saving
	activityLive: boolean; // activity center: live progress and editable results while the AI works (instead of a notice and a review at the end)
	latex: boolean; // recognize formulas (x^{1-p}, \\sum, x², ∑ ...) and write them as LaTeX $...$ - rule based, no AI
	mathTerms: string; // own notation to recognize, one per line: "dx" or "integral => \\int" (settings)
	aiMath: boolean; // let the AI format the formulas the rules could not handle safely (works without AI rewriting)
	splitBullets: boolean; // split one selection that spans several bullet points into separate bullets
	imageScale: number; // image resolution: pixels per PDF point (3 ≈ 216 dpi)
}
export const DEFAULT_EXPORT: ExportOptions = {
	images: true,
	footer: true,
	pageLinks: "off",
	zoteroTags: true,
	open: true,
	aiRewrite: false,
	aiReview: true,
	activityLive: true,
	latex: true,
	aiMath: true,
	mathTerms: "",
	splitBullets: true,
	imageScale: 3,
};

/** Keep only known keys of saved export options; fill gaps and wrong types with defaults. */
export function loadExport(saved: any): ExportOptions {
	const out: any = {};
	for (const [k, v] of Object.entries(DEFAULT_EXPORT)) out[k] = typeof saved?.[k] === typeof v ? saved[k] : v;
	return out;
}

export interface Settings {
	language: LangPref;
	mode: "local" | "web";
	userId: string;
	webdavUrl: string;
	webdavUser: string;
	folder: string;
	tags: string;
	roles: RoleMaps;
	export: ExportOptions;
	ai: AiSettings;
}

/** Zotero's default palette (same in the reader, iOS and Android); `name` is an i18n key. */
export const PALETTE = [
	{ hex: "#ffd400", name: "colorYellow" as Key },
	{ hex: "#ff6666", name: "colorRed" as Key },
	{ hex: "#5fb236", name: "colorGreen" as Key },
	{ hex: "#2ea8e5", name: "colorBlue" as Key },
	{ hex: "#a28ae5", name: "colorPurple" as Key },
	{ hex: "#e56eee", name: "colorMagenta" as Key },
	{ hex: "#f19837", name: "colorOrange" as Key },
	{ hex: "#aaaaaa", name: "colorGray" as Key },
];

/**
 * Defaults (key 1-8 = palette order, the same digits work for both tools in the reader):
 *  - Highlights are loud, so they carry the STRUCTURE: 1-4 = heading 1-4, 7 = title; 5/6 fact/example as fallback.
 *  - Underlines are quiet and keep the PDF readable, so they carry the CONTENT:
 *    1 fact, 2 bold (important), 3 example, 4 definition, 5 open question; 6/7 fact, 8 ignore.
 */
export const DEFAULT_ROLES: RoleMaps = {
	highlight: {
		"#ffd400": "h1",
		"#ff6666": "h2",
		"#5fb236": "h3",
		"#2ea8e5": "h4",
		"#a28ae5": "fact",
		"#e56eee": "example",
		"#f19837": "h0",
		"#aaaaaa": "ignore",
	},
	underline: {
		"#ffd400": "fact",
		"#ff6666": "bold",
		"#5fb236": "example",
		"#2ea8e5": "definition",
		"#a28ae5": "question",
		"#e56eee": "fact",
		"#f19837": "fact",
		"#aaaaaa": "ignore",
	},
};

export const cloneRoles = (r: RoleMaps): RoleMaps => ({ highlight: { ...r.highlight }, underline: { ...r.underline } });

/** Settings plus secrets (kept in Obsidian's SecretStorage, never in data.json). */
export interface Conn extends Settings {
	apiKey: string;
	davPass: string;
	aiKey: string;
}

/** One color table of versions 0.1-0.9 (used for highlights and underlines alike). Untouched ones are upgraded to the new defaults. */
const LEGACY_ROLES: Record<string, Role> = {
	"#ffd400": "fact", "#5fb236": "example", "#ff6666": "h1", "#f19837": "h2",
	"#2ea8e5": "h3", "#a28ae5": "h4", "#e56eee": "h0", "#aaaaaa": "ignore",
}; // 0.1/0.2 (magenta = title)
const PREVIOUS_ROLES: Record<string, Role> = {
	"#ffd400": "fact", "#ff6666": "h1", "#5fb236": "h2", "#2ea8e5": "h3",
	"#a28ae5": "h4", "#e56eee": "example", "#f19837": "h0", "#aaaaaa": "ignore",
}; // 0.3-0.9

const sameTable = (a: any, b: Record<string, Role>) => !!a && Object.keys(b).every((k) => a[k] === b[k]);
const cleanTable = (m: any): Record<string, Role> =>
	Object.fromEntries(Object.entries(m ?? {}).filter(([k, v]) => /^#[0-9a-f]{6}$/i.test(k) && ROLE_LIST.includes(v as Role))) as Record<string, Role>;

/**
 * Saved roles -> role maps.
 *  - new format (highlight/underline): merged over the defaults;
 *  - old single table: untouched -> new defaults; customized -> kept for BOTH tools (as before);
 *  - nothing saved -> new defaults.
 */
export function migrateRoles(saved: any): RoleMaps {
	if (saved?.highlight || saved?.underline)
		return {
			highlight: { ...DEFAULT_ROLES.highlight, ...cleanTable(saved.highlight) },
			underline: { ...DEFAULT_ROLES.underline, ...cleanTable(saved.underline) },
		};
	if (!saved || sameTable(saved, LEGACY_ROLES) || sameTable(saved, PREVIOUS_ROLES)) return cloneRoles(DEFAULT_ROLES);
	const table = cleanTable(saved);
	return { highlight: { ...DEFAULT_ROLES.highlight, ...table }, underline: { ...DEFAULT_ROLES.underline, ...table } };
}

export const DEFAULT_SETTINGS: Settings = {
	language: "auto",
	mode: "local",
	userId: "",
	webdavUrl: "",
	webdavUser: "",
	folder: "", // localized default is applied on first start (see main.ts)
	tags: "",
	roles: cloneRoles(DEFAULT_ROLES),
	export: { ...DEFAULT_EXPORT },
	ai: DEFAULT_AI,
};

export interface Ann {
	key: string;
	type: string;
	text: string;
	comment: string;
	color: string;
	sortIndex: string;
	pageIndex: number;
	pageLabel: string;
	rect: number[] | null;
	dateAdded: string;
}

export function toAnn(d: any): Ann {
	let pos: any = {};
	try {
		pos = typeof d.annotationPosition === "string" ? JSON.parse(d.annotationPosition) : d.annotationPosition ?? {};
	} catch {
		/* broken position -> page 0 */
	}
	const pageIndex = Number(pos.pageIndex ?? 0);
	return {
		key: d.key,
		type: d.annotationType,
		text: d.annotationText ?? "",
		comment: d.annotationComment ?? "",
		color: (d.annotationColor ?? "").toLowerCase(),
		sortIndex: d.annotationSortIndex ?? "",
		pageIndex,
		pageLabel: String(d.annotationPageLabel || pageIndex + 1),
		rect: Array.isArray(pos.rects) && pos.rects[0] ? pos.rects[0] : null,
		dateAdded: d.dateAdded ?? "",
	};
}

function rgb(hex: string): [number, number, number] {
	const n = parseInt(hex.replace("#", "").padEnd(6, "0").slice(0, 6), 16);
	return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Role of an annotation: highlights and underlines are looked up in their own table. */
export const roleOf = (a: Ann, roles: RoleMaps): Role => roleFor(a.color, a.type === "underline" ? roles.underline : roles.highlight);

/** Exact color, otherwise the nearest palette color (robust against other readers). */
export function roleFor(color: string, map: Record<string, Role>): Role {
	const c = color.toLowerCase();
	if (map[c]) return map[c];
	const [r, g, b] = rgb(c);
	let best = PALETTE[0].hex;
	let bestD = Infinity;
	for (const p of PALETTE) {
		const [pr, pg, pb] = rgb(p.hex);
		const d = (r - pr) ** 2 + (g - pg) ** 2 + (b - pb) ** 2;
		if (d < bestD) {
			bestD = d;
			best = p.hex;
		}
	}
	return map[best] ?? "fact";
}

export const clean = (s: string) => s.replace(/\s+/g, " ").trim();

/** Document order: position in the PDF, ties broken by creation time. */
export const byPosition = (a: Ann, b: Ann) => a.sortIndex.localeCompare(b.sortIndex) || a.dateAdded.localeCompare(b.dateAdded);

export interface Line {
	depth: number;
	text: string;
}

/** "- " at the start of a line = bullet (indentation = depth). "->" and similar stay plain text. */
export function parseLines(text: string, baseDepth: number): Line[] {
	const out: Line[] = [];
	for (const raw of text.split(/\r?\n/)) {
		if (!raw.trim()) continue;
		const m = raw.match(/^([ \t]*)-[ \t]+(.*)$/);
		let depth = 0;
		let body = raw;
		if (m) {
			const tabs = (m[1].match(/\t/g) ?? []).length;
			const spaces = (m[1].match(/ /g) ?? []).length;
			depth = tabs + Math.floor(spaces / 2);
			body = m[2];
		}
		body = clean(body);
		if (!body || body === "-") continue;
		out.push({ depth: Math.min(baseDepth + depth, 6), text: body });
	}
	return out;
}

/** Where a bullet comes from (decides what the AI rewriting step may touch). */
export type BulletTag = ContentRole | "comment" | "note";

// ---------- repairing and splitting selected text ----------

/** Bullet glyphs PDFs put between list items: • ● ○ ◦ ▪ ■ ▶ ➢ …, plus the Symbol/Wingdings private-use range. ("·" and dashes are left alone: they appear in formulas and running text.) */
const BULLET_GLYPHS = "•●○◦▪▫■□▸▹►▶‣⁃➢➤\\uF000-\\uF0FF";
const BULLET_SPLIT = new RegExp(`\\s*[${BULLET_GLYPHS}]\\s*`, "u");
const STARTS_WITH_BULLET = new RegExp(`^\\s*[${BULLET_GLYPHS}]`, "u");
const noEndPunct = (s: string) => s.replace(/[.,;:]+$/, "");

/**
 * Repairs typical artifacts of selecting text across PDF lines:
 *  - a leading chunk that is repeated later in the text ("A B C … A B C.") -> keep the later one;
 *  - a tail that repeats the end of the text before it ("… Messverfahren gnetische Messverfahren").
 * Conservative thresholds, so normal sentences stay untouched.
 */
export function repairSelection(text: string): string {
	let words = clean(text).split(" ");
	for (let i = words.length - 1; i >= 3; i--) {
		const left = noEndPunct(words.slice(0, i).join(" "));
		if (left.length >= 20 && words.slice(i).join(" ").includes(left)) {
			words = words.slice(i);
			break;
		}
	}
	for (let i = 1; i < words.length; i++) {
		const right = words.slice(i).join(" ");
		if (right.length >= 12 && words.slice(0, i).join(" ").endsWith(right)) {
			words = words.slice(0, i);
			break;
		}
	}
	return words.join(" ");
}

/** Drops list items that are only fragments of a neighbor (prefix/suffix) or a mix of the end of the previous and the start of the next item. */
function dropFragments(items: string[]): string[] {
	return items.filter((a, i) => {
		const prev = items[i - 1];
		const next = items[i + 1];
		const na = noEndPunct(a);
		if (next !== undefined && next.length >= a.length && (next.startsWith(na) || next.endsWith(na))) return false;
		if (prev !== undefined && prev.length > a.length && (prev.startsWith(na) || prev.endsWith(na))) return false;
		if (prev !== undefined && next !== undefined) {
			const w = a.split(" ");
			for (let k = 1; k < w.length; k++) {
				const q = w.slice(k).join(" ");
				if (q.length >= 12 && next.startsWith(w.slice(0, k).join(" ")) && prev.endsWith(q)) return false;
			}
		}
		return true;
	});
}

/**
 * One selection over several bullet points arrives as a single text ("lead-in • one • two"). Splits it:
 * text before the first bullet = lead-in (parent), the items follow; duplicated or cut-off fragments are removed.
 */
export function splitBullets(text: string): { lead?: string; items: string[] } {
	const parts = text.split(BULLET_SPLIT).map(repairSelection).filter(Boolean);
	if (parts.length <= 1) return { items: parts };
	if (STARTS_WITH_BULLET.test(text)) return { items: dropFragments(parts) };
	const [lead, ...rest] = parts;
	const items = dropFragments(rest);
	return items.length ? { lead, items } : { items: [lead] };
}

export interface BuildOptions {
	splitBullets?: boolean; // default: true
}

/** How the AI produced a changed text (needed to \"write it again\" the same way in the review dialog). */
export interface AiMeta {
	style: Style;
	math?: boolean;
	terms?: CustomTerm[];
}

export interface BulletNode {
	t: "bullet";
	depth: number;
	text: string;
	tag: BulletTag;
	page?: string;
	orig?: string;
	ai?: AiMeta;
}

export type Node =
	| { t: "heading"; level: number; text: string; page?: string; orig?: string; ai?: AiMeta }
	| BulletNode
	| { t: "image"; key: string; pageIndex: number; rect: number[] | null }
	/** Paragraph mode: the bullets of a section written as continuous text (Markdown: paragraphs and short lists). */
	| { t: "paragraph"; text: string; format?: "bullets" | "prose"; sources: BulletNode[]; flags?: Flag[] };

export interface Built {
	title?: string;
	nodes: Node[];
	firstDate?: string;
	pages?: [number, number];
}

const MAX_LEVEL = 4;

export function buildNodes(anns: Ann[], roles: RoleMaps, opts: BuildOptions = {}): Built {
	const sorted = [...anns].sort(byPosition);
	const nodes: Node[] = [];
	let title: string | undefined;
	let level = 0;
	let min = Infinity;
	let max = -Infinity;
	let firstDate: string | undefined;

	const used = (a: Ann) => {
		min = Math.min(min, a.pageIndex + 1);
		max = Math.max(max, a.pageIndex + 1);
		if (a.dateAdded && (!firstDate || a.dateAdded < firstDate)) firstDate = a.dateAdded;
	};
	const comment = (a: Ann) => {
		for (const l of parseLines(a.comment, 1)) nodes.push({ t: "bullet", ...l, tag: "comment" });
	};

	for (const a of sorted) {
		if (a.type === "highlight" || a.type === "underline") {
			if (!clean(a.text)) continue;
			const role = roleOf(a, roles);
			if (role === "ignore") continue;
			if (role === "h0" || isHeading(role)) {
				const text = repairSelection(a.text);
				used(a);
				if (role === "h0") title ??= text;
				else {
					level = Number(role[1]);
					nodes.push({ t: "heading", level, text, page: a.pageLabel });
				}
			} else {
				// content: one selection over several bullet points becomes several bullets (lead-in = parent)
				const { lead, items } = opts.splitBullets === false ? { items: [repairSelection(a.text)] } : splitBullets(a.text);
				if (!items.length) continue;
				used(a);
				// a lead-in with a label role (example/definition/question) keeps the label; its items are plain facts
				const childTag: BulletTag = role === "bold" ? "bold" : "fact";
				if (lead) nodes.push({ t: "bullet", depth: 0, text: lead, tag: role, page: a.pageLabel });
				for (const text of items) nodes.push({ t: "bullet", depth: lead ? 1 : 0, text, tag: lead ? childTag : role, page: a.pageLabel });
			}
			comment(a);
		} else if (a.type === "image") {
			used(a);
			nodes.push({ t: "image", key: a.key, pageIndex: a.pageIndex, rect: a.rect });
			comment(a);
		} else if (a.type === "note" || a.type === "text") {
			let body = a.comment.trim();
			if (!body) continue;
			used(a);
			const bang = body.match(/^!\s*([^\r\n]*)/);
			if (bang && clean(bang[1])) {
				level = Math.min(Math.max(level + 1, 1), MAX_LEVEL);
				nodes.push({ t: "heading", level, text: clean(bang[1]), page: a.pageLabel });
				body = body.slice(bang[0].length);
			}
			for (const l of parseLines(body, 0)) nodes.push({ t: "bullet", ...l, tag: "note" });
		}
	}
	return {
		title,
		nodes,
		firstDate,
		pages: Number.isFinite(min) ? [min, max] : undefined,
	};
}

const pad = (n: number) => String(n).padStart(2, "0");
/** German: dd.mm.yyyy, English: ISO yyyy-mm-dd. */
export function fmtDate(iso: string): string {
	const d = new Date(iso);
	const [dd, mm, yyyy] = [pad(d.getDate()), pad(d.getMonth() + 1), d.getFullYear()];
	return getLang() === "de" ? `${dd}.${mm}.${yyyy}` : `${yyyy}-${mm}-${dd}`;
}

export const toTag = (t: string) => "#" + t.replace(/^#/, "").trim().replace(/\s+/g, "-");

export interface Meta {
	tags: string[];
	attachmentKey: string;
	sourceLabel: string;
	footer?: boolean; // default: on
	keepOriginal?: boolean; // keep the original of AI-rewritten text as a hidden %%comment%%
	pageLinks?: "off" | "headings" | "all"; // default: off
	paragraphSources?: boolean; // paragraph mode: keep the source bullets under each paragraph in a folded callout (default: on)
}

/** imageLinks: annotation key -> ready Markdown embed (missing -> placeholder note). */
export function renderNote(b: Built, meta: Meta, imageLinks: Map<string, string>): string {
	const out: string[] = [];
	const tags = [...new Set(meta.tags.map(toTag).filter((t) => t.length > 1))];
	if (tags.length) out.push(tags.join(" "), "");
	// Obsidian outliner style: "# " (level 1) is a real heading, levels 2-4 are list items
	// ("- ## ", "\t- ### ", ...) and content is indented one step below its heading.
	// Indentation never grows by more than one step (otherwise Markdown would turn it into a code block).
	const mode = meta.pageLinks ?? "off";
	const pl = (page?: string) =>
		page ? ` [${t("pageOne", page)}](zotero://open-pdf/library/items/${meta.attachmentKey}?page=${encodeURIComponent(page)})` : "";
	/** Content roles: example/definition get a label, bold is emphasized, an open question becomes a checkbox task. */
	const decorate = (tag: BulletTag, text: string) =>
		tag === "example" ? `${t("example")} ${text}`
		: tag === "definition" ? `${t("definition")} ${text}`
		: tag === "bold" ? `**${text}**`
		: tag === "question" ? `[ ] ${t("questionLabel")} ${text}`
		: text;
	// AI-rewritten text can keep its original as an Obsidian comment (hidden in reading view).
	const orig = (n: { orig?: string }) => (meta.keepOriginal && n.orig ? ` %%${n.orig.replace(/%%/g, "")}%%` : "");
	let last = -1; // indentation of the last list line, -1 = none
	let hBase = 0; // indentation for content under the current heading
	const stack: { level: number; indent: number }[] = []; // active headings (h1 = -1, not a list line)
	const li = (want: number, text: string) => {
		const d = Math.max(0, Math.min(want, last + 1));
		last = d;
		out.push("\t".repeat(d) + "- " + text);
		return d;
	};
	for (const n of b.nodes) {
		if (n.t === "heading") {
			while (stack.length && stack[stack.length - 1].level >= n.level) stack.pop();
			const parent = stack.length ? stack[stack.length - 1].indent : -1;
			if (n.level === 1) {
				out.push("", "# " + n.text + (mode !== "off" ? pl(n.page) : "") + orig(n));
				last = -1;
				stack.push({ level: 1, indent: -1 });
				hBase = 0;
			} else {
				const d = li(parent + 1, "#".repeat(n.level) + " " + n.text + (mode !== "off" ? pl(n.page) : "") + orig(n));
				stack.push({ level: n.level, indent: d });
				hBase = d + 1;
			}
		} else if (n.t === "bullet") li(hBase + n.depth, decorate(n.tag, n.text) + (mode === "all" ? pl(n.page) : "") + orig(n));
		else if (n.t === "paragraph") {
			if (n.format === "bullets")
				// a structured bullet list: the indentation of the text is the depth in the outline
			{
				const rows = n.text.split("\n").map((line) => {
					const m = /^( *)- (.*)$/.exec(line);
					return { indent: m ? m[1].length : 0, text: m ? m[2] : line.trim() };
				});
				const steps = [...new Set(rows.map((r) => r.indent).filter((i) => i > 0))].sort((a, b) => a - b); // 2 or 4 spaces: the order of the indents is the depth
				for (const r of rows) li(hBase + (r.indent ? steps.indexOf(r.indent) + 1 : 0), r.text);
			}
			else {
				// every paragraph is one list item (the outline stays foldable); a short list inside it becomes sub-items
				let top = -1;
				for (const block of n.text.split(/\n{2,}/).map((b) => b.trim()).filter(Boolean)) {
					const lines = block.split("\n");
					if (lines.every((l) => /^-\s+/.test(l))) for (const l of lines) li(top >= 0 ? top + 1 : hBase, l.replace(/^-\s+/, ""));
					else top = li(hBase, lines.join(" "));
				}
			}
			if (mode === "all") out[out.length - 1] += [...new Set(n.sources.map((s) => s.page).filter(Boolean))].map((p) => pl(p)).join("");
			if (meta.paragraphSources !== false && n.sources.length) {
				const pad = "\t".repeat(hBase + 1);
				out.push(`${pad}> [!quote]- ${t("paragraphSources", n.sources.length)}`);
				for (const s of n.sources) out.push(`${pad}> ${"  ".repeat(s.depth)}- ${decorate(s.tag, s.text)}`);
			}
		} else li(hBase, imageLinks.get(n.key) ?? t("imageFailed", pageRange(n.pageIndex + 1)));
	}
	if (meta.footer === false) return out.join("\n").replace(/\n{3,}/g, "\n\n").replace(/^\n+/, "").replace(/\n*$/, "\n");
	const parts = [`${t("sourceLabel")} [${meta.sourceLabel}](zotero://open-pdf/library/items/${meta.attachmentKey})`];
	if (b.firstDate) parts.push(t("lectureOf", fmtDate(b.firstDate)));
	if (b.pages) parts.push(pageRange(b.pages[0], b.pages[1]));
	out.push("", "---", parts.join(" · "), "");
	return out.join("\n").replace(/\n{3,}/g, "\n\n").replace(/^\n+/, "");
}

export const safeName = (s: string) =>
	clean(s.replace(/[\\/:*?"<>|#^\[\]]/g, " ")).slice(0, 100) || t("defaultNoteName");
