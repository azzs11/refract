import { describe, expect, it } from "vitest";
import { disagreeCount, joinNames, lanes, predictedEngines, spectrum, summary, witness } from "./selectors";
import { reduce } from "./state/actions";
import { DEFAULT_STATE, normalize } from "./state/schema";
import type { Analysis, EngineResult, Relation, TestOutcome } from "./types";

/** Four engines are enough for every sentence. */
const s0 = normalize({ ...DEFAULT_STATE, engines: ["js", "python", "go", "java"] });
const states = (ls: ReturnType<typeof lanes>) => Object.fromEntries(ls.map((l) => [l.engine, l.state]));
const yes: TestOutcome = { matched: true, span: [0, 3], raw: "[123]" };
const no: TestOutcome = { matched: false, raw: "null" };
const ran = (engine: EngineResult["engine"], ...tests: TestOutcome[]): EngineResult => ({ engine, status: "done", tests, version: "v1", evidence: { level: "confirmed", label: "Confirmed live" } });
const model = (engine: EngineResult["engine"], ...matches: boolean[]): EngineResult => ({ engine, status: "unconfirmed", tests: matches.map((matched) => ({ matched })) });
const analysis = (results: EngineResult[], relations: Analysis["relations"] = {}): Analysis => ({ results, relations, explanations: [] });
const splits: Relation = { kind: "differs", witness: "0\n" };

describe("JavaScript has run, the others are predicted", () => {
  const a = analysis([ran("js", no), model("python", true), model("go", false), model("java", true)], { python: splits, go: { kind: "same", crossChecked: true }, java: splits });

  it("claims Differs for nothing that has not run", () => {
    expect(states(lanes(s0, a))).toEqual({ js: "same", python: "not-confirmed", go: "same", java: "not-confirmed" });
    const python = lanes(s0, a)[1]!;
    expect(python.predictedDifference).toBe(true);
    expect(python.summary).toBe("Predicted: matches 1 of 1 test string, unlike JavaScript");
    expect(python.evidence).toBeUndefined();
  });
  it("calls an engine the same only with a proof, and says which kind", () => {
    expect(lanes(s0, a)[2]!.evidence).toEqual({ level: "proved", label: "Proved for all strings" });
    const weaker = { ...a, relations: { ...a.relations, go: { kind: "same", crossChecked: false } as const } };
    expect(lanes(s0, weaker)[2]!.evidence!.label).toBe("Proved, one construction");
  });
  it("counts and names the predictions", () => {
    expect(summary(s0, a)).toBe("Python and Java match; JavaScript and Go do not.");
    expect(disagreeCount(s0, a)).toEqual({ disagree: 2, of: 4 });
    expect(predictedEngines(s0, a)).toEqual(["Python", "Go", "Java"]);
  });
  it("marks the predicted side of the witness", () => {
    const w = witness(s0, a)!;
    expect(w.panes.map((p) => [p.engine, p.outcome.matched, p.ran?.version])).toEqual([["python", true, undefined], ["js", false, "v1"]]);
    expect(w.title).toBe("The engines are predicted to differ on this string");
  });
  it("calls a test string the shortest witness only if it is one", () => {
    expect(witness(s0, a)!.shortest).toBe(false); // "123\n", but "0\n" is shorter
    const s = reduce(s0, { type: "addTest", value: "7\n" });
    const w = witness(s, { ...a, results: [ran("js", no, no), model("python", true, true)] })!;
    expect([w.text, w.shortest]).toEqual(["7\n", true]);
  });
});

describe("agreement on the test strings is not a verdict", () => {
  const same = (r: Relation | undefined) => {
    const a = analysis([ran("js", yes), model("python", true)], r ? { python: r } : {});
    return lanes({ ...s0, engines: ["js", "python"] }, a)[1]!;
  };
  it("waits for the comparison over all strings", () => expect(same(undefined).state).toBe("pending"));
  it("offers the string that splits them", () => {
    expect(same(splits)).toMatchObject({ state: "not-confirmed", split: { text: "0\n", shown: false } });
    expect(same(splits).predictedDifference).toBeUndefined();
  });
  it("labels a bounded check", () => expect(same({ kind: "bounded", maxLen: 8 })).toMatchObject({ state: "not-confirmed", evidence: { level: "bounded", label: "Checked up to length 8" } }));
  it("says why there is no comparison", () => expect(same({ kind: "unknown", note: "too many states" })).toMatchObject({ state: "not-confirmed", note: "too many states" }));
});

describe("both engines have run", () => {
  const a = analysis([ran("js", no, yes), ran("python", yes, yes)]);
  const s = { ...reduce(s0, { type: "addTest", value: "123" }), engines: ["js" as const, "python" as const] };
  it("bends the one that differs, and flips with the baseline", () => {
    expect(states(lanes(s, a))).toEqual({ js: "same", python: "differs" });
    expect(states(lanes({ ...s, baseline: "python" }, a))).toEqual({ js: "differs", python: "same" });
    expect(summary(s, a)).toBe("Python differs from JavaScript.");
    expect(witness(s, a)!.title).toBe("The engines read this string differently");
  });
  it("a different span on the same string is a difference", () => {
    const b = analysis([ran("js", { matched: true, span: [0, 1] }), ran("python", { matched: true, span: [0, 2] })]);
    expect(states(lanes({ ...s, tests: ["ab"] }, b))).toEqual({ js: "same", python: "differs" });
  });
  it("feeds the Spectrum strip", () => {
    expect(spectrum(s, a)[0]!.rows[1]).toEqual({ engine: "python", outcome: "match", span: [0, 3], groups: [], differs: true });
    expect(spectrum(s, a)[1]!.rows.every((r) => r.span?.[1] === 3 && !r.differs)).toBe(true);
  });
});

