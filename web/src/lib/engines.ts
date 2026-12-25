// Engine identity (spec: Visual system → Engine identity). The one file that holds engine
// colours, patterns and shapes. Colour is never the only signal: every engine also has a hatch
// pattern, a shape and its name. Fill is for pattern backgrounds; ink is for lines and labels
// (≥ 4.5:1 on its own fill, checked).

export type EngineId = "js" | "python" | "go" | "java" | "pcre2" | "rust" | "ruby" | "dotnet";
export type PatternKind = "diagonal" | "dots" | "horizontal" | "crosshatch" | "vertical" | "waves" | "zigzag" | "checker";
export type ShapeKind = "circle" | "square" | "triangle" | "diamond" | "pentagon" | "hexagon" | "cross" | "star";

export interface Engine {
  id: EngineId;
  name: string;
  /** Pinned engine and version the models are built from. */
  engine: string;
  fill: string;
  ink: string;
  pattern: PatternKind;
  shape: ShapeKind;
  /** How its line is broken in a chart (stroke-dasharray); "" is a full line. */
  dash: string;
  /** Release in which the engine joins the Bench. */
  ships: "v0.5" | "v0.8" | "v1.0";
  /** Keyboard shortcut that toggles the lane (1–8). */
  key: number;
}

/** The shapes, on a square of 16. */
export const SHAPE_PATHS: Record<ShapeKind, string> = {
  circle: "M8 1.5 A6.5 6.5 0 1 1 7.99 1.5 Z",
  square: "M2 2 H14 V14 H2 Z",
  triangle: "M8 1.5 L14.5 14 H1.5 Z",
  diamond: "M8 1 L15 8 L8 15 L1 8 Z",
  pentagon: "M8 1.2 L14.6 6 L12.1 14 H3.9 L1.4 6 Z",
  hexagon: "M4.5 2 H11.5 L15 8 L11.5 14 H4.5 L1 8 Z",
  cross: "M6 1.5 H10 V6 H14.5 V10 H10 V14.5 H6 V10 H1.5 V6 H6 Z",
  star: "M8 1 L9.9 5.9 L15 6.2 L11 9.5 L12.3 14.6 L8 11.8 L3.7 14.6 L5 9.5 L1 6.2 L6.1 5.9 Z",
};

export const ENGINES: readonly Engine[] = [
  { id: "js", name: "JavaScript", engine: "V8 14.6", fill: "#F6E7A8", ink: "#7A5A00", pattern: "diagonal", shape: "circle", dash: "", ships: "v0.5", key: 1 },
  { id: "python", name: "Python re", engine: "CPython 3.15.2", fill: "#CBE2F6", ink: "#1F5A8F", pattern: "dots", shape: "square", dash: "8 3", ships: "v0.5", key: 2 },
  { id: "go", name: "Go (RE2)", engine: "Go 1.27.4", fill: "#C2EAE4", ink: "#0F6B63", pattern: "horizontal", shape: "triangle", dash: "2 3", ships: "v0.5", key: 3 },
  { id: "java", name: "Java", engine: "JDK 25.0.5.1", fill: "#F3D5B5", ink: "#8A4B08", pattern: "crosshatch", shape: "diamond", dash: "10 3 2 3", ships: "v0.5", key: 4 },
  { id: "pcre2", name: "PCRE2", engine: "PCRE2", fill: "#DAD3F1", ink: "#50409A", pattern: "vertical", shape: "pentagon", dash: "5 3", ships: "v0.8", key: 5 },
  { id: "rust", name: "Rust", engine: "regex 1.13", fill: "#D8E8BE", ink: "#4C6B1A", pattern: "waves", shape: "hexagon", dash: "14 4", ships: "v0.8", key: 6 },
  { id: "ruby", name: "Ruby", engine: "Onigmo", fill: "#F2CFDD", ink: "#9B2F5A", pattern: "zigzag", shape: "cross", dash: "2 2 6 2", ships: "v1.0", key: 7 },
  { id: "dotnet", name: ".NET", engine: ".NET", fill: "#D6DCE3", ink: "#3E4C5E", pattern: "checker", shape: "star", dash: "12 3 2 3 2 3", ships: "v1.0", key: 8 },
];

/** The engines on the Bench in this release. Layouts keep room for all eight. */
export const SHIPPED: readonly Engine[] = ENGINES.filter((e) => e.ships === "v0.5");

export function engine(id: EngineId): Engine {
  const e = ENGINES.find((x) => x.id === id);
  if (!e) throw new Error(`unknown engine ${id}`);
  return e;
}

/** Inline style that hands an engine's colours to a component as CSS variables. */
export function engineVars(e: Engine): string {
  return `--eng-fill:${e.fill};--eng-ink:${e.ink}`;
}
