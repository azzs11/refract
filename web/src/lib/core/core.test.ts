// The analysis with a scripted core, and the live engine for real (Node's V8 is a RegExp too).
import { describe, expect, it } from "vitest";
import { reduce } from "../state/actions";
import { DEFAULT_STATE, normalize, type BenchState } from "../state/schema";
import type { Analysis } from "../types";
import { analyse, type Deps } from "./analyse";
import type { CorePattern, RelationReply, Reply } from "./api";
import { runLive } from "./live";
import { flagsFor, patternFor, regexRange } from "./patterns";

const s0 = normalize(DEFAULT_STATE);

describe("patternFor", () => {
  const s = (over: Partial<BenchState>) => normalize({ ...s0, ...over });
  it("writes the flags each engine's way", () => {
    const p = s({ flavour: "python", regex: "a", flags: "im" });
    expect(["js", "python", "go", "java"].map((f) => patternFor(p, f as "js").text)).toEqual(["/a/im", "(?im)a", "(?im)a", "(?im)a"]);
  });
  it("keeps a flag where it means something else, or nothing, at home", () => {
    expect(flagsFor(s({ flavour: "python", flags: "xa" }), "java")).toBe("x");
    expect(flagsFor(s({ flavour: "js", flags: "iu" }), "java")).toBe("i"); // Java's u is something else
    expect(flagsFor(s({ flavour: "java", flags: "iu" }), "js")).toBe("i");
  });
  it("does not read a regex that looks like a literal as one", () => {
    expect(patternFor(s({ regex: "/a/i" }), "js").text).toBe("//a/i/");
  });
  it("maps byte spans to the regex the user typed", () => {
    const p = patternFor(s({ regex: "é(b", flags: "i" }), "python"); // (?i)é(b
    expect(regexRange(p, "é(b", [6, 7])).toEqual([1, 2]);
    expect(regexRange(p, "é(b", [0, 99])).toEqual([0, 3]);
  });
});

describe("runLive", () => {
  const run = (regex: string, operation: "full" | "search" | "start", tests: string[], flags = "") => runLive({ regex, flags, operation, tests });
  const matched = (r: ReturnType<typeof run>) => (r.status === "done" ? r.tests.map((t) => t.matched) : r.status);
  it("runs each operation", () => {
    expect(matched(run("\\d+", "search", ["x12", "12x", "12"]))).toEqual([true, true, true]);
    expect(matched(run("\\d+", "start", ["x12", "12x", "12"]))).toEqual([false, true, true]);
    expect(matched(run("\\d+", "full", ["x12", "12x", "12"]))).toEqual([false, false, true]);
    expect(matched(run("a|ab", "full", ["ab"]))).toEqual([true]);
    expect(matched(run("^b$", "full", ["a\nb", "b"], "m"))).toEqual([false, true]);
  });
  it("counts characters, not UTF-16 units", () => {
    const r = run("b", "search", ["😀b"]);
    expect(r.status === "done" && r.tests[0]!.span).toEqual([1, 2]);
  });
  it("starts every test string afresh, sticky or not", () => {
    expect(matched(run("a", "search", ["a", "a", "ba"], "y"))).toEqual([true, true, false]);
  });
  it("gives the reason for a rejection, and sees errors that wrapping would hide", () => {
    expect(run("(", "search", [])).toEqual({ status: "rejected", message: "Unterminated group" });
    expect(run("a\\", "full", []).status).toBe("rejected");
  });
});

/** A core that answers from tables; `$` and `\n` behave as in the default example. */
function deps(over: { predict?: (p: CorePattern) => Reply<{ matches: boolean[] }>; relate?: (b: CorePattern) => RelationReply } = {}): Deps & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    core: {
      predict: async (p, _op, tests) => {
        calls.push(`predict ${p.flavour}`);
        return { value: over.predict?.(p) ?? { ok: true, matches: tests.map(() => p.flavour === "python" || p.flavour === "java") }, ms: 2 };
      },
      relate: async (a, b) => {
        calls.push(`relate ${a.flavour} ${b.flavour}`);
        return { value: over.relate?.(b) ?? { ok: true, relation: "same", cross_checked: true }, ms: 3 };
      },
    },
    live: async (r) => runLive(r),
  };
}
async function finish(s: BenchState, d: Deps, signal = new AbortController().signal): Promise<Analysis[]> {
  const seen: Analysis[] = [];
  await analyse(s, d, (a) => seen.push(a), signal);
  return seen;
}
const last = (xs: Analysis[]) => xs[xs.length - 1]!;
const status = (a: Analysis) => Object.fromEntries(a.results.map((r) => [r.engine, r.status]));

describe("analyse", () => {
  it("runs JavaScript, predicts the others and compares each with the baseline", async () => {
    const d = deps();
    const seen = await finish(s0, d);
    expect(status(last(seen))).toEqual({ js: "done", python: "unconfirmed", go: "unconfirmed", java: "unconfirmed" });
    expect(d.calls.filter((c) => c.startsWith("relate"))).toEqual(["relate js python", "relate js go", "relate js java"]);
    expect(last(seen).ms).toBe(4 * 2 + 3 * 3);
    // One result at a time, not all at the end.
    expect(seen.length).toBeGreaterThan(4);
  });
  it("claims nothing about other strings when the browser contradicts the model", async () => {
    const d = deps({ predict: () => ({ ok: true, matches: [true] }) }); // the real engine says no
    const a = last(await finish(s0, d));
    expect(a.results[0]).toMatchObject({ status: "done", note: expect.stringContaining("disagree on test string 1") });
    expect(a.relations.python).toMatchObject({ kind: "unknown" });
    expect(d.calls.some((c) => c.startsWith("relate"))).toBe(false);
  });
  it("does not compare with an engine that rejects the regex", async () => {
    const d = deps({ predict: (p) => (p.flavour === "go" ? { ok: false, error: { kind: "syntax", message: "no look-ahead" } } : { ok: true, matches: [false] }) });
    const a = last(await finish(s0, d));
    expect(a.results[2]).toEqual({ engine: "go", status: "error", reason: "no look-ahead", predicted: true });
    expect(d.calls).not.toContain("relate js go");
  });
  it("tells a model that gives up from an engine that rejects", async () => {
    const d = deps({ predict: () => ({ ok: false, error: { kind: "budget", message: "step limit" } }), relate: () => ({ ok: false, error: { kind: "budget", message: "too many states" } }) });
    const a = last(await finish(s0, d));
    expect(a.results[1]).toEqual({ engine: "python", status: "unavailable", note: "No prediction: step limit" });
    expect(a.relations.python).toEqual({ kind: "unknown", note: "Not compared on every string: too many states" });
  });
  it("reports a slow JavaScript engine and a core that does not load", async () => {
    const slow = { ...deps(), live: async () => ({ status: "slow", ms: 2001, budgetMs: 2000 }) as const };
    expect(last(await finish(s0, slow)).results[0]).toMatchObject({ status: "slow", ms: 2001 });
    const broken: Deps = { core: { predict: () => Promise.reject(new Error("no wasm")), relate: () => Promise.reject(new Error("no wasm")) }, live: async (r) => runLive(r) };
    const a = last(await finish(s0, broken));
    expect(status(a)).toEqual({ js: "done", python: "unavailable", go: "unavailable", java: "unavailable" });
  });
  it("emits nothing after it is cancelled", async () => {
    const c = new AbortController();
    c.abort();
    expect(await finish(reduce(s0, { type: "regex", value: "a" }), deps(), c.signal)).toEqual([]);
  });
});
