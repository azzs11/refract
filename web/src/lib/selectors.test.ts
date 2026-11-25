import { describe, expect, it } from "vitest";
import { fakeAnalysis } from "./fake/results";
import { disagreeCount, joinNames, lanes, spectrum, summary, witness } from "./selectors";
import { reduce } from "./state/actions";
import { DEFAULT_STATE, normalize } from "./state/schema";
import type { Analysis } from "./types";

const s0 = normalize(DEFAULT_STATE);
const states = (ls: ReturnType<typeof lanes>) => Object.fromEntries(ls.map((l) => [l.engine, l.state]));

describe("the default example (checked on the real engines)", () => {
  const a = fakeAnalysis(s0);
  it("bends Python and Java against the JavaScript baseline", () => {
    expect(states(lanes(s0, a))).toEqual({ js: "same", python: "differs", go: "same", java: "differs" });
    expect(summary(s0, a)).toBe("Python and Java match; JavaScript and Go do not.");
    expect(disagreeCount(s0, a)).toEqual({ disagree: 2, of: 4 });
  });
  it("names the construct in the witness, matching side first", () => {
    const w = witness(s0, a)!;
    expect(w.title).toBe("$ before a final newline");
    expect(w.text).toBe("123\n");
    expect(w.panes.map((p) => [p.engine, p.matched])).toEqual([["python", true], ["js", false]]);
    expect(w.panes[0]!.raw).toContain("span=(0, 3)");
  });
  it("flips the bends when the baseline changes", () => {
    const s = reduce(s0, { type: "baseline", engine: "python" });
    expect(states(lanes(s, fakeAnalysis(s)))).toEqual({ js: "differs", python: "same", go: "differs", java: "same" });
  });
  it("agrees under full match, where $ before a newline cannot reach the end", () => {
    const s = reduce(s0, { type: "operation", value: "full" });
    expect(states(lanes(s, fakeAnalysis(s)))).toEqual({ js: "same", python: "same", go: "same", java: "same" });
    expect(summary(s, fakeAnalysis(s))).toBe("No engine matches.");
    expect(witness(s, fakeAnalysis(s))).toBeNull();
  });
  it("summarises several test strings against the baseline", () => {
    const s = reduce(s0, { type: "addTest", value: "123" });
    const a2 = fakeAnalysis(s);
    expect(summary(s, a2)).toBe("Python and Java differ from JavaScript.");
    expect(spectrum(s, a2)[0]!.rows.find((r) => r.engine === "python")).toEqual({ engine: "python", span: [0, 3], differs: true });
    expect(spectrum(s, a2)[1]!.rows.every((r) => r.span?.[1] === 3 && !r.differs)).toBe(true);
  });
});

describe("lane states and sentences", () => {
  it("waits for a regex and for engines", () => {
    const empty = reduce(s0, { type: "regex", value: "" });
    expect(lanes(empty, fakeAnalysis(empty)).every((l) => l.state === "idle")).toBe(true);
    expect(summary(empty, fakeAnalysis(empty))).toBe("Waiting for a regex.");
    const none = { ...s0, engines: [] };
    expect(summary(none, fakeAnalysis(none))).toBe("Select an engine to see its beam.");
  });
  it("says when analysis is not available yet (UI1 knows only the example)", () => {
    const s = reduce(s0, { type: "regex", value: "a+" });
    expect(lanes(s, fakeAnalysis(s)).every((l) => l.state === "idle" && l.summary === "Analysis arrives in UI2")).toBe(true);
  });
  it("shows pending, errors and slow engines; a rejection counts as a disagreement", () => {
    const a: Analysis = {
      explanations: [],
      results: [
        { engine: "js", status: "done", tests: [{ matched: true, span: [0, 1] }], evidence: { level: "confirmed", label: "Confirmed live" } },
        { engine: "python", status: "done", tests: [{ matched: true, span: [0, 1] }], evidence: { level: "confirmed", label: "Confirmed live" } },
        { engine: "go", status: "error", reason: "lookbehind is not supported" },
        { engine: "java", status: "slow", ms: 2000, budgetMs: 2000 },
      ],
    };
    expect(states(lanes(s0, a))).toEqual({ js: "same", python: "same", go: "error", java: "slow" });
    expect(lanes(s0, a)[2]!.reason).toBe("Go (RE2): lookbehind is not supported");
    expect(summary(s0, a)).toBe("Both engines match; Go rejects the regex; Java was stopped at the time budget.");
    expect(disagreeCount(s0, a)).toEqual({ disagree: 1, of: 4 });
    const pending: Analysis = { explanations: [], results: [{ engine: "js", status: "pending" }] };
    expect(summary(s0, pending)).toBe("Checking 4 engines.");
  });
  it("does not bend anything before the baseline has answered", () => {
    const a: Analysis = {
      explanations: [],
      results: [
        { engine: "js", status: "pending" },
        { engine: "python", status: "done", tests: [{ matched: true }], evidence: { level: "confirmed", label: "Confirmed live" } },
      ],
    };
    expect(lanes({ ...s0, engines: ["js", "python"] }, a).map((l) => l.state)).toEqual(["pending", "pending"]);
  });
});

it("joins names in plain English", () => {
  expect(joinNames([])).toBe("");
  expect(joinNames(["Go"])).toBe("Go");
  expect(joinNames(["Go", "Java"])).toBe("Go and Java");
  expect(joinNames(["JavaScript", "Go", "Java"])).toBe("JavaScript, Go and Java");
});
