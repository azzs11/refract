// Loads CPython, then answers match requests with the runner that also made the recordings.
import type { PyodideAPI } from "pyodide";
import runner from "../../../../oracle/python/runner.py?raw";
import type { PythonRequest, RunnerReply, ToPage } from "./python";

const send = (m: ToPage) => self.postMessage(m);
let handle: ((request: string) => string) | undefined;

const ASK = `
def ask(request):
    return json.dumps(handle(json.loads(request)))
`;

async function load(base: string) {
  // Served as it is, not bundled: the module looks for its files next to itself.
  const { loadPyodide } = (await import(/* @vite-ignore */ `${base}pyodide.mjs`)) as { loadPyodide: (o: { indexURL: string }) => Promise<PyodideAPI> };
  const pyodide = await loadPyodide({ indexURL: base });
  // Not __main__: there the runner would wait for standard input.
  const globals = pyodide.toPy({ __name__: "runner" });
  pyodide.runPython(runner + ASK, { globals });
  handle = globals.get("ask") as (request: string) => string;
  send({ ready: (JSON.parse(handle(JSON.stringify({ id: 0, op: "version" }))) as { version: string }).version });
}

self.onmessage = (e: MessageEvent<{ base: string } | PythonRequest>) => {
  if ("base" in e.data) {
    load(e.data.base).catch((error: unknown) => send({ failed: error instanceof Error ? error.message : String(error) }));
    return;
  }
  const { pattern, operation, tests } = e.data;
  send({ reply: JSON.parse(handle!(JSON.stringify({ id: 1, op: "match", mode: operation, pattern, inputs: tests }))) as RunnerReply });
};
