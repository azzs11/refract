// One analysis of the Bench state. Every engine gets its model's prediction and, where it can
// run, its own answer: JavaScript in this browser, the others from a recording, Python and Rust also
// after a download. Then each engine is compared with the baseline over every string, and a
// string that separates two models is tried on the engines themselves. Results are emitted as
// they arrive. What it needs is passed in, so the tests run without a browser.
import { explain } from "../cases";
import { engine as engineInfo, type EngineId } from "../engines";
import { isRecordedEngine, type RecordedRuns } from "../recorded";
import { baselineOf } from "../state/actions";
import type { BenchState } from "../state/schema";
import type { Analysis, EngineResult, Evidence, Ran, Relation, TestOutcome } from "../types";
import type { Core } from "./api";
import type { LiveReply, LiveRequest } from "./live";
import { flagsFor, isFlavour, patternFor } from "./patterns";
import { isDownloaded, type Downloaded } from "./engines";
import type { EngineWorker } from "./engine-worker";

export interface Deps {
  core: Pick<Core, "predict" | "relate">;
  live: (r: LiveRequest, signal: AbortSignal) => Promise<LiveReply>;
  downloaded: Record<Downloaded, Pick<EngineWorker, "run" | "loaded" | "loading">>;
  recorded: () => Promise<Pick<RecordedRuns, "find">>;
}

export function pending(s: BenchState): Analysis {
  return { results: s.engines.map((engine) => ({ engine, status: "pending" })), relations: {}, explanations: explain(s) };
}

const text = (e: unknown) => (e instanceof Error ? e.message : String(e));
const failed = (e: unknown) => `The analysis failed: ${text(e)}`;
const LIVE: Evidence = { level: "confirmed", label: "Confirmed live" };

/** What an engine itself did, or null when it cannot run here and there is no recording. */
type Run = (LiveReply & { version: string; evidence: Evidence }) | null;

/** Why the engine's answer contradicts its model, if it does. The engine in this browser is not
 *  the pinned version its model was built from. */
function contradiction(run: NonNullable<Run>, model: EngineResult): string | undefined {
  const note = (what: string) => `${run.version} and the ${engineInfo(model.engine).engine} model disagree on ${what}, so nothing is claimed about other strings`;
  if (run.status === "slow" || model.status === "unavailable") return undefined;
  if ((run.status === "rejected") !== (model.status === "error")) return note("whether the regex is valid");
  if (run.status !== "done" || model.status !== "unconfirmed") return undefined;
  const i = run.tests.findIndex((t, k) => t.matched !== model.tests[k]?.matched);
  return i < 0 ? undefined : note(`test string ${i + 1}`);
}

function resultOf(engine: EngineId, run: NonNullable<Run>, note: string | undefined): EngineResult {
  const { version, evidence } = run;
  switch (run.status) {
    case "done":
      return { engine, status: "done", tests: run.tests, version, evidence, note };
    case "rejected":
      return { engine, status: "error", reason: run.message, version, evidence };
    case "slow":
      return { engine, status: "slow", ms: run.ms, budgetMs: run.budgetMs };
  }
}

