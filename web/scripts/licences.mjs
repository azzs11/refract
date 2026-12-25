// Writes src/wasm/licences.json: every library that is part of the site, with its licence text.
// Run by build-wasm.sh, because only then are both the crates and the npm packages at hand.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const web = fileURLToPath(new URL("..", import.meta.url));
const cargo = (...args) => execFileSync("cargo", args, { cwd: join(web, ".."), encoding: "utf8", maxBuffer: 1 << 28 });

/** What a package says about its licence, in its own words. */
function texts(dir) {
  const files = readdirSync(dir).filter((f) => /^(licen[cs]e|copying|notice|unlicense)/i.test(f)).sort();
  return files.map((f) => readFileSync(join(dir, f), "utf8").trim()).join("\n\n");
}

/** A link to a package; npm also allows `owner/name` for one on GitHub. */
const address = (url) => url.replace(/^git\+/, "").replace(/\.git$/, "").replace(/^(github:)?([\w.-]+\/[\w.-]+)$/, "https://github.com/$2");

/** The npm packages that end up in the site, and what they depend on. */
function packages() {
  const { dependencies } = JSON.parse(readFileSync(join(web, "package.json"), "utf8"));
  const shipped = [...Object.keys(dependencies), "svelte", "@sveltejs/kit", "pyodide", "@fontsource-variable/inter", "@fontsource-variable/newsreader", "@fontsource-variable/jetbrains-mono"];
  // Tools of these two run at build time only.
  const leaves = new Set(["svelte", "@sveltejs/kit", "pyodide"]);
  const seen = new Map();
  const visit = (name) => {
    if (seen.has(name)) return;
    const dir = join(web, "node_modules", name);
    const p = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    const url = p.homepage ?? (typeof p.repository === "string" ? p.repository : p.repository?.url);
    seen.set(name, { name, version: p.version, licence: p.license, url: address(url), text: texts(dir) });
    if (!leaves.has(name)) Object.keys(p.dependencies ?? {}).forEach(visit);
  };
  shipped.forEach(visit);
  return [...seen.values()];
}

/** The crates linked into the two WebAssembly files (not the macros that only run at build time). */
function crates() {
  const used = new Set(cargo("tree", "--locked", "-p", "refract-wasm", "-p", "refract-rust-runner", "--target", "wasm32-unknown-unknown", "-e", "normal,no-proc-macro", "--prefix", "none", "-f", "{p}").split("\n").map((l) => l.split(" ").slice(0, 2).join(" ")));
  const all = JSON.parse(cargo("metadata", "--locked", "--filter-platform", "wasm32-unknown-unknown", "--format-version", "1")).packages;
  return all
    .filter((p) => p.source !== null && used.has(`${p.name} v${p.version}`))
    .map((p) => ({ name: p.name, version: p.version, licence: p.license, url: p.repository ?? `https://crates.io/crates/${p.name}`, text: texts(dirname(p.manifest_path)) }));
}

const out = join(web, "src/wasm");
if (!existsSync(out)) throw new Error("src/wasm is missing: run npm run wasm");
const list = [...packages(), ...crates()].sort((a, b) => a.name.localeCompare(b.name));
writeFileSync(join(out, "licences.json"), JSON.stringify(list, null, 1));
console.log(`${list.length} libraries in licences.json`);
