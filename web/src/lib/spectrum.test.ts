import { expect, it } from "vitest";
import { segments } from "./spectrum";
import type { Span } from "./types";

const cut = (text: string, span: Span | null, groups: (Span | null)[] = [], lit: Span | null = null) =>
  segments([...text], span, groups, lit).map((g) => `${g.matched ? "[" : ""}${g.groups.join(",")}${g.groups.length ? ":" : ""}${g.text}${g.matched ? "]" : ""}${g.lit ? "*" : ""}`);

it("cuts at the match, the groups and the highlight", () => {
  expect(cut("abc", null)).toEqual(["abc"]);
  expect(cut("a😀c", [1, 2])).toEqual(["a", "[😀]", "c"]);
  expect(cut("abcd", [0, 3], [[0, 3], [1, 2], null])).toEqual(["[1:a]", "[2:b]", "[c]", "d"]);
  expect(cut("abcd", null, [], [1, 3])).toEqual(["a", "bc*", "d"]);
});
it("keeps an empty match and a group at the very end visible", () => {
  expect(cut("ab", [1, 1])).toEqual(["a", "[]", "b"]);
  expect(cut("ab", [2, 2], [[2, 2]])).toEqual(["ab", "[1:]"]);
  expect(cut("", [0, 0])).toEqual(["[]"]);
  expect(cut("aa", [0, 2], [[2, 2]])).toEqual(["[aa]", "[1:]"]);
});
it("never loses or repeats text", () => {
  const spans: (Span | null)[] = [null];
  for (let x = 0; x <= 3; x++) for (let y = x; y <= 3; y++) spans.push([x, y]);
  for (const m of spans) for (const g of spans) for (const l of spans) expect(segments([..."abc"], m, [g], l).map((x) => x.text).join("")).toBe("abc");
});
it("copes with a string that was cut short of the match", () => expect(cut("ab", [1, 9], [[5, 6]])).toEqual(["a", "[b]"]));
