// The URL hash codec (spec: L3, Sharing): `#s=<version>.<base64url(deflate(JSON))>`, short and
// versioned. The default state is the empty hash. Decoding never throws: a bad or newer link
// falls back to the default state with a message the page shows.
import { deflateSync, inflateSync, strFromU8, strToU8 } from "fflate";
import { DEFAULT_STATE, SCHEMA_VERSION, normalize, sameState, type BenchState } from "./schema";

// Compact keys keep links short; a field equal to the default is left out.
type Wire = { f?: string; r?: string; o?: string; g?: string; t?: string[]; e?: string[]; b?: string; l?: { m?: string; e?: string; a?: string; i?: string }; x?: { x?: boolean; y?: boolean } };

function toBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(s: string): Uint8Array {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** The hash for a state, without the leading `#` ("" for the default state). */
export function encodeHash(state: BenchState): string {
  if (sameState(state, DEFAULT_STATE)) return "";
  const s = normalize(state);
  const d = DEFAULT_STATE;
  const wire: Wire = {};
  if (s.flavour !== d.flavour) wire.f = s.flavour;
  if (s.regex !== d.regex) wire.r = s.regex;
  if (s.operation !== d.operation) wire.o = s.operation;
  if (JSON.stringify(s.tests) !== JSON.stringify(d.tests)) wire.t = s.tests;
  if (JSON.stringify(s.engines) !== JSON.stringify(d.engines)) wire.e = s.engines;
  if (s.flags) wire.g = s.flags;
  if (s.baseline) wire.b = s.baseline;
  if (JSON.stringify(s.lens) !== JSON.stringify(d.lens)) {
    wire.l = {};
    if (s.lens.mode !== d.lens.mode) wire.l.m = s.lens.mode;
    if (s.lens.engine) wire.l.e = s.lens.engine;
    if (s.lens.against) wire.l.a = s.lens.against;
    if (s.lens.input !== null) wire.l.i = s.lens.input;
  }
  if (JSON.stringify(s.stress) !== JSON.stringify(d.stress)) {
    wire.x = {};
    if (s.stress.logX !== d.stress.logX) wire.x.x = s.stress.logX;
    if (s.stress.logY !== d.stress.logY) wire.x.y = s.stress.logY;
  }
  return `s=${SCHEMA_VERSION}.${toBase64Url(deflateSync(strToU8(JSON.stringify(wire)), { level: 9 }))}`;
}

export interface Decoded {
  state: BenchState;
  /** Why the link could not be used as given (shown to the user); null when it was fine. */
  error: string | null;
}

export function decodeHash(hash: string): Decoded {
  const h = hash.replace(/^#/, "");
  if (h === "") return { state: normalize(DEFAULT_STATE), error: null };
  const m = /^s=(\d+)\.([A-Za-z0-9_-]+)$/.exec(h);
  if (!m) return { state: normalize(DEFAULT_STATE), error: "This link is not a Refract permalink, so the default example is shown." };
  const version = Number(m[1]);
  if (version !== SCHEMA_VERSION) {
    return {
      state: normalize(DEFAULT_STATE),
      error: version > SCHEMA_VERSION
        ? `This link was made by a newer version of Refract (schema ${version}); the default example is shown.`
        : `This link uses an old format (schema ${version}) that is no longer read; the default example is shown.`,
    };
  }
  try {
    const w = JSON.parse(strFromU8(inflateSync(fromBase64Url(m[2]!)))) as Partial<Wire>;
    return {
      state: normalize({
        flavour: w.f ?? DEFAULT_STATE.flavour,
        regex: w.r ?? DEFAULT_STATE.regex,
        operation: w.o ?? DEFAULT_STATE.operation,
        flags: w.g ?? "",
        tests: w.t ?? DEFAULT_STATE.tests,
        engines: w.e ?? DEFAULT_STATE.engines,
        baseline: w.b ?? null,
        lens: { mode: w.l?.m, engine: w.l?.e, against: w.l?.a, input: w.l?.i },
        stress: { logX: w.x?.x, logY: w.x?.y },
      }),
      error: null,
    };
  } catch {
    return { state: normalize(DEFAULT_STATE), error: "This link is damaged (it could not be decompressed); the default example is shown." };
  }
}
