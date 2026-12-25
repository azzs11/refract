import ELK from "elkjs/lib/elk.bundled.js";
import { describe, expect, it } from "vitest";
import type { Graph } from "../core/api";
import { reduce } from "../state/actions";
import { decodeHash, encodeHash } from "../state/hash";
import { DEFAULT_STATE, normalize, type BenchState } from "../state/schema";
import { RADIUS, fromElk, rounded, toElk } from "./layout";
import { ofGraph, ofTree, shorten, toDot } from "./picture";
import { toSvg } from "./svg";
import { caption, inputs, legend, omission, problem, summary, viewOf } from "./view";

const s0 = normalize(DEFAULT_STATE);
const s = (over: Partial<BenchState>) => normalize({ ...s0, ...over });
const lens = (value: Partial<BenchState["lens"]>, from = s0) => reduce(from, { type: "lens", value });

// (a|b)*c on "ac"
const dfa: Graph = {
  start: 0,
  omitted: true,
  states: [{ accepting: false, sides: null }, { accepting: true, sides: null }],
  edges: [
    { from: 0, to: 0, kind: "read", label: "[ab]" },
    { from: 0, to: 1, kind: "read", label: "c" },
  ],
  steps: [
    { read: null, states: [0], edges: [], rest: "[ab]*c" },
    { read: "a", states: [0], edges: [0], rest: "[ab]*c" },
    { read: "c", states: [1], edges: [1], rest: "ε" },
  ],
};

describe("the Lens in the link", () => {
  it("survives the hash, and is absent by default", () => {
    expect(encodeHash(s0)).toBe("");
    const to = lens({ mode: "product", engine: "js", against: "go", input: "\n" });
    expect(decodeHash(encodeHash(to)).state).toEqual(to);
    expect(decodeHash(encodeHash(lens({ input: "" }))).state.lens.input).toBe("");
  });
  it("ignores what it does not know", () => {
    expect(normalize({ ...s0, lens: { mode: "x", engine: "perl", against: 3, input: {} } }).lens).toEqual(DEFAULT_STATE.lens);
    expect(normalize({ ...s0, lens: "x" }).lens).toEqual(DEFAULT_STATE.lens);
  });
  it("forgets the followed string when an example replaces the regex", () => {
    expect(reduce(lens({ input: "x" }), { type: "example", value: { regex: "a" } }).lens).toEqual(DEFAULT_STATE.lens);
  });
});

describe("viewOf", () => {
  it("starts with the baseline and the first test string", () => {
    expect(viewOf(s0)).toEqual({ mode: "dfa", engine: "js", against: "python", input: "123\n" });
    expect(viewOf(s({ baseline: "go" }))).toMatchObject({ engine: "go", against: "js" });
    expect(viewOf(s({ engines: [], tests: [] }))).toMatchObject({ engine: "python", against: "js", input: "" });
  });
  it("follows the shortest difference in a product unless told otherwise", () => {
    expect(viewOf(lens({ mode: "product" })).input).toBeNull();
    expect(viewOf(lens({ mode: "product", input: "" })).input).toBe("");
  });
  it("never compares an engine with itself", () => {
    expect(viewOf(lens({ engine: "python", against: "python" }))).toMatchObject({ engine: "python", against: "js" });
  });
  it("offers each string once", () => {
    expect(inputs(s({ tests: ["a", "a", "b"] }))).toEqual(["a", "b"]);
    expect(inputs(lens({ input: "c" }))).toEqual(["123\n", "c"]);
    expect(inputs(s({ tests: [] }))).toEqual([""]);
  });
});

