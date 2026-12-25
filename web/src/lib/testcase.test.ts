import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { CASES, caseState } from "./cases";
import { runLive } from "./core/live";
import { patternFor } from "./core/patterns";
import { recordedRuns } from "./recorded";
import { DEFAULT_STATE, normalize } from "./state/schema";
import { issueText, quote, testCase } from "./testcase";
import type { Flavour } from "./types";

const { find } = await recordedRuns().then((r) => ({ find: r.find.bind(r) }));
const all = CASES.flatMap((c) => {
  const s = normalize({ ...DEFAULT_STATE, ...caseState(c) });
  return s.tests.map((text) => ({ s, text }));
});

describe("quote", () => {
  it("escapes per language", () => {
    const text = '"\\\n\u0085é😀';
    expect(quote(text, "python")).toBe('"\\"\\\\\\n\\u0085\\u00e9\\U0001f600"');
    expect(quote(text, "go")).toBe(quote(text, "python"));
    expect(quote(text, "js")).toBe('"\\"\\\\\\n\\u0085\\u00e9\\u{1f600}"');
    expect(quote(text, "rust")).toBe('"\\"\\\\\\n\\u{85}\\u{e9}\\u{1f600}"');
    expect(quote(`$${text}`, "pcre2")).toBe('"\\$\\"\\\\\\n\\u{85}\\u{e9}\\u{1f600}"');
    expect(quote(text, "java")).toBe('"\\"\\\\\\n\\205\\351\\ud83d\\ude00"');
  });
  it("reads back in JavaScript", () => {
    const text = Array.from({ length: 0x300 }, (_, i) => String.fromCodePoint(i)).join("") + "\u2028😀";
    expect(new Function(`return ${quote(text, "js")}`)()).toBe(text);
  });
});

it("the Jest tests pass in V8", () => {
  let ran = 0;
  for (const { s, text } of all) {
    const r = runLive({ regex: s.regex, flags: s.flags, operation: s.operation, tests: [text] });
    if (r.status !== "done") continue;
    new Function("test", "expect", testCase(s, "js", text, r.tests[0]!))((_: string, body: () => void) => body(), expect);
    ran++;
  }
  expect(ran).toBeGreaterThan(10);
});

it("the pytest tests pass in Python, and fail when the outcome is wrong", () => {
  const code = (wrong: boolean) => all.flatMap(({ s, text }) => {
    const r = find("python", s.operation, patternFor(s, "python").text, [text]);
    if (!r || !("tests" in r)) return [];
    const o = r.tests[0]!;
    return [`${testCase(s, "python", text, wrong ? (o.matched ? { matched: false } : { matched: true, span: [0, 0] }) : o)}\ntry:\n    test_witness()\n    print("pass")\nexcept AssertionError:\n    print("fail")\n`];
  });
  const run = (parts: string[]) => {
    const p = spawnSync("python3", ["-W", "ignore", "-"], { input: parts.join("\n"), encoding: "utf8" });
    expect(p.stderr).toBe("");
    return new Set(p.stdout.trim().split("\n"));
  };
  expect(run(code(false))).toEqual(new Set(["pass"]));
  expect(run(code(true))).toEqual(new Set(["fail"]));
});

it("spans count what each language counts", () => {
  const s = normalize({ ...DEFAULT_STATE, regex: "b" });
  const has = (f: Flavour, x: string) => expect(testCase(s, f, "é😀b", { matched: true, span: [2, 3] })).toContain(x);
  has("python", "(2, 3)");
  has("js", "[3, 4]");
  has("java", "assertEquals(3, m.start())");
  has("go", "m[0] != 6 || m[1] != 7");
  has("pcre2", "[6, 7]");
  has("rust", "Some(6..7)");
});

it("a comment at the end of the regex does not swallow what is added after it", () => {
  const s = normalize({ ...DEFAULT_STATE, flags: "x", regex: "a # note", operation: "full" });
  const test = (f: Flavour) => testCase(s, f, "a", { matched: true, span: [0, 1] });
  expect(test("rust")).toContain('"\\\\A(?:(?x)a # note\\n)\\\\z"');
  expect(test("pcre2")).toContain('"/\\\\A(?:(?x)a # note\\n)\\\\z/u"');
});

it("issue text says what ran and what is only predicted", () => {
  const s = normalize(DEFAULT_STATE);
  const text = issueText(s, {
    title: "T", text: "1\n", shortest: false, why: "", specHref: "",
    panes: [
      { engine: "python", outcome: { matched: true, raw: "RAW" }, ran: { version: "CPython 3.15.2", evidence: { level: "recorded", label: "" } } },
      { engine: "java", outcome: { matched: false } },
    ],
  }, "https://example.org/#s");
  expect(text).toContain("**Python re** (CPython 3.15.2): matches\n\n```\nRAW\n```");
  expect(text).toContain("**Java**: no match (predicted by the model of JDK 25.0.5.1; the engine has not run)");
  expect(text).toContain('Input: `"1\\n"`');
});
