// The Engines page: what spec/constructs.json asks, what the pinned engines answered
// (recorded/support.json), and the semantics tables of spec/flavours. Used at build time only.
import type { Flavour } from "./types";

export interface Construct {
  group: string;
  name: string;
  regex: string;
  /** Searched for the regex, these strings match and those do not, if the engine has the construct. */
  matches: string[];
  rejects: string[];
  /** The flag an engine needs for it. */
  flag?: Partial<Record<Flavour, string>>;
}

export interface Support {
  engines: Record<Flavour, string>;
  /** `null`: the engine rejects the regex. */
  entries: [engine: Flavour, flags: string, regex: string, answers: boolean[] | null][];
}

/** `other`: the engine takes the regex, but as something else. */
export type Cell = { kind: "yes" } | { kind: "flag"; flag: string } | { kind: "other" } | { kind: "rejected" };

export function cell(c: Construct, engine: Flavour, s: Support): Cell {
  const answer = (flags: string) => {
    const entry = s.entries.find(([e, f, regex]) => e === engine && f === flags && regex === c.regex);
    if (!entry) throw new Error(`${engine} was not asked about ${c.regex} with flags "${flags}": run npm run record`);
    return entry[3];
  };
  const has = (answers: boolean[] | null) => answers?.every((a, i) => a === i < c.matches.length) ?? false;
  const plain = answer("");
  if (has(plain)) return { kind: "yes" };
  const flag = c.flag?.[engine];
  if (flag && has(answer(flag))) return { kind: "flag", flag };
  return { kind: plain === null ? "rejected" : "other" };
}

/** The rows of the table under "## Semantics profile" in a flavour's spec. */
export function profile(spec: string): { aspect: string; meaning: string }[] {
  const section = spec.split("\n## ").find((s) => s.startsWith("Semantics profile"));
  const rows = (section ?? "").split("\n").filter((l) => l.startsWith("|")).slice(2);
  return rows.map((row) => {
    const cells = row.split("|").slice(1, -1).map((c) => c.trim());
    if (cells.length !== 2) throw new Error(`not a row of two cells: ${row}`);
    return { aspect: cells[0]!, meaning: cells[1]! };
  });
}
