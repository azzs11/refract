// Shapes shared by the store, the analysis, the selectors and the components.
import type { EngineId } from "./engines";

export type Operation = "full" | "search" | "start";
export type Flavour = "js" | "python" | "go" | "java";

/** Lane states (spec: Bench → Lane states). Every lane is in exactly one. */
export type LaneState = "idle" | "pending" | "same" | "differs" | "error" | "slow" | "not-confirmed";

/** Evidence levels (spec: Results → Evidence levels). One per verdict. */
export type EvidenceLevel = "proved" | "confirmed" | "recorded" | "bounded" | "tested";

export interface Evidence {
  level: EvidenceLevel;
  /** E.g. "Recorded on Go 1.27.4", "Checked up to length 8". */
  label: string;
}

export interface TestResult {
  /** The test string's index in the input list. */
  index: number;
  matched: boolean;
  /** Match span in code points, when matched. */
  span?: [number, number];
}

export interface Lane {
  engine: EngineId;
  state: LaneState;
  evidence?: Evidence;
  /** One-line summary, e.g. "matches 1 of 1 test string". */
  summary: string;
  results: TestResult[];
  /** A model predicts a difference, but no engine has shown it. */
  predictedDifference?: boolean;
  /** The shortest string on which this engine and the baseline part, when no test string
   *  shows a difference. */
  split?: string;
  /** Something the reader should know about how far the verdict goes. */
  note?: string;
}

export interface EnginePane {
  engine: EngineId;
  matched: boolean;
  span?: [number, number];
  /** The call and the engine's own output; empty for a prediction. */
  raw: string;
  /** This is what the model says; the engine has not run. */
  predicted: boolean;
}

export interface Witness {
  /** Plain sentence naming the construct. */
  title: string;
  text: string;
  /** No shorter string separates the two engines. */
  shortest: boolean;
  why: string;
  specHref: string;
  /** The engines on each side of the bend. */
  panes: EnginePane[];
}

export interface BenchView {
  flavour: Flavour;
  regex: string;
  operation: Operation;
  flags: string;
  tests: string[];
  engines: EngineId[];
  baseline: EngineId;
  lanes: Lane[];
  summary: string;
  witness: Witness | null;
}

// ---------------------------------------------------------------- analysis results (L1/L2)

/** One engine's outcome on one test string. */
export interface TestOutcome {
  matched: boolean;
  span?: [number, number];
  /** The engine's own output, e.g. `<re.Match object; span=(0, 3), match='123'>`. */
  raw?: string;
}

/** What is known about one engine. */
export type EngineResult =
  | { engine: EngineId; status: "pending" }
  /** Neither the engine nor its model has an answer. */
  | { engine: EngineId; status: "unavailable"; note: string }
  /** The real engine ran. */
  | { engine: EngineId; status: "done"; tests: TestOutcome[]; evidence: Evidence; note?: string }
  /** The model's prediction; the real engine has not run. */
  | { engine: EngineId; status: "unconfirmed"; tests: TestOutcome[] }
  /** The engine (or, if `predicted`, its model) rejects the regex. */
  | { engine: EngineId; status: "error"; reason: string; predicted?: boolean }
  | { engine: EngineId; status: "slow"; ms: number; budgetMs: number };

/** How an engine relates to the baseline over every string, not only the test strings. */
export type Relation =
  /** Proved. `crossChecked`: the second automaton construction agrees. */
  | { kind: "same"; crossChecked: boolean }
  /** Not regular: no difference on any string up to `maxLen` characters. */
  | { kind: "bounded"; maxLen: number }
  /** `witness` is a shortest string on which they differ. */
  | { kind: "differs"; witness: string; baselineMatches: boolean }
  | { kind: "unknown"; note: string };

/** The construct behind a difference. */
export interface Explanation {
  /** The test string it is about. */
  test: number;
  title: string;
  why: string;
  specHref: string;
}

export interface Analysis {
  results: EngineResult[];
  /** By engine, against the baseline. Absent: not known yet. */
  relations: Partial<Record<EngineId, Relation>>;
  explanations: Explanation[];
  /** Time spent in WebAssembly, once everything is in. */
  ms?: number;
}
