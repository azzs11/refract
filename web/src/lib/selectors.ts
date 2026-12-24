// Selectors (spec: L4): pure functions from state + analysis to what the page shows. No
// component computes a verdict itself.
import { baselineOf } from "./state/actions";
import type { BenchState } from "./state/schema";
import { engine, type EngineId } from "./engines";
import type { Analysis, EngineResult, Evidence, Lane, TestOutcome, Witness } from "./types";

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

const shortName = (id: EngineId) => engine(id).name.replace(/ \(RE2\)| re$/, "");
/** The answer comes from a model, not from the engine. */
const isPredicted = (r: EngineResult) => r.status === "unconfirmed" || (r.status === "error" && r.predicted === true);

/** Does `id` part from the baseline, on a test string or by rejecting the regex? Null while
 *  either has no answer. */
function parts(a: Analysis, base: EngineId, id: EngineId): boolean | null {
  const [x, y] = [resultOf(a, base), resultOf(a, id)];
  const answered = (r: EngineResult) => r.status === "error" || outcomes(r) !== null;
  if (!answered(x) || !answered(y)) return null;
  if (x.status === "error" || y.status === "error") return x.status !== y.status;
  return disagreements(a, base, id).length > 0;
}

const proof = (crossChecked: boolean): Evidence =>
  crossChecked ? { level: "proved", label: "Proved for all strings" } : { level: "proved", label: "Proved, one construction" };

function answeredLane(s: BenchState, a: Analysis, r: EngineResult & { tests: TestOutcome[] }, base: EngineId): Lane {
  const id = r.engine;
  const live = r.status === "done";
  const results = r.tests.map((t, index) => ({ index, ...t }));
  const text = matchSummary(r.tests);
  const lane: Lane = {
    engine: id,
    state: live ? "same" : "not-confirmed",
    evidence: r.status === "done" ? r.evidence : undefined,
    summary: live ? text : `Predicted: ${text.charAt(0).toLowerCase()}${text.slice(1)}`,
    note: r.status === "done" ? r.note : undefined,
    results,
  };
  if (id === base) return { ...lane, summary: `Baseline. ${lane.summary}` };

  const b = resultOf(a, base);
  const differs = parts(a, base, id);
  // Until the baseline has an answer, nothing can be said to bend.
  if (b.status === "pending") return { ...lane, state: "pending", evidence: undefined };
  if (differs === null) return { ...lane, state: "not-confirmed", note: `${shortName(base)} has no answer to compare with` };
  if (differs) {
    // Both sides must have run for a difference to be a fact.
    if (live && !isPredicted(b)) return { ...lane, state: "differs" };
    const how = b.status === "error" ? `${shortName(base)} rejects the regex` : `unlike ${shortName(base)}`;
    return { ...lane, state: "not-confirmed", predictedDifference: true, summary: `${lane.summary}, ${how}` };
  }
  const relation = a.relations[id];
  if (live && !isPredicted(b)) return lane;
  if (relation === undefined) return { ...lane, state: "pending", evidence: undefined };
  switch (relation.kind) {
    case "same":
      return { ...lane, state: "same", evidence: proof(relation.crossChecked) };
    case "bounded":
      return { ...lane, state: "not-confirmed", evidence: { level: "bounded", label: `Checked up to length ${relation.maxLen}` } };
    case "differs":
      return { ...lane, state: "not-confirmed", split: relation.witness };
    case "unknown":
      return { ...lane, state: "not-confirmed", note: lane.note ?? relation.note };
  }
}

export function lanes(s: BenchState, a: Analysis): Lane[] {
  const base = baselineOf(s);
  return s.engines.map((id): Lane => {
    if (s.regex === "") return { engine: id, state: "idle", summary: "Waiting for a regex", results: [] };
    const r = resultOf(a, id);
    switch (r.status) {
      case "pending":
        return { engine: id, state: "pending", summary: "Checking", results: [] };
      case "unavailable":
        return { engine: id, state: "not-confirmed", summary: r.note, results: [] };
      case "error":
        return { engine: id, state: "error", summary: `${r.predicted ? "Predicted to reject" : "Rejects"} the regex: ${r.reason}`, results: [] };
      case "slow":
        return { engine: id, state: "slow", summary: `Stopped after ${r.ms} ms (budget ${r.budgetMs} ms)`, results: [] };
      case "unconfirmed":
      case "done":
        return answeredLane(s, a, r, base ?? id);
    }
  });
}

