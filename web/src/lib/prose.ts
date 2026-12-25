// Text with `code`, **strong** and *emphasis*, as the spec files and the tours are written.
// Strong text may hold code; the other two hold nothing else.
export interface Run {
  kind: "text" | "code" | "strong" | "em";
  text: string;
}

export function runs(source: string): Run[] {
  const out: Run[] = [];
  let at = 0;
  const push = (kind: Run["kind"], text: string) => text !== "" && out.push({ kind, text });
  for (const m of source.matchAll(/`([^`]+)`|\*\*(.+?)\*\*|\*([^*`]+)\*/g)) {
    push("text", source.slice(at, m.index));
    if (m[1] !== undefined) push("code", m[1]);
    else if (m[2] !== undefined) push("strong", m[2]);
    else push("em", m[3]!);
    at = m.index + m[0].length;
  }
  push("text", source.slice(at));
  return out;
}
