// Selectors (spec: L4): pure functions from state + analysis to what the page shows. No
// component computes a verdict itself.
import { baselineOf } from "./state/actions";
import type { BenchState } from "./state/schema";
import { engine, type EngineId } from "./engines";
import type { Analysis, EngineResult, Lane, TestOutcome, Witness } from "./types";

export function joinNames(names: string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function resultOf(a: Analysis, id: EngineId): EngineResult {
  return a.results.find((r) => r.engine === id) ?? { engine: id, status: "pending" };
}

function outcomes(r: EngineResult): TestOutcome[] | null {
  return r.status === "done" || r.status === "unconfirmed" ? r.tests : null;
}

function sameOutcome(x: TestOutcome | undefined, y: TestOutcome | undefined): boolean {
  if (!x || !y) return x === y;
  if (x.matched !== y.matched) return false;
  return !(x.span && y.span) || (x.span[0] === y.span[0] && x.span[1] === y.span[1]);
}

/** Indices of the test strings on which `r` and the baseline disagree. */
export function disagreements(a: Analysis, base: EngineId, id: EngineId): number[] {
  const x = outcomes(resultOf(a, base));
  const y = outcomes(resultOf(a, id));
  if (!x || !y) return [];
  return x.flatMap((o, i) => (sameOutcome(o, y[i]) ? [] : [i]));
}

function matchSummary(tests: TestOutcome[]): string {
  const n = tests.length;
  const k = tests.filter((t) => t.matched).length;
  if (n === 0) return "No test strings";
  if (k === 0) return n === 1 ? "No match on 1 of 1 test string" : `No match on any of ${n} test strings`;
  return `Matches ${k} of ${plural(n, "test string")}`;
}

export function lanes(s: BenchState, a: Analysis): Lane[] {
  const base = baselineOf(s);
  return s.engines.map((id): Lane => {
    if (s.regex === "") return { engine: id, state: "idle", summary: "Waiting for a regex", results: [] };
    const r = resultOf(a, id);
    const prefix = id === base ? "Baseline. " : "";
    switch (r.status) {
      case "pending":
        return { engine: id, state: "pending", summary: "Checking", results: [] };
      case "unavailable":
        return { engine: id, state: "idle", summary: r.note, results: [] };
      case "error":
        return { engine: id, state: "error", summary: r.reason, reason: `${engine(id).name}: ${r.reason}`, results: [] };
      case "slow":
        return { engine: id, state: "slow", summary: `Stopped after ${r.ms} ms (budget ${r.budgetMs} ms)`, results: [] };
      case "unconfirmed":
        return { engine: id, state: "not-confirmed", evidence: r.evidence, summary: prefix + matchSummary(r.tests), results: r.tests.map((t, index) => ({ index, ...t })) };
      case "done": {
        const baseResult = base ? resultOf(a, base) : null;
        const differs = base !== null && id !== base && disagreements(a, base, id).length > 0;
        // Until the baseline has an answer, nothing can be said to bend.
        const state = id === base || (baseResult && outcomes(baseResult)) ? (differs ? "differs" : "same") : "pending";
        return { engine: id, state, evidence: r.evidence, summary: prefix + matchSummary(r.tests), results: r.tests.map((t, index) => ({ index, ...t })) };
      }
    }
  });
}

/** The sentence above the lanes, also announced by the live region. */
export function summary(s: BenchState, a: Analysis): string {
  if (s.engines.length === 0) return "Select an engine to see its beam.";
  if (s.regex === "") return "Waiting for a regex.";
  const rs = s.engines.map((id) => resultOf(a, id));
  if (rs.some((r) => r.status === "pending")) return `Checking ${plural(s.engines.length, "engine")}.`;
  if (rs.every((r) => r.status === "unavailable")) return "Live analysis arrives in UI2; edit back to the example to see results.";
  const name = (r: EngineResult) => engine(r.engine).name.replace(/ \(RE2\)| re$/, "");
  const rejects = rs.filter((r) => r.status === "error").map(name);
  const answered = rs.filter((r) => outcomes(r) !== null);
  const parts: string[] = [];
  if (s.tests.length === 1 && answered.length > 0) {
    const yes = answered.filter((r) => outcomes(r)![0]?.matched).map(name);
    const no = answered.filter((r) => !outcomes(r)![0]?.matched).map(name);
    if (no.length === 0) parts.push(yes.length === 1 ? `${yes[0]} matches` : yes.length === 2 ? `Both engines match` : `All ${yes.length} engines match`);
    else if (yes.length === 0) parts.push(no.length === 1 ? `${no[0]} does not match` : `No engine matches`);
    else parts.push(`${joinNames(yes)} ${yes.length === 1 ? "matches" : "match"}; ${joinNames(no)} ${no.length === 1 ? "does" : "do"} not`);
  } else if (answered.length > 0) {
    const base = baselineOf(s);
    const differ = base ? answered.filter((r) => r.engine !== base && disagreements(a, base, r.engine).length > 0).map(name) : [];
    const baseName = base ? name(resultOf(a, base)) : "";
    parts.push(differ.length === 0 ? `${plural(answered.length, "engine")} agree on every test string` : `${joinNames(differ)} ${differ.length === 1 ? "differs" : "differ"} from ${baseName}`);
  }
  // A rejection is a disagreement too (the engines disagree on every input).
  if (rejects.length) parts.push(`${joinNames(rejects)} ${rejects.length === 1 ? "rejects" : "reject"} the regex`);
  const slow = rs.filter((r) => r.status === "slow").map(name);
  if (slow.length) parts.push(`${joinNames(slow)} ${slow.length === 1 ? "was" : "were"} stopped at the time budget`);
  return parts.length ? `${parts.join("; ")}.` : "No results.";
}

/** How many engines disagree with the baseline (differences and rejections), for "N of M". */
export function disagreeCount(s: BenchState, a: Analysis): { disagree: number; of: number } {
  const ls = lanes(s, a);
  return { disagree: ls.filter((l) => l.state === "differs" || l.state === "error").length, of: ls.length };
}

/** The witness card for the first differing lane: the first test string it differs on. */
export function witness(s: BenchState, a: Analysis, only?: EngineId): Witness | null {
  const base = baselineOf(s);
  if (!base) return null;
  const candidates = only ? [only] : s.engines.filter((id) => id !== base);
  for (const id of candidates) {
    const idx = disagreements(a, base, id)[0];
    if (idx === undefined) continue;
    const text = s.tests[idx] ?? "";
    const ex = a.explanations.find((e) => e.test === idx);
    const pane = (e: EngineId) => {
      const o = outcomes(resultOf(a, e))?.[idx];
      return { engine: e, matched: o?.matched ?? false, span: o?.span, raw: o?.raw ?? "" };
    };
    // The matching side first: it is the surprising one.
    const panes = [pane(id), pane(base)].sort((x, y) => Number(y.matched) - Number(x.matched));
    return {
      title: ex?.title ?? "The engines read this string differently",
      text,
      why: ex?.why ?? "",
      specHref: ex?.specHref ?? "",
      panes,
    };
  }
  return null;
}

/** Spectrum strip rows (UI3): per test string, each engine's span (null = no match). */
export function spectrum(s: BenchState, a: Analysis): { test: string; rows: { engine: EngineId; span: [number, number] | null; differs: boolean }[] }[] {
  const base = baselineOf(s);
  return s.tests.map((test, i) => ({
    test,
    rows: s.engines.map((id) => {
      const o = outcomes(resultOf(a, id))?.[i];
      const differs = base !== null && id !== base && disagreements(a, base, id).includes(i);
      return { engine: id, span: o?.matched ? (o.span ?? null) : null, differs };
    }),
  }));
}