describe("words", () => {
  const v = viewOf(s0);
  it("names the derivative at each step", () => {
    expect(caption(v, dfa, 0, true)).toBe("Nothing read yet: the text must match [ab]*c. If the text ended here: no match.");
    expect(caption(v, dfa, 1, true)).toBe("Derivative of [ab]*c by a: [ab]*c. If the text ended here: no match.");
    expect(caption(v, dfa, 2, true)).toBe("Derivative of [ab]*c by c: ε. The text ends here: match.");
    const arabic = { ...dfa, steps: dfa.steps.map((x) => (x.read === "a" ? { ...x, read: "٠" } : x)) };
    expect(caption(v, arabic, 1, true)).toContain("by ٠ (U+0660): ");
    // Only the start of a long text is followed.
    expect(caption(v, dfa, 2, false)).toContain("If the text ended here");
  });
  it("says where a derivative is too long to write", () => {
    const long = { ...dfa, steps: dfa.steps.map((x, i) => (i === 1 ? { ...x, rest: null } : x)) };
    expect(caption(v, long, 1, true)).toBe("Read a: state 0. If the text ended here: no match.");
    expect(caption(v, long, 2, true)).toBe("Read c: the rest must match ε. The text ends here: match.");
  });
  it("lists the states of an NFA, or says that none is left", () => {
    const nfa = viewOf(lens({ mode: "nfa" }));
    const g = { ...dfa, steps: [{ read: null, states: [0, 1], edges: [], rest: null }, { read: "\n", states: [], edges: [], rest: null }] };
    expect(caption(nfa, g, 0, true)).toBe("Nothing read yet: in states 0 and 1. If the text ended here: match.");
    expect(caption(nfa, g, 1, true)).toBe("Read \\n: no state is left, so nothing can match any more.");
  });
  it("says which engine matches in a product", () => {
    const p = viewOf(lens({ mode: "product", engine: "js", against: "python" }));
    const g: Graph = { ...dfa, states: [{ accepting: false, sides: [false, false] }, { accepting: true, sides: [false, true] }] };
    expect(caption(p, g, 0, true)).toContain("both do not match");
    expect(caption(p, g, 2, true)).toBe("Read c: state 1. The text ends here: JavaScript does not match, Python re matches.");
    expect(summary(p, g, "c")).toContain("only one of them matches");
    expect(summary(p, g, null)).toContain("match the same strings");
  });
  it("explains the signs that are used", () => {
    expect(legend("Σ*^a")).toBe("Σ is any character");
    expect(legend("a|b")).toBe("");
  });
  it("says whose problem it is", () => {
    const p = viewOf(lens({ mode: "product", engine: "js", against: "go" }));
    expect(problem(p, { kind: "syntax", message: "no", side: "b" })).toBe("Go (RE2) rejects the regex: no.");
    expect(problem(p, { kind: "syntax", message: "no", side: "a" })).toMatch(/^JavaScript/);
    for (const mode of ["nfa", "dfa", "product"] as const) expect(omission(viewOf(lens({ mode })))).not.toBe("");
  });
});

describe("the picture", () => {
  const p = ofGraph(dfa);
  it("is written as Graphviz", () => {
    expect(toDot(p)).toBe(`digraph refract {
  rankdir=LR;
  start [shape=point];
  start -> 0;
  0 [shape=circle, label="0"];
  1 [shape=doublecircle, label="1"];
  0 -> 0 [label="[ab]"];
  0 -> 1 [label="c"];
}
`);
    const odd = { ...p, edges: [{ from: 0, to: 1, kind: "empty" as const, label: 'a"\\' }] };
    expect(toDot(odd)).toContain('0 -> 1 [label="a\\"\\\\", style=dashed];');
  });
  it("is placed left to right by ELK, with every edge ending on its circles", async () => {
    const at = fromElk(p, await new ELK().layout(toElk(p)));
    expect(at.nodes[0]!.x).toBeLessThan(at.nodes[1]!.x);
    p.edges.forEach((e, i) => {
      const { line, head, label } = at.edges[i]!;
      const start = /^M([\d.-]+) ([\d.-]+)/.exec(line)!;
      const tip = /^M([\d.-]+) ([\d.-]+)/.exec(head)!;
      const off = (m: RegExpExecArray, q: number) => Math.hypot(Number(m[1]) - at.nodes[q]!.x - RADIUS, Number(m[2]) - at.nodes[q]!.y - RADIUS);
      expect(off(start, e.from)).toBeCloseTo(RADIUS, 0);
      expect(off(tip, e.to)).toBeCloseTo(RADIUS, 0);
      expect(label).not.toBeNull();
    });
    const svg = toSvg({ ...p, edges: p.edges.map((e) => ({ ...e, label: "<&" })) }, at, { paper: "white", ink: "black", muted: "gray" });
    expect(svg).toContain("&lt;&amp;");
    expect(svg.match(/<circle/g)).toHaveLength(3);
  });
  it("draws a parse tree as boxes", async () => {
    const t = ofTree([{ parent: null, label: "sequence", span: [0, 2] }, { parent: 0, label: "a", span: [0, 1] }, { parent: 0, label: "b", span: [1, 2] }]);
    const at = fromElk(t, await new ELK().layout(toElk(t)));
    expect(at.entry).toBeNull();
    expect(at.nodes[1]!.y).toBeLessThan(at.nodes[2]!.y); // in reading order
    expect(toDot(t)).toContain('0 [shape=box, label="sequence"];');
  });
  it("shortens long labels and rounds corners", () => {
    expect(shorten("a".repeat(40))).toHaveLength(26);
    expect(rounded([{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }])).toBe("M0 0L14 0Q20 0 20 6L20 20");
    expect(rounded([])).toBe("");
  });
});
