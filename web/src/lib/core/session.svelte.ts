// Runs the parser and the analysis as the state changes (spec: Bench → Dynamics): the parser
// 150 ms after the last keystroke, the analysis 400 ms after it or on Enter, and at once for
// anything that is not typing. A change cancels what is running.
import { base } from "$app/paths";
import { recordedRuns } from "../recorded";
import type { BenchState } from "../state/schema";
import type { Analysis } from "../types";
import { analyse, pending } from "./analyse";
import { Core } from "./api";
import { live } from "./live";
import { patternFor, regexRange } from "./patterns";
import { downloaded } from "./engines";

const PARSE_DELAY_MS = 150;
const ANALYSE_DELAY_MS = 400;

export interface Diagnostic {
  message: string;
  /** What it is about, as string indices in the regex. */
  start: number;
  end: number;
  /** The source engine accepts the regex, but the analysis does not cover it. */
  unsupported: boolean;
}

/** The two states differ only in text the user types. */
function typed(a: BenchState, b: BenchState): boolean {
  const rest = (s: BenchState) => JSON.stringify({ ...s, regex: "", tests: s.tests.length });
  return rest(a) === rest(b);
}

export class Session {
  analysis = $state.raw<Analysis>({ results: [], relations: {}, explanations: [] });
  diagnostic = $state.raw<Diagnostic | null>(null);

  #core = new Core();
  #parser = new Core();
  #downloaded = downloaded(() => new URL(`${base}/pyodide/`, location.href).href);
  #last: BenchState | null = null;
  #run = new AbortController();
  #timers: { parse?: ReturnType<typeof setTimeout>; analyse?: ReturnType<typeof setTimeout> } = {};

  update(s: BenchState) {
    const typing = this.#last !== null && typed(this.#last, s);
    this.#last = s;
    this.#stop();
    // Verdicts about the old text must not stand next to the new text.
    this.analysis = pending(s);
    if (s.regex === "") {
      this.diagnostic = null;
      return;
    }
    this.#timers.parse = setTimeout(() => void this.#parse(s), typing ? PARSE_DELAY_MS : 0);
    this.#timers.analyse = setTimeout(() => this.#analyse(s), typing ? ANALYSE_DELAY_MS : 0);
  }

  /** Analyses now instead of after the pause (Enter). */
  flush() {
    if (this.#timers.analyse === undefined || this.#last === null) return;
    clearTimeout(this.#timers.analyse);
    this.#analyse(this.#last);
  }

  dispose() {
    this.#stop();
    Object.values(this.#downloaded).forEach((w) => w.dispose());
  }

  #stop() {
    clearTimeout(this.#timers.parse);
    clearTimeout(this.#timers.analyse);
    this.#timers = {};
    this.#run.abort();
    this.#core.cancel();
    this.#parser.cancel();
  }

  #analyse(s: BenchState) {
    this.#timers.analyse = undefined;
    this.#run = new AbortController();
    const { signal } = this.#run;
    const emit = (a: Analysis) => {
      if (!signal.aborted) this.analysis = a;
    };
    void analyse(s, { core: this.#core, live, downloaded: this.#downloaded, recorded: recordedRuns }, emit, signal);
  }

  async #parse(s: BenchState) {
    const p = patternFor(s, s.flavour);
    try {
      const { value } = await this.#parser.parse(p);
      if (this.#last !== s) return;
      if (value.ok) {
        this.diagnostic = null;
        return;
      }
      const [start, end] = regexRange(p, s.regex, value.error.span ?? [0, 0]);
      this.diagnostic = { message: value.error.message, start, end, unsupported: value.error.kind !== "syntax" };
    } catch {
      // Cancelled by a newer edit, or the core did not load, which the lanes report.
    }
  }
}
