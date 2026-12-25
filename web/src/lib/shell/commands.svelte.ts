// What can be done from the keyboard. The shell and the page on show each offer their commands
// here; the key handler, the command palette and the shortcut sheet all read this one list, so a
// key does what the sheet says.
import { onMount } from "svelte";

export type Group = "Go to" | "Bench" | "Lens" | "Stress" | "Examples" | "Help";

export interface Command {
  id: string;
  group: Group;
  label: string;
  /** Runs it when no text is being typed. Compared with `KeyboardEvent.key`. */
  key?: string;
  /** Other words to find it by in the palette. */
  keywords?: string[];
  run: () => void;
}

/** Keys that a component handles itself, for the shortcut sheet. */
export interface Hint {
  keys: string[];
  label: string;
}

export interface Offer {
  commands: Command[];
  hints?: Hint[];
}

export class Registry {
  #offers = $state.raw<(() => Offer)[]>([]);

  get commands(): Command[] {
    return this.#offers.flatMap((offer) => offer().commands);
  }
  get hints(): Hint[] {
    return this.#offers.flatMap((offer) => offer().hints ?? []);
  }
  /** Returns the function that withdraws the offer. */
  add(offer: () => Offer): () => void {
    this.#offers = [...this.#offers, offer];
    return () => (this.#offers = this.#offers.filter((o) => o !== offer));
  }
  clear() {
    this.#offers = [];
  }
  forKey(key: string): Command | undefined {
    return this.commands.find((c) => c.key === key);
  }
}

export const registry = new Registry();

/** For a page's component: offers commands for as long as it is on show. */
export const offer = (o: () => Offer) => onMount(() => registry.add(o));

/** The commands that have every one of these words, in any order. */
export function matching(commands: Command[], text: string): Command[] {
  const words = text.toLowerCase().split(/\s+/).filter((w) => w !== "");
  return commands.filter((c) => {
    const own = [c.group, c.label, ...(c.keywords ?? [])].join(" ").toLowerCase();
    return words.every((w) => own.includes(w));
  });
}

/** Is the key press text for a field? */
export const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLInputElement ? !["radio", "checkbox", "button"].includes(t.type)
  : t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement;
