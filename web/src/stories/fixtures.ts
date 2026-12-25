// Data for the stories: one regex, and what the engines do with it. Lanes, strips and witnesses
// come from the selectors, so a story shows what the Bench would.
import { createRawSnippet } from "svelte";
import type { Graph } from "$lib/core/api";
import { engine, type EngineId } from "$lib/engines";
import { Layouter } from "$lib/lens/layout";
import { ofGraph, ofTree, type Picture } from "$lib/lens/picture";
import { lanes, spectrum, witness } from "$lib/selectors";
import { DEFAULT_STATE, normalize, type BenchState } from "$lib/state/schema";
import { BenchStore } from "$lib/state/store.svelte";
import type { Analysis, EngineResult, Evidence, Relation, TestOutcome } from "$lib/types";

export const html = (markup: string) => createRawSnippet(() => ({ render: () => markup }));
export const nothing = () => {};

export const RECORDED: Evidence = { level: "recorded", label: "Recorded on CPython 3.15.2" };
export const LIVE: Evidence = { level: "confirmed", label: "Confirmed live" };

export const state = (change: Partial<BenchState> = {}): BenchState => normalize({ ...DEFAULT_STATE, ...change });

/** A store that is not connected to the address bar. */
export function store(change: Partial<BenchState> = {}, connected = true): BenchStore {
  const s = new BenchStore();
  s.state = state(change);
  s.connected = connected;
  return s;
}

const yes: TestOutcome = { matched: true, span: [0, 3], raw: "<re.Match object; span=(0, 3), match='123'>" };
const no: TestOutcome = { matched: false, raw: "null" };
const ran = (id: EngineId, tests: TestOutcome[], evidence: Evidence, version: string): EngineResult => ({ engine: id, status: "done", tests, version, evidence });
const predicted = (id: EngineId, matched: boolean): EngineResult => ({ engine: id, status: "unconfirmed", tests: [{ matched }] });

const SPLITS: Relation = { kind: "differs", witness: "0\n" };
const analysis = (results: EngineResult[], relations: Analysis["relations"] = {}): Analysis => ({
  results,
  relations,
  explanations: [{ test: 0, title: "$ before a final newline", why: "In Python, `$` also matches just before a newline at the end of the text.", specHref: "https://example.com/spec" }],
});

const js = ran("js", [no], LIVE, "This browser");
export const settled = analysis([js, ran("python", [yes], RECORDED, "CPython 3.15.2"), ran("go", [no], { level: "recorded", label: "Recorded on Go 1.27.4" }, "Go 1.27.4")], { python: SPLITS, go: { kind: "same", crossChecked: true } });

/** The lane of one engine, next to JavaScript, which is the baseline. */
export function lane(result: EngineResult, relation?: Relation) {
  const id = result.engine;
  const s = state({ engines: ["js", id] });
  const l = lanes(s, analysis([js, result], relation ? { [id]: relation } : {})).find((x) => x.engine === id);
  if (!l) throw new Error(`no lane for ${id}`);
  return { engine: engine(id), lane: l, baseline: false, onwitness: nothing, onsplit: nothing };
}
/** JavaScript's own lane, once it has run. */
export const baselineLane = lanes(state({ engines: ["js", "python", "go"] }), settled)[0]!;
export const results = { yes, no, ran, predicted, SPLITS };

export const strips = (a: Analysis = settled) => spectrum(state({ engines: ["js", "python", "go"] }), a);
export function witnessOf(a: Analysis = settled) {
  const w = witness(state({ engines: ["js", "python", "go"] }), a);
  if (!w) throw new Error("no witness");
  return w;
}

/** The minimal DFA of (a|b)*c, and the walk of "abc" through it. */
export const GRAPH: Graph = {
  start: 0,
  omitted: true,
  states: [{ accepting: false, sides: null }, { accepting: true, sides: null }],
  edges: [{ from: 0, to: 0, kind: "read", label: "[ab]" }, { from: 0, to: 1, kind: "read", label: "c" }],
  steps: [
    { read: null, states: [0], edges: [], rest: "(a|b)*c" },
    { read: "a", states: [0], edges: [0], rest: "(a|b)*c" },
    { read: "b", states: [0], edges: [0], rest: "(a|b)*c" },
    { read: "c", states: [1], edges: [1], rest: null },
  ],
};
export const TREE = ofTree([
  { parent: null, label: "sequence", span: [0, 7] },
  { parent: 0, label: "*", span: [0, 6] },
  { parent: 1, label: "a or b", span: [0, 5] },
  { parent: 0, label: "c", span: [6, 7] },
]);
export const DFA = ofGraph(GRAPH);

/** For a story's `loaders`: the places of a picture, from the real layout. */
export const place = (picture: Picture) => async () => {
  const layouter = new Layouter();
  try {
    return { placed: await layouter.place(picture) };
  } finally {
    layouter.dispose();
  }
};
