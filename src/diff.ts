// Word-level diff for the AI review: which words of the original were removed, which were added. Pure logic.

export interface Seg {
	text: string;
	changed: boolean;
}

const TOKEN = /[\p{L}\p{N}_]+|\s+|[^\s\p{L}\p{N}_]/gu; // words, whitespace, single punctuation marks
const isSpace = (s: string) => /^\s+$/.test(s);
const MAX_CELLS = 250_000; // longer texts: no fine diff, everything counts as changed

function toSegs(tokens: string[], changed: boolean[]): Seg[] {
	// Whitespace is changed only between two changed tokens, so a replaced phrase is one highlighted span.
	const flag = tokens.map((tok, i) => {
		if (!isSpace(tok)) return changed[i];
		let p = i - 1;
		while (p >= 0 && isSpace(tokens[p])) p--;
		let n = i + 1;
		while (n < tokens.length && isSpace(tokens[n])) n++;
		return p >= 0 && n < tokens.length && changed[p] && changed[n];
	});
	const segs: Seg[] = [];
	tokens.forEach((text, i) => {
		const last = segs[segs.length - 1];
		if (last && last.changed === flag[i]) last.text += text;
		else segs.push({ text, changed: flag[i] });
	});
	return segs;
}

/** left = the original with removed words marked, right = the new text with added words marked. */
export function diffWords(a: string, b: string): { left: Seg[]; right: Seg[] } {
	const ta = a.match(TOKEN) ?? [];
	const tb = b.match(TOKEN) ?? [];
	const wa = ta.flatMap((t, i) => (isSpace(t) ? [] : [i]));
	const wb = tb.flatMap((t, i) => (isSpace(t) ? [] : [i]));
	const ca = ta.map(() => false);
	const cb = tb.map(() => false);

	if (wa.length * wb.length > MAX_CELLS) {
		if (a !== b) (wa.forEach((i) => (ca[i] = true)), wb.forEach((i) => (cb[i] = true)));
	} else {
		// longest common subsequence over the words
		const n = wa.length;
		const m = wb.length;
		const dp = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
		for (let i = n - 1; i >= 0; i--)
			for (let j = m - 1; j >= 0; j--)
				dp[i][j] = ta[wa[i]] === tb[wb[j]] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
		let i = 0;
		let j = 0;
		while (i < n && j < m) {
			if (ta[wa[i]] === tb[wb[j]]) (i++, j++);
			else if (dp[i + 1][j] >= dp[i][j + 1]) ca[wa[i++]] = true;
			else cb[wb[j++]] = true;
		}
		while (i < n) ca[wa[i++]] = true;
		while (j < m) cb[wb[j++]] = true;
	}
	return { left: toSegs(ta, ca), right: toSegs(tb, cb) };
}
