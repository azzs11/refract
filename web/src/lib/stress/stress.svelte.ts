// What the Stress page knows: a prediction per engine, the recorded curves of the examples, a
// rewrite, and the runs in this browser once they are asked for.
import { base } from "$app/paths";
import { Core, type Attack, type CoreError, type Point, type Prediction } from "../core/api";
import { flagsFor, patternFor, regexOf } from "../core/patterns";
import { downloaded, isDownloaded } from "../core/engines";
import { Stopwatch } from "../core/stopwatch";
import { SHIPPED } from "../engines";
import { recordedCurves } from "../recorded/curves";
import type { BenchState } from "../state/schema";
import type { Flavour } from "../types";
import { isAdditive, judge, measure, type Curve, type Time } from "./measure";
import { attackFor } from "./predict";

const TYPING_DELAY_MS = 400;
export const ENGINES = SHIPPED.map((e) => e.id as Flavour);
/** The engines that run in a browser. */
export const LIVE: readonly Flavour[] = ["js", "python", "rust"];

export interface Row {
  engine: Flavour;
  /** Null while it is worked out. */
  prediction: Prediction | null;
  /** There is no prediction, and why. */
  error: CoreError | null;
  /** The attack it is timed on, its own or another engine's. */
  attack: Attack | null;
  curve: Curve | null;
  /** While it runs: what is there so far, and the length of the current input. */
  running: { points: Point[]; length: number } | null;
  /** Why it could not be timed. */
  problem: string | null;
}

export type Rewrite = { status: "pending" } | { status: "found"; regex: string; steps: string[] } | { status: "none"; why: string };

const text = (e: unknown) => (e instanceof Error ? e.message : String(e));
const internal = (e: unknown): CoreError => ({ kind: "internal", message: text(e) });
const waiting = (): Row[] => ENGINES.map((engine) => ({ engine, prediction: null, error: null, attack: null, curve: null, running: null, problem: null }));

export class Stress {
  rows = $state.raw<Row[]>(waiting());
  rewrite = $state.raw<Rewrite>({ status: "pending" });
  /** All predictions are in. */
  settled = $state(false);
  measuring = $state(false);
  /** The computer of the recorded curves on show. */
  computer = $state<string | null>(null);

  #state: BenchState | null = null;
  #core = new Core();
  #stopwatch = new Stopwatch();
  #downloaded = downloaded(() => new URL(`${base}/pyodide/`, location.href).href);
  #timer: ReturnType<typeof setTimeout> | undefined;
  #runs = new AbortController();
  #show = 0;

