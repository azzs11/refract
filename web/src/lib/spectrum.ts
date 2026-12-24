// Cuts a string where a match, a group or a highlight starts or ends. The Spectrum strip draws
// the pieces one after the other in one monospace font, so the rows of all engines line up.
import type { Span } from "./types";

export interface Segment {
  start: number;
  end: number;
  text: string;
  matched: boolean;
  lit: boolean;
  /** The numbers of the groups that start here. */
  groups: number[];
}

/** `span` can be empty: then one of the pieces is, too. */
export function segments(chars: string[], span: Span | null, groups: (Span | null)[], lit: Span | null): Segment[] {
  const n = chars.length;
  const clip = (x: number) => Math.min(x, n);
  const cuts = new Set([0, n]);
  for (const s of [span, lit, ...groups]) if (s) s.forEach((x) => cuts.add(clip(x)));
  const at = [...cuts].sort((x, y) => x - y);
  const starting = (x: number) => (span ? groups.flatMap((g, i) => (g && g[0] === x ? [i + 1] : [])) : []);
  const inside = (s: Span | null, x: number, y: number) => s !== null && s[0] <= x && y <= s[1];
  const out: Segment[] = [];
  at.forEach((x, i) => {
    const y = at[i + 1];
    // A mark of its own for what is empty (the match) or starts at its very end (a group).
    const emptyMatch = span !== null && span[0] === span[1] && span[0] === x;
    const late = span !== null && x === clip(span[1]) && !emptyMatch ? starting(x) : [];
    if (emptyMatch || late.length > 0) out.push({ start: x, end: x, text: "", matched: true, lit: false, groups: emptyMatch ? starting(x) : late });
    if (y === undefined) return;
    const matched = !emptyMatch && inside(span, x, y);
    out.push({ start: x, end: y, text: chars.slice(x, y).join(""), matched, lit: inside(lit, x, y) && lit![0] < lit![1], groups: matched ? starting(x) : [] });
  });
  return out;
}
