// The analysis with a scripted core, and the live engine for real (Node's V8 is a RegExp too).
import { describe, expect, it } from "vitest";
import { reduce } from "../state/actions";
import { DEFAULT_STATE, normalize, type BenchState } from "../state/schema";
import type { Analysis } from "../types";
import { analyse, type Deps } from "./analyse";
import type { CorePattern, RelationReply, Reply } from "./api";
import { runLive, type LiveReply } from "./live";
import type { EngineReply } from "./engine-worker";
import { RecordedRuns, type Recordings } from "../recorded";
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
  it("reports groups, and the ones that took no part", () => {
    const r = run("(😀)|(b)", "search", ["a😀"]);
    expect(r.status === "done" && r.tests[0]).toMatchObject({ span: [1, 2], groups: [[1, 2], null] });
  });
  it("starts every test string afresh, sticky or not", () => {
    expect(matched(run("a", "search", ["a", "a", "ba"], "y"))).toEqual([true, true, false]);
  });
  it("gives the reason for a rejection, and sees errors that wrapping would hide", () => {
    expect(run("(", "search", [])).toEqual({ status: "rejected", message: "Unterminated group" });
    expect(run("a\\", "full", []).status).toBe("rejected");
  });
});

const NOTHING: Recordings = { engines: { python: "CPython 3.15.2", go: "Go 1.27.4", java: "JDK 25.0.5.1", pcre2: "PCRE2 10.44", rust: "regex 1.13.2" }, entries: [] };
const hit = { matched: true, span: [0, 3] as [number, number], raw: "yes" };
const miss = { matched: false, raw: "no" };

