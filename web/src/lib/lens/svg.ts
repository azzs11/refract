// A picture as an SVG file that needs nothing from this page.
import type { Placed } from "./layout";
import { RADIUS } from "./layout";
import { shorten, type Picture } from "./picture";

export interface Colours {
  paper: string;
  ink: string;
  muted: string;
}

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function toSvg(p: Picture, at: Placed, c: Colours): string {
  const out = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(at.width)}" height="${Math.ceil(at.height)}" viewBox="0 0 ${Math.ceil(at.width)} ${Math.ceil(at.height)}" font-family="JetBrains Mono, monospace" font-size="12">`,
    `<rect width="100%" height="100%" fill="${c.paper}"/>`,
  ];
  const line = (d: string, head: string, dashed: boolean) => {
    out.push(`<path d="${d}" fill="none" stroke="${c.muted}"${dashed ? ' stroke-dasharray="4 3"' : ""}/>`);
    if (head) out.push(`<path d="${head}" fill="${c.muted}"/>`);
  };
  const text = (x: number, y: number, s: string) =>
    out.push(`<text x="${x}" y="${y}" text-anchor="middle" dominant-baseline="central" fill="${c.ink}" stroke="${c.paper}" stroke-width="3" paint-order="stroke">${escape(s)}</text>`);
  if (at.entry) line(at.entry.line, at.entry.head, false);
  p.edges.forEach((e, i) => line(at.edges[i]!.line, at.edges[i]!.head, e.kind !== "read"));
  p.edges.forEach((e, i) => {
    const l = at.edges[i]!.label;
    if (l) text(l.x, l.y, shorten(e.label));
  });
  p.nodes.forEach((node, i) => {
    const b = at.nodes[i]!;
    const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
    if (node.shape === "box") out.push(`<rect x="${b.x}" y="${b.y}" width="${b.width}" height="${b.height}" rx="6" fill="${c.paper}" stroke="${c.ink}"/>`);
    else out.push(`<circle cx="${x}" cy="${y}" r="${RADIUS}" fill="${c.paper}" stroke="${c.ink}"/>`);
    if (node.accepting) out.push(`<circle cx="${x}" cy="${y}" r="${RADIUS - 4}" fill="none" stroke="${c.ink}"/>`);
    text(x, y, node.label);
  });
  return `${out.join("\n")}\n</svg>\n`;
}
