// The Engines page: what its table may say, and the models against the same answers.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as core from "../wasm/refract_wasm.js";
import constructs from "../../../spec/constructs.json";
import { SHIPPED, engine } from "./engines";
import { runs } from "./prose";
import support from "./recorded/support.json";
import { cell, profile, type Construct, type Support } from "./support";
import type { Flavour } from "./types";

core.initSync({ module: readFileSync(new URL("../wasm/refract_wasm_bg.wasm", import.meta.url)) });
const asked = constructs as Construct[];
const answered = support as unknown as Support;
const spec = (file: string) => readFileSync(new URL(`../../../spec/flavours/${file}.md`, import.meta.url), "utf8");
const row = (regex: string) => SHIPPED.map((e) => e.id as Flavour).map((f) => {
  const c = cell(asked.find((x) => x.regex === regex)!, f, answered);
  return c.kind === "flag" ? `with ${c.flag}` : c.kind;
});

describe("the table", () => {
  it("is of the engines the models are built from", () => {
    for (const e of SHIPPED) expect(answered.engines[e.id as Flavour]).toBe(engine(e.id).engine);
  });
  it("has an answer in every cell", () => {
    for (const c of asked) for (const e of SHIPPED) expect(() => cell(c, e.id as Flavour, answered)).not.toThrow();
  });
  it("tells a construct from a regex that is only accepted", () => {
    expect(row("a\\Z")).toEqual(["other", "other", "rejected", "yes", "yes", "rejected"]);
    expect(row("^[[a-z]&&[^b]]$")).toEqual(["with v", "other", "other", "yes", "other", "yes"]);
    expect(row("(?<=a)b")).toEqual(["yes", "yes", "rejected", "yes", "yes", "rejected"]);
  });
  it("every construct is asked with a string that matches and one that does not", () => {
    for (const c of asked) expect([c.name, c.matches.length > 0, c.rejects.length > 0]).toEqual([c.name, true, true]);
    expect(new Set(asked.map((c) => c.regex)).size).toBe(asked.length);
  });
});

describe("the models", () => {
  it.each(asked.map((c) => [c.regex, c] as const))("%s: as the engines, or no answer", (regex, c) => {
    for (const [id, flags, pattern, answers] of answered.entries.filter((e) => e[2] === regex)) {
      const text = id === "js" ? `/${pattern}/${flags}` : pattern;
      const m = JSON.parse(core.predict(id, text, "search", JSON.stringify([...c.matches, ...c.rejects]))) as { ok: true; matches: boolean[] } | { ok: false; error: { kind: string } };
      if (m.ok) expect([id, flags, m.matches]).toEqual([id, flags, answers]);
      else if (m.error.kind === "syntax") expect([id, flags, answers]).toEqual([id, flags, null]);
      else expect([id, flags, answers === null]).toEqual([id, flags, false]);
    }
  });
});

describe("the semantics tables of the specs", () => {
  it.each(["javascript", "python", "go", "java", "pcre2", "rust"])("%s", (file) => {
    const rows = profile(spec(file));
    expect(rows.length).toBeGreaterThanOrEqual(6);
    // All of the marks are understood, and nothing in it needs the plan to be read.
    for (const r of rows) {
      const plain = [r.aspect, r.meaning].flatMap(runs).flatMap((x) => (x.kind === "strong" ? runs(x.text) : [x])).filter((x) => x.kind !== "code").map((x) => x.text).join("");
      expect(plain).not.toMatch(/[`*]|\bP\d\b|ADR|\p{Zl}|\p{Zp}/u);
    }
  });
});

it("reads code, strong and emphasis marks", () => {
  expect(runs("a `*b*` **c `d`** *e*")).toEqual([
    { kind: "text", text: "a " }, { kind: "code", text: "*b*" }, { kind: "text", text: " " },
    { kind: "strong", text: "c `d`" }, { kind: "text", text: " " }, { kind: "em", text: "e" },
  ]);
});
