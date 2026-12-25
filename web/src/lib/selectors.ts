// Selectors (spec: L4): pure functions from state + analysis to what the page shows. No
// component computes a verdict itself.
import { baselineOf } from "./state/actions";
import type { BenchState } from "./state/schema";
import { engine, type EngineId } from "./engines";
import type { Analysis, EnginePane, EngineResult, Evidence, Lane, Span, TestOutcome, Witness } from "./types";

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
const isPredicted = (r: EngineResult) => r.status === "unconfirmed" || (r.status === "error" && r.version === undefined);

/** Both engines ran on a string of their own and differed, although no test string shows it. */
function shownElsewhere(a: Analysis, id: EngineId) {
  const r = a.relations[id];
  return r?.kind === "differs" ? r.shown : undefined;
}

/** Does `id` part from the baseline, on a string or by rejecting the regex? Null while either
 *  has no answer. */
function parts(a: Analysis, base: EngineId, id: EngineId): boolean | null {
  const [x, y] = [resultOf(a, base), resultOf(a, id)];
  const answered = (r: EngineResult) => r.status === "error" || outcomes(r) !== null;
  if (!answered(x) || !answered(y)) return null;
  if (x.status === "error" || y.status === "error") return x.status !== y.status;
  return disagreements(a, base, id).length > 0 || shownElsewhere(a, id) !== undefined;
}

/** The first test string on which two engines match the same text with different groups. */
function groupsDiffer(x: TestOutcome[], y: TestOutcome[]): number {
  return x.findIndex((o, i) => o.groups && y[i]?.groups && JSON.stringify(o.groups) !== JSON.stringify(y[i].groups));
}

const proof = (crossChecked: boolean): Evidence =>
  crossChecked ? { level: "proved", label: "Proved for all strings" } : { level: "proved", label: "Proved, one construction", caveat: "The second automaton construction could not repeat the proof" };

type Answered = EngineResult & { tests: TestOutcome[] };

function answeredLane(a: Analysis, r: Answered, base: EngineId): Lane {
  const id = r.engine;
  const ran = r.status === "done";
  const text = matchSummary(r.tests);
  const lane: Lane = {
    engine: id,
    state: ran ? "same" : "not-confirmed",
    evidence: ran ? r.evidence : undefined,
    ran: ran ? r.version : undefined,
    summary: ran ? text : `Predicted: ${text.charAt(0).toLowerCase()}${text.slice(1)}`,
    note: r.status === "done" || r.status === "unconfirmed" ? r.note : undefined,
    hasWitness: false,
  };
  if (id === base) return { ...lane, summary: `Baseline. ${lane.summary}` };

  const b = resultOf(a, base);
  // Until the baseline has an answer, nothing can be said to bend.
  if (b.status === "pending") return { ...lane, state: "pending", evidence: undefined };
  if (parts(a, base, id) === null) return { ...lane, state: "not-confirmed", note: `${shortName(base)} has no answer to compare with` };
  // Both sides must have run for a difference to be a fact.
  const bothRan = ran && !isPredicted(b);
  if (b.status === "error" || disagreements(a, base, id).length > 0) {
    const hasWitness = b.status !== "error";
    if (bothRan) return { ...lane, state: "differs", hasWitness };
    const how = hasWitness ? `unlike ${shortName(base)}` : `${shortName(base)} rejects the regex`;
    return { ...lane, state: "not-confirmed", hasWitness, predictedDifference: true, summary: `${lane.summary}, ${how}` };
  }

  // No test string tells them apart: what is known about every other string?
  const relation = a.relations[id];
  if (relation === undefined) return { ...lane, state: "pending", evidence: undefined };
  const n = r.tests.length;
  const tested: Evidence | undefined = bothRan && n > 0 ? { level: "tested", label: `No difference in ${plural(n, "string")}` } : undefined;
  const group = bothRan ? groupsDiffer(outcomes(b) ?? [], r.tests) : -1;
  const note = lane.note ?? (group < 0 ? undefined : `Matches the same text as ${shortName(base)}, but the groups differ on test string ${group + 1}`);
  switch (relation.kind) {
    case "same":
      return { ...lane, state: "same", evidence: proof(relation.crossChecked), note };
    case "bounded":
      return { ...lane, state: bothRan ? "same" : "not-confirmed", evidence: { level: "bounded", label: `Checked up to length ${relation.maxLen}` }, note };
    case "differs":
      if (relation.shown) return { ...lane, state: "differs", evidence: relation.shown.engine.evidence, hasWitness: true, split: { text: relation.witness, shown: true }, note };
      return { ...lane, state: "not-confirmed", evidence: tested, split: { text: relation.witness, shown: false }, note };
    case "unknown":
      return { ...lane, state: tested ? "same" : "not-confirmed", evidence: tested, note: note ?? relation.note };
  }
}

