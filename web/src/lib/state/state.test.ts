import { describe, expect, it } from "vitest";
import { baselineOf, decodeEscapes, encodeEscapes, reduce } from "./actions";
import { decodeHash, encodeHash } from "./hash";
import { DEFAULT_STATE, LIMITS, normalize, type BenchState } from "./schema";

const s0 = normalize(DEFAULT_STATE);

describe("URL hash", () => {
  it("is empty for the default state", () => {
    expect(encodeHash(s0)).toBe("");
    expect(decodeHash("")).toEqual({ state: s0, error: null });
  });

  it("round-trips any state, with invisible and astral characters", () => {
    const states: BenchState[] = [
      { ...s0, regex: "(?<=\\$)\\d+(?:\\.\\d\\d)?\\b", operation: "full", flags: "im", tests: ["$12.50", "a b\r\n", "😀\t", ""], engines: ["go", "js"], baseline: "go" },
      { ...s0, flavour: "js", regex: "", tests: [], engines: [], baseline: null },
      { ...s0, stress: { logX: false, logY: true } },
      { ...s0, stress: { logX: false, logY: false } },
      { ...s0, regex: "x".repeat(5000), tests: Array.from({ length: 20 }, (_, i) => `t${i}\n`) },
    ];
    for (const s of states) {
      const h = encodeHash(s);
      expect(h).toMatch(/^s=1\.[A-Za-z0-9_-]+$/);
      expect(decodeHash(`#${h}`)).toEqual({ state: normalize(s), error: null });
    }
  });

  it("is short for typical states", () => {
    const h = encodeHash({ ...s0, regex: "^\\w+@\\w+\\.com$", tests: ["a@b.com", "a@ª.com\n"] });
    expect(h.length).toBeLessThan(120);
  });

  it("explains links it cannot use, and never throws", () => {
    expect(decodeHash("#s=2.abc").error).toMatch(/newer version/);
    expect(decodeHash("#s=0.abc").error).toMatch(/old format/);
    expect(decodeHash("#s=1.!!!").error).toMatch(/not a Refract permalink/);
    expect(decodeHash("#s=1.AAAA").error).toMatch(/damaged/);
    expect(decodeHash("#hello").state).toEqual(s0);
    for (const junk of ["#s=1.", "#s=1.-_-_", "#s=1." + "A".repeat(999), "#%%%", "#s=99999999999999999999.x"])
      expect(() => decodeHash(junk)).not.toThrow();
  });
});

describe("normalize", () => {
  it("repairs anything into a valid state", () => {
    const n = normalize({ flavour: "perl", regex: 7, operation: "nope", flags: "izq", tests: ["a", 3, null], engines: ["ruby", "go", "go", "js"], baseline: "java" });
    expect(n).toEqual({ ...s0, flags: "i", tests: ["a"], engines: ["js", "go"], baseline: null });
  });
  it("enforces limits", () => {
    const n = normalize({ ...s0, regex: "a".repeat(LIMITS.regex + 5), tests: Array(LIMITS.tests + 3).fill("x") });
    expect(n.regex.length).toBe(LIMITS.regex);
    expect(n.tests.length).toBe(LIMITS.tests);
  });
});

describe("actions", () => {
  it("toggles engines in display order and resets a removed baseline", () => {
    let s = reduce(s0, { type: "baseline", engine: "go" });
    expect(baselineOf(s)).toBe("go");
    s = reduce(s, { type: "toggleEngine", engine: "go" });
    expect(s.engines).toEqual(["js", "python", "java", "pcre2", "rust"]);
    expect(baselineOf(s)).toBe("js");
    s = reduce(s, { type: "toggleEngine", engine: "go" });
    expect(s.engines).toEqual(["js", "python", "go", "java", "pcre2", "rust"]);
  });
  it("cannot make an unselected engine the baseline", () => {
    const s = reduce({ ...s0, engines: ["js"] }, { type: "baseline", engine: "java" });
    expect(baselineOf(s)).toBe("js");
  });
  it("drops flags the new flavour lacks", () => {
    const s = reduce(reduce(s0, { type: "flag", letter: "x", on: true }), { type: "flavour", value: "js" });
    expect(s.flags).toBe("");
  });
  it("edits, adds, removes and imports test strings", () => {
    let s = reduce(s0, { type: "addTest", value: "abc" });
    s = reduce(s, { type: "editTest", index: 0, value: "123" });
    s = reduce(s, { type: "importTests", text: "x\\ty\n\nz\\u{1F600}\n" });
    expect(s.tests).toEqual(["123", "abc", "x\ty", "z😀"]);
    s = reduce(s, { type: "removeTest", index: 1 });
    expect(s.tests).toEqual(["123", "x\ty", "z😀"]);
    expect(reduce(s, { type: "editTest", index: 9, value: "q" })).toBe(s);
  });
});

describe("escapes in the one-line test editor", () => {
  it("round-trip every invisible the Bench draws", () => {
    for (const t of ["123\n", "a\tb\r\n", "\\n literally", "nb sp", "  \u0085﻿​", "\u0000\u001f\u007f", "😀"])
      expect(decodeEscapes(encodeEscapes(t))).toBe(t);
  });
  it("leaves malformed escapes as typed", () => {
    expect(decodeEscapes("\\u{D800}\\u{110000}\\q")).toBe("\\u{D800}\\u{110000}\\q");
  });
});