/** The sentence above the lanes, also announced by the live region. */
export function summary(s: BenchState, a: Analysis): string {
  if (s.engines.length === 0) return "Select an engine to see its beam.";
  if (s.regex === "") return "Waiting for a regex.";
  const rs = s.engines.map((id) => resultOf(a, id));
  const waiting = rs.filter((r) => r.status === "pending").length;
  if (waiting > 0) return waiting === rs.length ? `Checking ${plural(rs.length, "engine")}.` : `Checking ${waiting} of ${plural(rs.length, "engine")}.`;
  const name = (r: EngineResult) => shortName(r.engine);
  const rejects = rs.filter((r) => r.status === "error").map(name);
  const answered = rs.filter((r) => outcomes(r) !== null);
  const sentences: string[] = [];
  if (s.tests.length === 1 && answered.length > 0) {
    const yes = answered.filter((r) => outcomes(r)![0]?.matched).map(name);
    const no = answered.filter((r) => !outcomes(r)![0]?.matched).map(name);
    if (no.length === 0) sentences.push(yes.length === 1 ? `${yes[0]} matches` : yes.length === 2 ? `Both engines match` : `All ${yes.length} engines match`);
    else if (yes.length === 0) sentences.push(no.length === 1 ? `${no[0]} does not match` : `No engine matches`);
    else sentences.push(`${joinNames(yes)} ${yes.length === 1 ? "matches" : "match"}; ${joinNames(no)} ${no.length === 1 ? "does" : "do"} not`);
  } else if (s.tests.length > 1 && answered.length > 0) {
    const base = baselineOf(s);
    const differ = base ? answered.filter((r) => r.engine !== base && disagreements(a, base, r.engine).length > 0).map(name) : [];
    const agree = answered.length === 1 ? `${name(answered[0]!)} has an answer for every test string` : `${plural(answered.length, "engine")} agree on every test string`;
    sentences.push(differ.length === 0 || base === null ? agree : `${joinNames(differ)} ${differ.length === 1 ? "differs" : "differ"} from ${shortName(base)}`);
  }
  // A rejection is a disagreement too (the engines disagree on every input).
  if (rejects.length) sentences.push(`${joinNames(rejects)} ${rejects.length === 1 ? "rejects" : "reject"} the regex`);
  const slow = rs.filter((r) => r.status === "slow").map(name);
  if (slow.length) sentences.push(`${joinNames(slow)} ${slow.length === 1 ? "was" : "were"} stopped at the time budget`);
  return sentences.length ? `${sentences.join("; ")}.` : "No results.";
}

/** The engines whose answer is only a prediction. */
export function predictedEngines(s: BenchState, a: Analysis): string[] {
  return s.engines.filter((id) => isPredicted(resultOf(a, id))).map(shortName);
}

/** How many engines part from the baseline, for "2 of 4 engines disagree with JavaScript". */
export function disagreeCount(s: BenchState, a: Analysis): { disagree: number; of: number } {
  const base = baselineOf(s);
  const disagree = base === null || s.regex === "" ? 0 : s.engines.filter((id) => id !== base && parts(a, base, id) === true).length;
  return { disagree, of: s.engines.length };
}

/** The witness card for the first engine that parts from the baseline on a test string. */
export function witness(s: BenchState, a: Analysis, only?: EngineId): Witness | null {
  const base = baselineOf(s);
  if (!base) return null;
  const candidates = only ? [only] : s.engines.filter((id) => id !== base);
  for (const id of candidates) {
    const found = disagreements(a, base, id);
    if (found.length === 0) continue;
    const relation = a.relations[id];
    const length = relation?.kind === "differs" ? [...relation.witness].length : -1;
    // Prefer a test string that is as short as a difference can be.
    const shortest = found.find((i) => [...(s.tests[i] ?? "")].length === length);
    const idx = shortest ?? found[0]!;
    const ex = a.explanations.find((e) => e.test === idx);
    const pane = (e: EngineId) => {
      const r = resultOf(a, e);
      const o = outcomes(r)?.[idx];
      return { engine: e, matched: o?.matched ?? false, span: o?.span, raw: o?.raw ?? "", predicted: isPredicted(r) };
    };
    // The matching side first: it is the surprising one.
    const panes = [pane(id), pane(base)].sort((x, y) => Number(y.matched) - Number(x.matched));
    return {
      title: ex?.title ?? (panes.some((p) => p.predicted) ? "The engines are predicted to differ on this string" : "The engines read this string differently"),
      text: s.tests[idx] ?? "",
      shortest: shortest !== undefined,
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
