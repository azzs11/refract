// Loads Rust's regex crate as WebAssembly, then answers match and timing requests with it.
import init, { Run, answer } from "../../wasm/refract_rust_runner.js";
import type { MatchRequest, RunnerReply, TimingRequest, ToPage } from "./engine-worker";
import { meanTime, type Timing } from "./stopwatch";

const send = (m: ToPage) => self.postMessage(m);
const ask = <T,>(request: object) => JSON.parse(answer(JSON.stringify({ id: 0, ...request }))) as T;

function time({ pattern, operation, input }: TimingRequest): Timing {
  let run: Run;
  try {
    run = new Run(pattern, operation, input);
  } catch (error) {
    return { status: "rejected", message: String(error) };
  }
  const secs = meanTime((times) => {
    const t0 = performance.now();
    run.repeat(times);
    return (performance.now() - t0) / 1000;
  });
  run.free();
  return { status: "done", secs };
}

self.onmessage = ({ data }: MessageEvent<MatchRequest | TimingRequest>) => {
  if ("input" in data) send({ timing: time(data) });
  else send({ reply: ask<RunnerReply>({ op: "match", mode: data.operation, pattern: data.pattern, inputs: data.tests }) });
};

init().then(
  () => send({ ready: ask<{ version: string }>({ op: "version" }).version }),
  (error: unknown) => send({ failed: error instanceof Error ? error.message : String(error) }),
);
