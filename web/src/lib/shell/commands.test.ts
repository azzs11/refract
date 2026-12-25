import { describe, expect, it } from "vitest";
import { Registry, matching, type Command } from "./commands.svelte";

const command = (id: string, key?: string): Command => ({ id, group: "Bench", label: id, key, run: () => {} });

describe("finding a command", () => {
  const all: Command[] = [{ ...command("a"), label: "Operation: Full match" }, { ...command("b"), label: "Show the witness", keywords: ["difference"] }];
  const found = (text: string) => matching(all, text).map((c) => c.id);

  it("needs every word, in any order and case", () => {
    expect(found("full oper")).toEqual(["a"]);
    expect(found("DIFF")).toEqual(["b"]);
    expect(found("full witness")).toEqual([]);
  });
  it("has all of them when nothing is typed", () => expect(found("  ")).toEqual(["a", "b"]));
});

describe("the command registry", () => {
  it("has the commands of what is on show, and no others", () => {
    const r = new Registry();
    const leave = r.add(() => ({ commands: [command("w", "w")], hints: [{ keys: ["Esc"], label: "Close" }] }));
    r.add(() => ({ commands: [command("help", "?")] }));
    expect(r.commands.map((c) => c.id)).toEqual(["w", "help"]);
    expect(r.hints.map((h) => h.label)).toEqual(["Close"]);
    expect(r.forKey("w")?.id).toBe("w");
    leave();
    expect(r.commands.map((c) => c.id)).toEqual(["help"]);
    expect(r.forKey("w")).toBeUndefined();
  });

  it("reads an offer anew each time", () => {
    const r = new Registry();
    let label = "Show Go";
    r.add(() => ({ commands: [{ ...command("go"), label }] }));
    label = "Hide Go";
    expect(r.commands[0]!.label).toBe("Hide Go");
  });
});
