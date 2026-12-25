// The Bench state (spec: Layers → L3). The URL hash is the source of truth: state = f(URL).
// `normalize` turns anything (an old link, a hand-edited hash) into a valid state and never
// throws.
import { SHIPPED, type EngineId } from "../engines";
import type { Flavour, Operation } from "../types";

export const SCHEMA_VERSION = 1;
export const LIMITS = { regex: 10_000, tests: 50, testLength: 10_000 } as const;

export const LENS_MODES = ["tree", "nfa", "dfa", "product"] as const;
export type LensMode = (typeof LENS_MODES)[number];

/** What the Lens shows. `null` leaves the choice to the page (see lens/view.ts). */
export interface LensState {
  mode: LensMode;
  engine: Flavour | null;
  /** The other engine of a product. */
  against: Flavour | null;
  /** The string that is followed. */
  input: string | null;
}

/** The axes of the Stress chart. */
export interface StressState {
  logX: boolean;
  logY: boolean;
}

export interface BenchState {
  flavour: Flavour;
  regex: string;
  operation: Operation;
  /** Flag letters for the source flavour, e.g. "im". */
  flags: string;
  tests: string[];
  /** Selected engines, in display order. */
  engines: EngineId[];
  /** The engine bends are measured against; null = the first selected. */
  baseline: EngineId | null;
  lens: LensState;
  stress: StressState;
}

export const DEFAULT_STATE: BenchState = {
  flavour: "python",
  regex: "^\\d+$",
  operation: "search",
  flags: "",
  tests: ["123\n"],
  engines: SHIPPED.map((e) => e.id),
  baseline: null,
  lens: { mode: "dfa", engine: null, against: null, input: null },
  stress: { logX: true, logY: true },
};

const FLAVOURS: readonly Flavour[] = SHIPPED.map((e) => e.id as Flavour);
const OPERATIONS: readonly Operation[] = ["full", "search", "start"];
/** Inline flags each source flavour accepts (the core validates the combination). */
export const FLAGS: Record<Flavour, readonly string[]> = {
  js: ["i", "m", "s", "u", "v", "y"],
  python: ["i", "m", "s", "x", "a"],
  go: ["i", "m", "s", "U"],
  java: ["i", "m", "s", "x", "u", "d"],
  pcre2: ["i", "m", "s", "x", "U", "n", "J", "a"],
  rust: ["i", "m", "s", "x", "U", "R"],
};

const isString = (x: unknown): x is string => typeof x === "string";

function normalizeLens(input: unknown): LensState {
  const o = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>;
  const flavour = (x: unknown) => (FLAVOURS.includes(x as Flavour) ? (x as Flavour) : null);
  return {
    mode: LENS_MODES.includes(o.mode as LensMode) ? (o.mode as LensMode) : DEFAULT_STATE.lens.mode,
    engine: flavour(o.engine),
    against: flavour(o.against),
    input: isString(o.input) ? o.input.slice(0, LIMITS.testLength) : null,
  };
}

function normalizeStress(input: unknown): StressState {
  const o = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>;
  const axis = (x: unknown, otherwise: boolean) => (typeof x === "boolean" ? x : otherwise);
  return { logX: axis(o.logX, DEFAULT_STATE.stress.logX), logY: axis(o.logY, DEFAULT_STATE.stress.logY) };
}

export function normalize(input: unknown): BenchState {
  const o = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>;
  const flavour = FLAVOURS.includes(o.flavour as Flavour) ? (o.flavour as Flavour) : DEFAULT_STATE.flavour;
  const regex = isString(o.regex) ? o.regex.slice(0, LIMITS.regex) : DEFAULT_STATE.regex;
  const operation = OPERATIONS.includes(o.operation as Operation) ? (o.operation as Operation) : DEFAULT_STATE.operation;
  const allowed = FLAGS[flavour];
  const flags = isString(o.flags) ? [...new Set([...o.flags].filter((c) => allowed.includes(c)))].join("") : "";
  const tests = Array.isArray(o.tests)
    ? o.tests.filter(isString).slice(0, LIMITS.tests).map((t) => t.slice(0, LIMITS.testLength))
    : [...DEFAULT_STATE.tests];
  const shipped = SHIPPED.map((e) => e.id);
  const engines = Array.isArray(o.engines)
    ? shipped.filter((id) => (o.engines as unknown[]).includes(id))
    : [...DEFAULT_STATE.engines];
  const baseline = engines.includes(o.baseline as EngineId) ? (o.baseline as EngineId) : null;
  return { flavour, regex, operation, flags, tests, engines, baseline, lens: normalizeLens(o.lens), stress: normalizeStress(o.stress) };
}

export function sameState(a: BenchState, b: BenchState): boolean {
  return JSON.stringify(normalize(a)) === JSON.stringify(normalize(b));
}
