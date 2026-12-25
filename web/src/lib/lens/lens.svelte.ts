// Asks the core for what the Lens shows. A newer request cancels the one before it.
import { Core, type CoreError, type Graph, type TreeNode } from "../core/api";
import { patternFor } from "../core/patterns";
import type { BenchState } from "../state/schema";
import type { View } from "./view";

const TYPING_DELAY_MS = 150;

export type Shown =
  | { status: "loading" }
  | { status: "failed"; view: View; error: CoreError }
  | { status: "tree"; view: View; nodes: TreeNode[] }
  | { status: "graph"; view: View; graph: Graph; witness: string | null };

export class Lens {
  shown = $state.raw<Shown>({ status: "loading" });

  #core = new Core();
  #timer: ReturnType<typeof setTimeout> | undefined;
  #regex: string | null = null;
  #run = 0;

  show(s: BenchState, view: View) {
    clearTimeout(this.#timer);
    this.#core.cancel();
    const typing = this.#regex !== null && this.#regex !== s.regex;
    this.#regex = s.regex;
    const run = ++this.#run;
    this.#timer = setTimeout(async () => {
      const shown = await this.#ask(s, view);
      if (run === this.#run) this.shown = shown;
    }, typing ? TYPING_DELAY_MS : 0);
  }

  dispose() {
    clearTimeout(this.#timer);
    this.#run++;
    this.#core.cancel();
  }

  async #ask(s: BenchState, view: View): Promise<Shown> {
    const p = patternFor(s, view.engine);
    try {
      if (view.mode === "tree") {
        const { value } = await this.#core.tree(p);
        return value.ok ? { status: "tree", view, nodes: value.nodes } : { status: "failed", view, error: value.error };
      }
      if (view.mode === "product") {
        const { value } = await this.#core.product(p, patternFor(s, view.against), s.operation, view.input);
        return value.ok ? { status: "graph", view, graph: value.graph, witness: value.witness } : { status: "failed", view, error: value.error };
      }
      const { value } = await this.#core.automaton(view.mode, p, s.operation, view.input ?? "");
      return value.ok ? { status: "graph", view, graph: value.graph, witness: null } : { status: "failed", view, error: value.error };
    } catch (e) {
      return { status: "failed", view, error: { kind: "internal", message: e instanceof Error ? e.message : String(e) } };
    }
  }
}