export async function analyse(s: BenchState, deps: Deps, emit: (a: Analysis) => void, signal: AbortSignal): Promise<void> {
  let a = pending(s);
  const update = (change: Partial<Analysis>) => {
    if (signal.aborted) return;
    a = { ...a, ...change };
    emit(a);
  };
  const setResult = (r: EngineResult) => update({ results: a.results.map((x) => (x.engine === r.engine ? r : x)) });
  const setRelation = (id: EngineId, r: Relation) => update({ relations: { ...a.relations, [id]: r } });
  const base = baselineOf(s);
  let ms = 0;

  const predict = async (engine: EngineId): Promise<EngineResult> => {
    if (!isFlavour(engine)) return { engine, status: "unavailable", note: "Not on the Bench yet" };
    try {
      const r = await deps.core.predict(patternFor(s, engine), s.operation, s.tests);
      ms += r.ms;
      if (r.value.ok) return { engine, status: "unconfirmed", tests: r.value.matches.map((matched) => ({ matched })) };
      const { kind, message } = r.value.error;
      if (kind === "syntax") return { engine, status: "error", reason: message };
      return { engine, status: "unavailable", note: `No prediction: ${message}` };
    } catch (e) {
      return { engine, status: "unavailable", note: failed(e) };
    }
  };

  /** The engine's own answers on `tests`. */
  const run = async (id: EngineId, tests: string[], waiting?: (note: string) => void): Promise<Run> => {
    if (id === "js") {
      const reply = await deps.live({ regex: s.regex, flags: flagsFor(s, "js"), operation: s.operation, tests }, signal);
      return { ...reply, version: "This browser", evidence: LIVE };
    }
    if (!isRecordedEngine(id)) return null;
    const pattern = patternFor(s, id).text;
    // Without the recordings file the page still works.
    const found = await deps.recorded().then((r) => r.find(id, s.operation, pattern, tests), () => null);
    if (found) {
      const evidence: Evidence = { level: "recorded", label: `Recorded on ${found.version}` };
      if ("rejected" in found) return { status: "rejected", message: found.rejected, version: found.version, evidence };
      return { status: "done", tests: found.tests, version: found.version, evidence };
    }
    if (!isDownloaded(id)) return null;
    const worker = deps.downloaded[id];
    if (!worker.loaded) waiting?.(worker.loading);
    return { ...(await worker.run({ pattern, operation: s.operation, tests }, signal)), evidence: LIVE };
  };

  /** Notes on engines that contradict their model: what the models say about other strings
   *  does not hold for them. */
  const contradicted = new Map<EngineId, string>();
  const doubt = (id: EngineId) => contradicted.get(id) ?? (base === null ? undefined : contradicted.get(base));

  const settle = async (id: EngineId): Promise<void> => {
    const model = await predict(id);
    // JavaScript answers at once; for the others the prediction bridges the wait.
    if (id !== "js") setResult(model);
    const withNote = (note: string): EngineResult => (model.status === "unconfirmed" ? { ...model, note } : model);
    try {
      const r = await run(id, s.tests, (note) => setResult(withNote(note)));
      if (r === null) return;
      const note = contradiction(r, model);
      if (note !== undefined) contradicted.set(id, note);
      setResult(resultOf(id, r, note));
    } catch (e) {
      if (signal.aborted) return;
      setResult(model.status === "unconfirmed" ? withNote(`The engine could not run: ${text(e)}`) : model);
    }
  };

  const relate = async (id: EngineId, to: EngineId): Promise<void> => {
    if (!isFlavour(id) || !isFlavour(to)) return;
    // Rejecting the regex is the whole answer.
    const rejects = (e: EngineId) => a.results.find((r) => r.engine === e)?.status === "error";
    if (rejects(id) || rejects(to)) return;
    const unknown = (note: string) => setRelation(id, { kind: "unknown", note });
    const note = doubt(id);
    if (note !== undefined) return unknown(note);
    try {
      const r = await deps.core.relate(patternFor(s, to), patternFor(s, id), s.operation);
      ms += r.ms;
      const v = r.value;
      if (!v.ok) unknown(`Not compared on every string: ${v.error.message}`);
      else if (v.relation === "same") setRelation(id, { kind: "same", crossChecked: v.cross_checked });
      else if (v.relation === "bounded") setRelation(id, { kind: "bounded", maxLen: v.max_len });
      else setRelation(id, { kind: "differs", witness: v.witness });
    } catch (e) {
      unknown(failed(e));
    }
  };

  /** Tries the string that separates the two models on the two engines. */
  const replay = async (id: EngineId, to: EngineId): Promise<void> => {
    const relation = a.relations[id];
    if (relation?.kind !== "differs") return;
    const one = async (e: EngineId): Promise<Ran | null> => {
      const r = await run(e, [relation.witness]);
      return r?.status === "done" ? { outcome: r.tests[0]!, version: r.version, evidence: r.evidence } : null;
    };
    try {
      const [baseline, engine] = await Promise.all([one(to), one(id)]);
      if (!baseline || !engine) return;
      if (baseline.outcome.matched !== engine.outcome.matched) setRelation(id, { ...relation, shown: { baseline, engine } });
      else setRelation(id, { kind: "unknown", note: `The models differ on ${JSON.stringify(relation.witness)}, but ${engine.version} and ${baseline.version} do not` });
    } catch {
      // The difference stays a prediction.
    }
  };

  const settling = new Map(s.engines.map((id) => [id, settle(id)]));
  const others = s.engines.filter((id) => id !== base);
  // These may still be loading: the comparison does not wait for them, and is corrected below.
  await Promise.all(s.engines.filter((id) => !isDownloaded(id)).map((id) => settling.get(id)));
  if (base !== null) for (const id of others) if (!signal.aborted) await relate(id, base);
  update({ ms: Math.round(ms) });
  if (base === null) return;
  await Promise.all(others.map(async (id) => {
    await Promise.all([settling.get(id), settling.get(base)]);
    if (signal.aborted) return;
    const note = doubt(id);
    if (note !== undefined) setRelation(id, { kind: "unknown", note });
    else await replay(id, base);
  }));
}
