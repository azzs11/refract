// What the Lens draws, before it has a place on the page: boxes for a parse tree, circles for an
// automaton. Everything here is a pure function.
import type { Graph, GraphEdge, TreeNode } from "../core/api";

/** Above this many nodes the page shows a summary (spec: Lens). */
export const DRAWN_LIMIT = 60;

export interface PictureNode {
  label: string;
  shape: "state" | "box";
  accepting: boolean;
}

export interface Picture {
  nodes: PictureNode[];
  edges: GraphEdge[];
  /** The start state, which gets an arrow from nowhere. */
  start: number | null;
}

export function ofGraph(g: Graph): Picture {
  return {
    nodes: g.states.map((s, i) => ({ label: String(i), shape: "state", accepting: s.accepting })),
    edges: g.edges,
    start: g.start,
  };
}

export function ofTree(nodes: TreeNode[]): Picture {
  return {
    nodes: nodes.map((n) => ({ label: n.label, shape: "box", accepting: false })),
    edges: nodes.flatMap((n, i) => (n.parent === null ? [] : [{ from: n.parent, to: i, kind: "read" as const, label: "" }])),
    start: null,
  };
}

/** A label that fits on an edge. */
export function shorten(label: string, max = 26): string {
  const chars = [...label];
  return chars.length <= max ? label : `${chars.slice(0, max - 1).join("")}…`;
}

const quoted = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

/** Graphviz source. */
export function toDot(p: Picture): string {
  const lines = ["digraph refract {", "  rankdir=LR;"];
  if (p.start !== null) lines.push("  start [shape=point];", `  start -> ${p.start};`);
  p.nodes.forEach((n, i) => {
    const shape = n.shape === "box" ? "box" : n.accepting ? "doublecircle" : "circle";
    lines.push(`  ${i} [shape=${shape}, label=${quoted(n.label)}];`);
  });
  for (const e of p.edges) {
    const style = e.kind === "read" ? "" : ", style=dashed";
    lines.push(`  ${e.from} -> ${e.to}${e.label === "" ? "" : ` [label=${quoted(e.label)}${style}]`};`);
  }
  return `${[...lines, "}"].join("\n")}\n`;
}
