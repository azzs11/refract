// The guided tours (spec: Other screens → Learn). A tour is an MDX file: the front matter has the
// steps as data, and the body has a <Step> with the text of each, in the same order. A step puts
// the Bench into a state and points at one part of it. `matches` says which engines match the test
// string; tours.test.ts holds that against the recordings and against V8, so a tour cannot claim
// what the engines do not do.
import type { Component } from "svelte";
import { DEFAULT_STATE, type BenchState } from "../state/schema";
import type { Flavour } from "../types";
import Dollar, { metadata as dollar } from "./dollar.mdx";

/** The parts of the Bench a step can point at (`data-part` in the components). */
export type Part = "regex" | "operation" | "flags" | "tests" | "lanes" | "spectrum";

interface Scene {
  state: BenchState;
  matches: readonly Flavour[];
}

export interface Step extends Scene {
  part: Part;
  /** A change to try before going on. */
  tryIt: Scene & { label: string };
}

export interface Tour {
  id: string;
  title: string;
  about: string;
  steps: readonly Step[];
  /** The text: shows the <Step> that its context names (lib/tours/step.ts). */
  Text: Component;
}

/** A scene as the front matter has it: what it leaves out is as on the Bench at first. */
interface Written {
  state: Partial<BenchState>;
  matches: Flavour[];
}
export interface TourFile {
  title: string;
  about: string;
  steps: (Written & { part: Part; try: Written & { label: string } })[];
}

const scene = ({ state, matches }: Written): Scene => ({ state: { ...DEFAULT_STATE, ...state }, matches });

function tour(id: string, file: TourFile, Text: Component): Tour {
  const steps = file.steps.map((s) => ({ ...scene(s), part: s.part, tryIt: { ...scene(s.try), label: s.try.label } }));
  return { id, title: file.title, about: file.about, steps, Text };
}

export const TOURS: readonly Tour[] = [tour("dollar", dollar, Dollar)];