describe("both engines have run and agree on the test strings", () => {
  const s = { ...s0, tests: ["12"], engines: ["js" as const, "python" as const] };
  const lane = (r?: Relation, js = yes, python = yes) => lanes(s, analysis([ran("js", js), ran("python", python)], r ? { python: r } : {}))[1]!;
  const shown = { ...splits, shown: { baseline: { outcome: no, version: "v1", evidence: { level: "confirmed", label: "Confirmed live" } }, engine: { outcome: yes, version: "v2", evidence: { level: "recorded", label: "Recorded on v2" } } } } as const;

  it("waits for the comparison over all strings", () => expect(lane().state).toBe("pending"));
  it("gives the strongest evidence there is", () => {
    expect(lane({ kind: "same", crossChecked: true })).toMatchObject({ state: "same", evidence: { label: "Proved for all strings" } });
    expect(lane({ kind: "bounded", maxLen: 8 })).toMatchObject({ state: "same", evidence: { level: "bounded" } });
    expect(lane({ kind: "unknown", note: "too many states" })).toMatchObject({ state: "same", evidence: { level: "tested", label: "No difference in 1 string" }, note: "too many states" });
  });
  it("does not call it the same while the models see a difference", () => {
    expect(lane(splits)).toMatchObject({ state: "not-confirmed", split: { shown: false }, hasWitness: false });
  });
  it("differs once both engines have shown it, and says where", () => {
    expect(lane(shown)).toMatchObject({ state: "differs", split: { text: "0\n", shown: true }, evidence: { level: "recorded" }, hasWitness: true });
    const a = analysis([ran("js", yes), ran("python", yes)], { python: shown });
    expect(summary(s, a)).toBe("Both engines match; Python differs from JavaScript on other strings.");
    expect(disagreeCount(s, a)).toEqual({ disagree: 1, of: 2 });
    expect(witness(s, a)).toMatchObject({ text: "0\n", shortest: true, panes: [{ engine: "python", ran: { version: "v2" } }, { engine: "js", ran: { version: "v1" } }] });
  });
  it("mentions groups that differ in the same match", () => {
    const l = lane({ kind: "same", crossChecked: true }, { matched: true, span: [0, 2], groups: [null] }, { matched: true, span: [0, 2], groups: [[0, 1]] });
    expect(l).toMatchObject({ state: "same", note: "Matches the same text as JavaScript, but the groups differ on test string 1" });
  });
});

describe("lane states and sentences", () => {
  it("waits for a regex and for engines", () => {
    const empty = reduce(s0, { type: "regex", value: "" });
    expect(lanes(empty, analysis([])).every((l) => l.state === "idle")).toBe(true);
    expect(summary(empty, analysis([]))).toBe("Waiting for a regex.");
    expect(summary({ ...s0, engines: [] }, analysis([]))).toBe("Select an engine to see its beam.");
  });
  it("shows rejections and slow engines; a rejection counts as a disagreement", () => {
    const a = analysis([ran("js", yes), model("python", true), { engine: "go", status: "error", reason: "lookbehind is not supported" }, { engine: "java", status: "slow", ms: 2000, budgetMs: 2000 }], { python: { kind: "same", crossChecked: true } });
    expect(states(lanes(s0, a))).toEqual({ js: "same", python: "same", go: "error", java: "slow" });
    expect(lanes(s0, a)[2]!.summary).toBe("Predicted to reject the regex: lookbehind is not supported");
    expect(summary(s0, a)).toBe("Both engines match; Go rejects the regex; Java was stopped at the time budget.");
    expect(disagreeCount(s0, a)).toEqual({ disagree: 1, of: 4 });
  });
  it("still answers when the baseline rejects the regex or was stopped", () => {
    const two = { ...s0, engines: ["js" as const, "python" as const] };
    const rejected = analysis([{ engine: "js", status: "error", reason: "Invalid group", version: "v1" }, model("python", true)]);
    expect(lanes(two, rejected)[1]).toMatchObject({ state: "not-confirmed", summary: "Predicted: matches 1 of 1 test string, JavaScript rejects the regex" });
    expect(disagreeCount(two, rejected).disagree).toBe(1);
    expect(witness(two, rejected)).toBeNull();
    const slow = analysis([{ engine: "js", status: "slow", ms: 2000, budgetMs: 2000 }, model("python", true)]);
    expect(lanes(two, slow)[1]).toMatchObject({ state: "not-confirmed", note: "JavaScript has no answer to compare with" });
  });
  it("counts down while results arrive, and bends nothing before the baseline has answered", () => {
    expect(summary(s0, analysis([]))).toBe("Checking 4 engines.");
    const a = analysis([ran("python", yes)]);
    expect(summary(s0, a)).toBe("Checking 3 of 4 engines.");
    expect(states(lanes({ ...s0, engines: ["js", "python"] }, a))).toEqual({ js: "pending", python: "pending" });
  });
});

it("joins names in plain English", () => {
  expect(joinNames([])).toBe("");
  expect(joinNames(["Go"])).toBe("Go");
  expect(joinNames(["Go", "Java"])).toBe("Go and Java");
  expect(joinNames(["JavaScript", "Go", "Java"])).toBe("JavaScript, Go and Java");
});
