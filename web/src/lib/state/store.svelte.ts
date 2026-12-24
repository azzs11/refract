// The one store (spec: L3). State lives in the URL hash: the store reads it on load and on
// `hashchange`, and writes it back (replaceState, no history spam) after every action.
import { reduce, type Action } from "./actions";
import { decodeHash, encodeHash } from "./hash";
import { DEFAULT_STATE, normalize, type BenchState } from "./schema";

export class BenchStore {
  state = $state<BenchState>(normalize(DEFAULT_STATE));
  /** Why the current link could not be used as given; null when it was fine. */
  linkError = $state<string | null>(null);

  /** Starts syncing with `window.location`. Returns the function that stops it. */
  connect(win: Window): () => void {
    const load = () => {
      const d = decodeHash(win.location.hash);
      this.state = d.state;
      this.linkError = d.error;
    };
    load();
    win.addEventListener("hashchange", load);
    return () => win.removeEventListener("hashchange", load);
  }

  dispatch(action: Action, win: Window | undefined = typeof window === "undefined" ? undefined : window) {
    this.state = reduce(this.state, action);
    this.linkError = null;
    if (win) {
      const hash = encodeHash(this.state);
      const url = `${win.location.pathname}${win.location.search}${hash ? `#${hash}` : ""}`;
      win.history.replaceState(win.history.state, "", url);
    }
  }
}
