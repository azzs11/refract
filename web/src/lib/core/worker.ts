// Hosts refract-core (WebAssembly) off the main thread: the page never blocks on an analysis.
import init, * as core from "../../wasm/refract_wasm.js";

type Call = { id: number; fn: string; args: string[] };

const ready = init();

self.onmessage = async (e: MessageEvent<Call>) => {
  const { id, fn, args } = e.data;
  try {
    await ready;
    const t0 = performance.now();
    const text = (core as unknown as Record<string, (...a: string[]) => string>)[fn]!(...args);
    self.postMessage({ id, value: JSON.parse(text), ms: performance.now() - t0 });
  } catch (err) {
    self.postMessage({ id, error: String(err) });
  }
};