  show(s: BenchState) {
    const asked = (x: BenchState | null) => x && JSON.stringify([x.flavour, x.regex, x.flags, x.operation]);
    // The axes and the test strings change nothing here.
    if (asked(this.#state) === asked(s)) return;
    const typing = this.#state !== null && this.#state.regex !== s.regex;
    this.#state = s;
    const show = ++this.#show;
    clearTimeout(this.#timer);
    this.stop();
    this.#core.cancel();
    this.rows = waiting();
    this.rewrite = { status: "pending" };
    this.settled = false;
    this.computer = null;
    this.#timer = setTimeout(() => void this.#predict(s, () => show === this.#show), typing ? TYPING_DELAY_MS : 0);
  }

  /** Times the engines that run in a browser, one after the other: together they would slow each
   *  other down. */
  async measure() {
    const s = this.#state;
    if (s === null || !this.settled || this.measuring) return;
    this.#runs = new AbortController();
    const { signal } = this.#runs;
    this.measuring = true;
    try {
      for (const engine of LIVE) {
        const row = this.rows.find((r) => r.engine === engine);
        if (signal.aborted) return;
        if (!row?.prediction || !row.attack) continue;
        this.#set(engine, { curve: null, problem: null, running: { points: [], length: 0 } });
        try {
          const curve = await measure(this.#core, row.prediction.growth, row.attack, this.#clock(engine, s, signal), (points, length) => {
            if (!signal.aborted) this.#set(engine, { running: { points, length } });
          });
          if (signal.aborted) return;
          this.#set(engine, { curve, running: null });
        } catch (e) {
          if (signal.aborted) return;
          this.#set(engine, { problem: text(e), running: null });
        }
      }
    } finally {
      if (this.#runs.signal === signal) this.measuring = false;
    }
  }

  /** Ends the runs. What was measured of an engine that has not finished is dropped. */
  stop() {
    if (!this.measuring) return;
    this.#runs.abort();
    // The regex that is running cannot be interrupted.
    this.#stopwatch.dispose();
    Object.values(this.#downloaded).forEach((w) => w.dispose());
    this.measuring = false;
    this.rows = this.rows.map((r) => (r.running ? { ...r, running: null } : r));
  }

  dispose() {
    clearTimeout(this.#timer);
    this.#show++;
    this.stop();
    this.#core.cancel();
    this.#stopwatch.dispose();
    Object.values(this.#downloaded).forEach((w) => w.dispose());
  }

  #set(engine: Flavour, change: Partial<Row>) {
    this.rows = this.rows.map((r) => (r.engine === engine ? { ...r, ...change } : r));
  }

  #clock(engine: Flavour, s: BenchState, signal: AbortSignal): Time {
    if (isDownloaded(engine)) {
      const { text: pattern } = patternFor(s, engine);
      return (input) => this.#downloaded[engine].time({ pattern, operation: s.operation, input }, signal);
    }
    const request = { regex: s.regex, flags: flagsFor(s, "js"), operation: s.operation };
    return async (input) => ({ timing: await this.#stopwatch.time({ ...request, input }, signal), version: "This browser" });
  }

  async #predict(s: BenchState, current: () => boolean) {
    const found: Partial<Record<Flavour, Prediction | null>> = {};
    const errors: Partial<Record<Flavour, CoreError>> = {};
    for (const engine of ENGINES) {
      try {
        const { value } = await this.#core.redos(patternFor(s, engine), s.operation);
        if (value.ok) found[engine] = value;
        else errors[engine] = value.error;
      } catch (e) {
        errors[engine] = internal(e);
      }
      if (!current()) return;
    }
    this.rows = this.rows.map((r) => ({ ...r, prediction: found[r.engine] ?? null, error: errors[r.engine] ?? null, attack: found[r.engine] ? attackFor(r.engine, s.flavour, found) : null }));
    this.settled = true;
    await Promise.all([this.#recorded(s, current), this.#makeSafe(s, current)]);
  }

  async #recorded(s: BenchState, current: () => boolean) {
    // Without the file the page still works.
    const curves = await recordedCurves().catch(() => null);
    for (const { engine, prediction, attack } of this.rows) {
      if (!curves || !prediction || !attack) continue;
      const known = curves.find(engine, s.operation, patternFor(s, engine).text, attack);
      if (!known || known.additive !== isAdditive(prediction.growth)) continue;
      const { points, outOfStackAt, version } = known;
      const curve = await judge(this.#core, prediction.growth, { points, outOfStackAt, version }, known.additive, true).catch(() => null);
      if (!current()) return;
      // Not over a run in this browser that was started meanwhile.
      const row = this.rows.find((r) => r.engine === engine);
      if (!curve || row?.curve || row?.running) continue;
      this.computer = curves.curves.computer;
      this.#set(engine, { curve });
    }
  }

  async #makeSafe(s: BenchState, current: () => boolean) {
    const p = patternFor(s, s.flavour);
    let rewrite: Rewrite;
    try {
      const { value } = await this.#core.makeSafe(p, s.operation);
      if (!value.ok) rewrite = { status: "none", why: value.error.message };
      else if (value.rewrite) rewrite = { status: "found", regex: regexOf(p, value.rewrite.pattern), steps: value.rewrite.steps };
      else rewrite = { status: "none", why: value.why ?? "" };
    } catch (e) {
      rewrite = { status: "none", why: text(e) };
    }
    if (current()) this.rewrite = rewrite;
  }
}
