// Shapes shared by the store, the analysis, the selectors and the components.
import type { EngineId } from "./engines";

export type Operation = "full" | "search" | "start";
export type Flavour = "js" | "python" | "go" | "java" | "pcre2" | "rust";

/** Lane states (spec: Bench → Lane states). Every lane is in exactly one. */
export type LaneState = "idle" | "pending" | "same" | "differs" | "error" | "slow" | "not-confirmed";

/** Evidence levels (spec: Results → Evidence levels). One per verdict. */
export type EvidenceLevel = "proved" | "confirmed" | "recorded" | "bounded" | "tested";

export interface Evidence {
  level: EvidenceLevel;
  /** E.g. "Recorded on Go 1.27.4", "Checked up to length 8". */
  label: string;
  /** What this verdict lacks that the level promises. */
  caveat?: string;
}

/** Start and end in code points. */
export type Span = [number, number];

export interface Lane {
  engine: EngineId;
  state: LaneState;
  evidence?: Evidence;
  /** One-line summary, e.g. "matches 1 of 1 test string". */
  summary: string;
  /** The engine and version that ran; absent when only its model answered. */
  ran?: string;
  /** There is a difference to show in the witness drawer, shown by engines or predicted. */
  hasWitness: boolean;
  /** A model predicts a difference, but no engine has shown it. */
  predictedDifference?: boolean;
  /** A shortest string on which this engine and the baseline part, when no test string shows a
   *  difference. `shown`: both engines have run on it. */
  split?: { text: string; shown: boolean };
  /** Something the reader should know about how far the verdict goes. */
  note?: string;
}

export interface EnginePane {
  engine: EngineId;
  outcome: TestOutcome;
  /** What ran and how we know; absent for a prediction. */
  ran?: { version: string; evidence: Evidence };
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

// ---------------------------------------------------------------- analysis results (L1/L2)

/** One engine's outcome on one test string. */
export interface TestOutcome {
  matched: boolean;
  span?: Span;
  /** The capture groups from 1 on; null for a group that took no part. Absent: there are none,
   *  or the outcome is a prediction. */
  groups?: (Span | null)[];
  /** The call and the engine's own output, e.g. `<re.Match object; span=(0, 3), match='123'>`. */
  raw?: string;
}

/** What is known about one engine. */
export type EngineResult =
  | { engine: EngineId; status: "pending" }
  /** Neither the engine nor its model has an answer. */
  | { engine: EngineId; status: "unavailable"; note: string }
  /** The real engine ran. `note`: it contradicts its model. */
  | { engine: EngineId; status: "done"; tests: TestOutcome[]; version: string; evidence: Evidence; note?: string }
  /** The model's prediction; the real engine has not run. */
  | { engine: EngineId; status: "unconfirmed"; tests: TestOutcome[]; note?: string }
  /** The engine rejects the regex, or its model does (no `version`). */
  | { engine: EngineId; status: "error"; reason: string; version?: string; evidence?: Evidence }
  | { engine: EngineId; status: "slow"; ms: number; budgetMs: number };

/** One run of a real engine on one string. */
export interface Ran {
  outcome: TestOutcome;
  version: string;
  evidence: Evidence;
}

/** How an engine relates to the baseline over every string, not only the test strings. */
export type Relation =
  /** Proved. `crossChecked`: the second automaton construction agrees. */
  | { kind: "same"; crossChecked: boolean }
  /** Not regular: no difference on any string up to `maxLen` characters. */
  | { kind: "bounded"; maxLen: number }
  /** `witness` is a shortest string on which the models differ. `shown`: both engines ran on it
   *  and did differ. */
  | { kind: "differs"; witness: string; shown?: { baseline: Ran; engine: Ran } }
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
