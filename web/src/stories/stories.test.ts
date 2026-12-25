// Every component has stories, and a lane has one for each of its states.
import { readdirSync } from "node:fs";
import { expect, it } from "vitest";
import type { Lane, LaneState } from "$lib/types";
import * as beamLane from "./BeamLane.stories";

const names = (dir: string, end: string) => readdirSync(new URL(dir, import.meta.url)).filter((f) => f.endsWith(end)).map((f) => f.slice(0, -end.length));

it("every component has stories", () => {
  const components = names("../lib/components/", ".svelte");
  expect(components.length).toBeGreaterThan(20);
  expect(names("./", ".stories.ts").sort()).toEqual(components.sort());
});

it("every state of a lane has a story", () => {
  const states: Record<LaneState, true> = { idle: true, pending: true, same: true, differs: true, error: true, slow: true, "not-confirmed": true };
  const shown = Object.values(beamLane).flatMap((s) => ("args" in s && s.args?.lane ? [(s.args.lane as Lane).state] : []));
  expect(new Set(shown)).toEqual(new Set(Object.keys(states)));
});