export function lanes(s: BenchState, a: Analysis): Lane[] {
  const base = baselineOf(s);
  return s.engines.map((id): Lane => {
    const lane = { engine: id, hasWitness: false };
    if (s.regex === "") return { ...lane, state: "idle", summary: "Waiting for a regex" };
    const r = resultOf(a, id);
    switch (r.status) {
      case "pending":
        return { ...lane, state: "pending", summary: "Checking" };
      case "unavailable":
        return { ...lane, state: "not-confirmed", summary: r.note };
      case "error":
        return { ...lane, state: "error", ran: r.version, evidence: r.evidence, summary: `${isPredicted(r) ? "Predicted to reject" : "Rejects"} the regex: ${r.reason}` };
      case "slow":
        return { ...lane, state: "slow", summary: `Stopped after ${r.ms} ms (budget ${r.budgetMs} ms)` };
      case "unconfirmed":
      case "done":
        return answeredLane(a, r, base ?? id);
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
  // Engines that agree on every test string and still differ.
  const from = baselineOf(s);
  const elsewhere = from === null ? [] : answered.filter((r) => r.engine !== from && disagreements(a, from, r.engine).length === 0 && shownElsewhere(a, r.engine)).map(name);
  if (from !== null && elsewhere.length) sentences.push(`${joinNames(elsewhere)} ${elsewhere.length === 1 ? "differs" : "differ"} from ${shortName(from)} on other strings`);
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

/** The witness card: the first difference between the baseline and `only`, or any engine. */
export function witness(s: BenchState, a: Analysis, only?: EngineId): Witness | null {
  const base = baselineOf(s);
  if (!base) return null;
  // The matching side first: it is the surprising one.
  const order = (panes: EnginePane[]) => panes.sort((x, y) => Number(y.outcome.matched) - Number(x.outcome.matched));
  const candidates = only ? [only] : s.engines.filter((id) => id !== base);
  for (const id of candidates) {
    const relation = a.relations[id];
    const found = disagreements(a, base, id);
    if (found.length === 0) {
      const shown = shownElsewhere(a, id);
      if (relation?.kind !== "differs" || !shown) continue;
      return {
        title: `${shortName(id)} and ${shortName(base)} differ on a string you have not tested`,
        text: relation.witness,
        shortest: true,
        why: "",
        specHref: "",
        panes: order([{ engine: id, outcome: shown.engine.outcome, ran: shown.engine }, { engine: base, outcome: shown.baseline.outcome, ran: shown.baseline }]),
      };
    }
    const length = relation?.kind === "differs" ? [...relation.witness].length : -1;
    // Prefer a test string that is as short as a difference can be.
    const shortest = found.find((i) => [...(s.tests[i] ?? "")].length === length);
    const idx = shortest ?? found[0]!;
    const ex = a.explanations.find((e) => e.test === idx);
    const pane = (e: EngineId): EnginePane => {
      const r = resultOf(a, e);
      return { engine: e, outcome: outcomes(r)?.[idx] ?? { matched: false }, ran: r.status === "done" ? { version: r.version, evidence: r.evidence } : undefined };
    };
    const panes = order([pane(id), pane(base)]);
    return {
      title: ex?.title ?? (panes.every((p) => p.ran) ? "The engines read this string differently" : "The engines are predicted to differ on this string"),
      text: s.tests[idx] ?? "",
      shortest: shortest !== undefined,
      why: ex?.why ?? "",
      specHref: ex?.specHref ?? "",
      panes,
    };
  }
  return null;
}

export interface SpectrumRow {
  engine: EngineId;
  /** What the engine did with the test string; a prediction has no span. */
  outcome: "match" | "no match" | "predicted match" | "predicted no match" | "no answer";
  span: Span | null;
  groups: (Span | null)[];
  differs: boolean;
}

/** The Spectrum strip: per test string, where each engine matched. */
export function spectrum(s: BenchState, a: Analysis): { test: string; rows: SpectrumRow[] }[] {
  const base = baselineOf(s);
  const differ = new Map(s.engines.map((id) => [id, base === null || id === base ? [] : disagreements(a, base, id)]));
  return s.tests.map((test, i) => ({
    test,
    rows: s.engines.map((id) => {
      const r = resultOf(a, id);
      const o = outcomes(r)?.[i];
      const outcome = !o ? "no answer" : (`${isPredicted(r) ? "predicted " : ""}${o.matched ? "match" : "no match"}` as const);
      return { engine: id, outcome, span: o?.span ?? null, groups: o?.groups ?? [], differs: differ.get(id)!.includes(i) };
    }),
  }));
}
