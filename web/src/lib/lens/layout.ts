// Places a picture with ELK (layered, left to right). ELK runs in its own Web Worker and is only
// downloaded when a picture is drawn.
import type { ELK, ElkNode, ElkExtendedEdge, ElkPoint } from "elkjs/lib/elk-api";
import { shorten, type Picture } from "./picture";

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PlacedEdge {
  /** SVG path data for the line and for the arrow head. */
  line: string;
  head: string;
  /** Centre of the label. */
  label: { x: number; y: number } | null;
}

export interface Placed {
  width: number;
  height: number;
  nodes: Box[];
  edges: PlacedEdge[];
  entry: PlacedEdge | null;
}

export const RADIUS = 18;
const CHAR = 7.4; // JetBrains Mono at 12 px, with a little air.
const LINE = 16;
const CORNER = 6;
const HEAD = 7;

const width = (label: string) => Math.ceil([...label].length * CHAR);

export function toElk(p: Picture): ElkNode {
  const node = (i: number) => `n${i}`;
  const children: ElkNode[] = p.nodes.map((n, i) =>
    n.shape === "state"
      ? { id: node(i), width: 2 * RADIUS, height: 2 * RADIUS }
      : { id: node(i), width: width(n.label) + 24, height: 32 },
  );
  const edges: ElkExtendedEdge[] = p.edges.map((e, i) => ({
    id: `e${i}`,
    sources: [node(e.from)],
    targets: [node(e.to)],
    labels: e.label === "" ? [] : [{ text: e.label, width: width(shorten(e.label)), height: LINE }],
  }));
  if (p.start !== null) {
    children.unshift({ id: "entry", width: 1, height: 1 });
    edges.unshift({ id: "entry-edge", sources: ["entry"], targets: [node(p.start)] });
  }
  return {
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": "RIGHT",
      "elk.edgeRouting": "ORTHOGONAL",
      "elk.padding": "[top=16,left=16,bottom=16,right=16]",
      "elk.spacing.nodeNode": "28",
      "elk.spacing.edgeLabel": "4",
      "elk.layered.spacing.nodeNodeBetweenLayers": "36",
      "elk.layered.cycleBreaking.strategy": "MODEL_ORDER",
      "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
      "elk.layered.nodePlacement.strategy": "NETWORK_SIMPLEX",
    },
    children,
    edges,
  };
}

/** ELK ends edges on a node's box. This moves an end from there onto the circle in it. */
function onCircle(p: ElkPoint, next: ElkPoint, box: Box): ElkPoint {
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const reach = (off: number) => Math.sqrt(Math.max(0, RADIUS ** 2 - off ** 2));
  if (Math.abs(p.y - next.y) < 0.01) return { x: cx + Math.sign(p.x - cx) * reach(p.y - cy), y: p.y };
  return { x: p.x, y: cy + Math.sign(p.y - cy) * reach(p.x - cx) };
}

const n = (x: number) => String(Math.round(x * 10) / 10);

/** A line through the points with rounded corners. */
export function rounded(points: ElkPoint[]): string {
  const [first, ...rest] = points;
  if (!first) return "";
  let d = `M${n(first.x)} ${n(first.y)}`;
  rest.forEach((p, i) => {
    const before = points[i]!;
    const after = rest[i + 1];
    if (!after) {
      d += `L${n(p.x)} ${n(p.y)}`;
      return;
    }
    const toward = (q: ElkPoint) => {
      const length = Math.hypot(q.x - p.x, q.y - p.y);
      const t = length === 0 ? 0 : Math.min(CORNER, length / 2) / length;
      return `${n(p.x + (q.x - p.x) * t)} ${n(p.y + (q.y - p.y) * t)}`;
    };
    d += `L${toward(before)}Q${n(p.x)} ${n(p.y)} ${toward(after)}`;
  });
  return d;
}

function arrow(tip: ElkPoint, from: ElkPoint): string {
  const length = Math.hypot(tip.x - from.x, tip.y - from.y) || 1;
  const [ux, uy] = [(tip.x - from.x) / length, (tip.y - from.y) / length];
  const [bx, by] = [tip.x - ux * HEAD, tip.y - uy * HEAD];
  const half = HEAD / 2;
  return `M${n(tip.x)} ${n(tip.y)}L${n(bx - uy * half)} ${n(by + ux * half)}L${n(bx + uy * half)} ${n(by - ux * half)}Z`;
}

export function fromElk(p: Picture, root: ElkNode): Placed {
  const boxes = new Map((root.children ?? []).map((c) => [c.id, { x: c.x ?? 0, y: c.y ?? 0, width: c.width ?? 0, height: c.height ?? 0 }]));
  const edges = new Map((root.edges ?? []).map((e) => [e.id, e]));
  const place = (id: string, from: string, to: string): PlacedEdge => {
    const e = edges.get(id);
    const s = e?.sections?.[0];
    if (!e || !s) return { line: "", head: "", label: null };
    const points = [s.startPoint, ...(s.bendPoints ?? []), s.endPoint];
    const circle = p.nodes[0]?.shape === "state";
    const last = points.length - 1;
    if (circle && from !== "entry") points[0] = onCircle(points[0]!, points[1]!, boxes.get(from)!);
    if (circle) points[last] = onCircle(points[last]!, points[last - 1]!, boxes.get(to)!);
    const l = e.labels?.[0];
    return {
      line: rounded(points),
      head: circle ? arrow(points[last]!, points[last - 1]!) : "",
      label: l ? { x: (l.x ?? 0) + (l.width ?? 0) / 2, y: (l.y ?? 0) + (l.height ?? 0) / 2 } : null,
    };
  };
  return {
    width: root.width ?? 0,
    height: root.height ?? 0,
    nodes: p.nodes.map((_, i) => boxes.get(`n${i}`)!),
    edges: p.edges.map((e, i) => place(`e${i}`, `n${e.from}`, `n${e.to}`)),
    entry: p.start === null ? null : place("entry-edge", "entry", `n${p.start}`),
  };
}

export class Layouter {
  #elk: Promise<{ elk: ELK; broken: Promise<never> }> | null = null;

  async place(p: Picture): Promise<Placed> {
    this.#elk ??= this.#load();
    try {
      const { elk, broken } = await this.#elk;
      return fromElk(p, await Promise.race([elk.layout(toElk(p)), broken]));
    } catch (e) {
      // A failed download must not be the answer for every later picture.
      this.dispose();
      throw e;
    }
  }

  dispose() {
    void this.#elk?.then((e) => e.elk.terminateWorker(), () => undefined);
    this.#elk = null;
  }

  async #load() {
    const [{ default: Elk }, { default: url }] = await Promise.all([import("elkjs/lib/elk-api.js"), import("elkjs/lib/elk-worker.min.js?url")]);
    const worker = new Worker(url);
    // ELK itself never answers when its worker fails to load.
    const broken = new Promise<never>((_, reject) => {
      worker.onerror = (e) => reject(new Error(e.message || "the layout engine did not load"));
    });
    broken.catch(() => undefined);
    return { elk: new Elk({ workerFactory: () => worker }), broken };
  }
}
