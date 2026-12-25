// Runs when the page is prerendered; the specs themselves are not sent to the browser.
import { SHIPPED } from "$lib/engines";
import { specHref } from "$lib/cases";
import { cell, profile, type Construct, type Support } from "$lib/support";
import support from "$lib/recorded/support.json";
import type { Flavour } from "$lib/types";
import constructs from "../../../../spec/constructs.json";
import go from "../../../../spec/flavours/go.md?raw";
import java from "../../../../spec/flavours/java.md?raw";
import js from "../../../../spec/flavours/javascript.md?raw";
import pcre2 from "../../../../spec/flavours/pcre2.md?raw";
import python from "../../../../spec/flavours/python.md?raw";
import rust from "../../../../spec/flavours/rust.md?raw";

const SPECS: Record<Flavour, string> = { js, python, go, java, pcre2, rust };

export function load() {
  const flavours = SHIPPED.map((e) => e.id as Flavour);
  const asked = constructs as Construct[];
  const answered = support as unknown as Support;
  const groups = [...new Set(asked.map((c) => c.group))].map((name) => ({
    name,
    rows: asked.filter((c) => c.group === name).map((c) => ({ name: c.name, regex: c.regex, cells: flavours.map((f) => cell(c, f, answered)) })),
  }));
  return {
    groups,
    engines: flavours.map((id) => ({ id, version: answered.engines[id], spec: specHref(id), semantics: profile(SPECS[id]) })),
  };
}