interface Fake {
  predict?: (p: CorePattern, tests: string[]) => Reply<{ matches: boolean[] }>;
  relate?: (b: CorePattern) => RelationReply;
  live?: LiveReply;
  /** What Python does; without it, it cannot be loaded. */
  python?: (tests: string[]) => LiveReply;
  rust?: (tests: string[]) => LiveReply;
  recorded?: Recordings["entries"];
}
/** A core that answers from tables; `$` and `\n` behave as in the default example. */
function deps(over: Fake = {}): Deps & { calls: string[] } {
  const calls: string[] = [];
  const worker = (id: string, version: string, does?: (tests: string[]) => LiveReply) => ({
    loaded: false,
    loading: `Loading ${id}`,
    run: async ({ tests }: { tests: string[] }): Promise<EngineReply> => {
      calls.push(`${id} ${JSON.stringify(tests)}`);
      if (!does) throw new Error("offline");
      return { ...does(tests), version };
    },
  });
  return {
    calls,
    core: {
      predict: async (p, _op, tests) => {
        calls.push(`predict ${p.flavour}`);
        return { value: over.predict?.(p, tests) ?? { ok: true, matches: tests.map(() => p.flavour === "python" || p.flavour === "java") }, ms: 2 };
      },
      relate: async (a, b) => {
        calls.push(`relate ${a.flavour} ${b.flavour}`);
        return { value: over.relate?.(b) ?? { ok: true, relation: "same", cross_checked: true }, ms: 3 };
      },
    },
    live: async (r) => over.live ?? runLive(r),
    downloaded: {
      python: worker("python", "CPython 3.14.2, in this browser", over.python),
      rust: worker("rust", "regex 1.13.2, in this browser", over.rust),
    },
    recorded: async () => new RecordedRuns({ ...NOTHING, entries: over.recorded ?? [] }),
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
  const s0 = normalize({ ...DEFAULT_STATE, engines: ["js", "python", "go", "java"] });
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
    expect(a.results[2]).toEqual({ engine: "go", status: "error", reason: "no look-ahead" });
    expect(d.calls).not.toContain("relate js go");
  });
  it("tells a model that gives up from an engine that rejects", async () => {
    const d = deps({ predict: () => ({ ok: false, error: { kind: "budget", message: "step limit" } }), relate: () => ({ ok: false, error: { kind: "budget", message: "too many states" } }) });
    const a = last(await finish(s0, d));
    expect(a.results[1]).toEqual({ engine: "python", status: "unavailable", note: "No prediction: step limit" });
    expect(a.relations.python).toEqual({ kind: "unknown", note: "Not compared on every string: too many states" });
  });
  it("reports a slow JavaScript engine and a core that does not load", async () => {
    expect(last(await finish(s0, deps({ live: { status: "slow", ms: 2001, budgetMs: 2000 } }))).results[0]).toMatchObject({ status: "slow", ms: 2001 });
    const broken: Deps = { ...deps(), core: { predict: () => Promise.reject(new Error("no wasm")), relate: () => Promise.reject(new Error("no wasm")) } };
    const a = last(await finish(s0, broken));
    expect(status(a)).toEqual({ js: "done", python: "unavailable", go: "unavailable", java: "unavailable" });
  });

  const recorded: Recordings["entries"] = [
    ["python", "search", s0.regex, { tests: { "123\n": hit, "0\n": hit } }],
    ["go", "search", s0.regex, { error: "no" }],
    ["java", "search", s0.regex, { tests: { "123\n": hit } }],
  ];
  it("uses a recording and does not load Python for it", async () => {
    const d = deps({ recorded, relate: () => ({ ok: true, relation: "differs", witness: "0\n", a_matches: false }), predict: (p, tests) => (p.flavour === "go" ? { ok: false, error: { kind: "syntax", message: "no" } } : { ok: true, matches: tests.map(() => p.flavour !== "js") }) });
    const a = last(await finish(s0, d));
    expect(a.results[1]).toMatchObject({ status: "done", version: "CPython 3.15.2", evidence: { level: "recorded", label: "Recorded on CPython 3.15.2" } });
    expect(a.results[2]).toMatchObject({ status: "error", version: "Go 1.27.4", evidence: { level: "recorded" } });
    expect(d.calls.some((c) => c.startsWith("python"))).toBe(false);
    // The string that separates the models was recorded for Python, not for Java.
    expect(a.relations.python).toMatchObject({ kind: "differs", shown: { engine: { version: "CPython 3.15.2" }, baseline: { version: "This browser" } } });
    expect(a.relations.java).toEqual({ kind: "differs", witness: "0\n" });
  });
  it("needs every test string to be recorded", async () => {
    const a = last(await finish({ ...s0, tests: ["123\n", "new"] }, deps({ recorded, predict: (_, tests) => ({ ok: true, matches: tests.map((t) => t === "123\n") }) })));
    expect(a.results[3]!.status).toBe("unconfirmed");
  });
  it("runs Python where nothing was recorded, on the string that separates the models too", async () => {
    const d = deps({ python: (tests) => ({ status: "done", tests: tests.map(() => hit) }), relate: () => ({ ok: true, relation: "differs", witness: "0\n", a_matches: false }) });
    const seen = await finish(s0, d);
    expect(seen.some((a) => a.results[1]!.status === "unconfirmed" && a.results[1]!.note === "Loading python")).toBe(true);
    expect(last(seen).results[1]).toMatchObject({ status: "done", version: "CPython 3.14.2, in this browser", evidence: { label: "Confirmed live" } });
    expect(last(seen).relations.python).toMatchObject({ shown: { engine: { outcome: hit } } });
    expect(d.calls.filter((c) => c.startsWith("python"))).toEqual(['python ["123\\n"]', 'python ["0\\n"]']);
  });
  it("runs Rust the same way, and compares it with a baseline that is downloaded", async () => {
    const s = normalize({ ...s0, engines: ["python", "rust"] });
    const d = deps({ python: (tests) => ({ status: "done", tests: tests.map(() => hit) }), rust: (tests) => ({ status: "done", tests: tests.map(() => miss) }), predict: (p, tests) => ({ ok: true, matches: tests.map(() => p.flavour === "python") }), relate: () => ({ ok: true, relation: "differs", witness: "0\n", a_matches: true }) });
    const a = last(await finish(s, d));
    expect(a.results[1]).toMatchObject({ status: "done", version: "regex 1.13.2, in this browser", evidence: { label: "Confirmed live" } });
    expect(a.relations.rust).toMatchObject({ kind: "differs", shown: { baseline: { outcome: hit }, engine: { outcome: miss } } });
  });
  it("drops the difference the models see if the engines do not show it", async () => {
    const d = deps({ python: (tests) => ({ status: "done", tests: tests.map((t) => (t === "123\n" ? hit : miss)) }), relate: () => ({ ok: true, relation: "differs", witness: "0\n", a_matches: false }) });
    expect(last(await finish(s0, d)).relations.python).toMatchObject({ kind: "unknown", note: expect.stringContaining("do not") });
  });
  it("claims nothing about other strings when this Python contradicts the model", async () => {
    const a = last(await finish(s0, deps({ python: () => ({ status: "done", tests: [miss] }) })));
    expect(a.results[1]).toMatchObject({ status: "done", note: expect.stringContaining("CPython 3.15.2 model disagree on test string 1") });
    expect(a.relations.python!.kind).toBe("unknown");
    expect(a.relations.go!.kind).toBe("same");
  });
  it("keeps the prediction when Python cannot be loaded", async () => {
    expect(last(await finish(s0, deps())).results[1]).toMatchObject({ status: "unconfirmed", note: "The engine could not run: offline" });
  });
  it("emits nothing after it is cancelled", async () => {
    const c = new AbortController();
    c.abort();
    expect(await finish(reduce(s0, { type: "regex", value: "a" }), deps(), c.signal)).toEqual([]);
  });
});
