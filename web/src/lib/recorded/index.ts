// What the pinned engines did, recorded by scripts/record.mjs and replayed by CI. Only the
// exact pattern text, operation and test string count: nothing is inferred from a recording.
import type { Flavour, Operation, TestOutcome } from "../types";

export type RecordedEngine = Exclude<Flavour, "js">;
export type Recording = { error: string } | { tests: Record<string, TestOutcome> };
export interface Recordings {
  /** The engine and its version, as engines.ts names them. */
  engines: Record<RecordedEngine, string>;
  entries: [engine: RecordedEngine, operation: Operation, pattern: string, recording: Recording][];
}

const RECORDED: readonly string[] = ["python", "go", "java", "pcre2", "rust"] satisfies RecordedEngine[];
export const isRecordedEngine = (id: string): id is RecordedEngine => RECORDED.includes(id);

export class RecordedRuns {
  #entries: Map<string, Recording>;

  constructor(readonly recordings: Recordings) {
    this.#entries = new Map(recordings.entries.map(([engine, op, pattern, r]) => [JSON.stringify([engine, op, pattern]), r]));
  }

  /** The engine's answer, or null unless every test string was recorded. */
  find(engine: RecordedEngine, op: Operation, pattern: string, tests: string[]): { version: string; rejected: string } | { version: string; tests: TestOutcome[] } | null {
    const r = this.#entries.get(JSON.stringify([engine, op, pattern]));
    if (!r) return null;
    const version = this.recordings.engines[engine];
    if ("error" in r) return { version, rejected: r.error };
    const found = tests.flatMap((t) => (Object.hasOwn(r.tests, t) ? [r.tests[t]!] : []));
    return found.length === tests.length ? { version, tests: found } : null;
  }
}

let loaded: Promise<RecordedRuns> | undefined;
/** The recordings, fetched once (a separate file, so the page does not wait for it). */
export function recordedRuns(): Promise<RecordedRuns> {
  loaded ??= import("./recordings.json").then((m) => new RecordedRuns(m.default as unknown as Recordings));
  return loaded;
}
