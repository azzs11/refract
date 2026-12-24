// Puts CPython for the browser where the site serves it: static/pyodide/ (generated,
// gitignored). Self-hosted, because the page makes no third-party requests.
import { cpSync, mkdirSync } from "node:fs";

const from = new URL("../node_modules/pyodide/", import.meta.url);
const to = new URL("../static/pyodide/", import.meta.url);
mkdirSync(to, { recursive: true });
for (const f of ["pyodide.mjs", "pyodide.asm.mjs", "pyodide.asm.wasm", "python_stdlib.zip", "pyodide-lock.json", "README.md"]) cpSync(new URL(f, from), new URL(f, to));
