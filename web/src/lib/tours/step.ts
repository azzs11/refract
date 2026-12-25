// How the player tells the <Step>s of a tour which one to show.
import { getContext, setContext } from "svelte";

const KEY = Symbol("tour");

interface Steps {
  /** The index of the step to show, read anew each time. */
  shown: () => number;
  count: number;
}

/** For the component that renders a tour's text. */
export const provideSteps = (shown: () => number) => setContext<Steps>(KEY, { shown, count: 0 });

/** For a <Step>: they are created in the order of the file. Says whether this one is shown. */
export function joinSteps(): () => boolean {
  const steps = getContext<Steps>(KEY);
  const index = steps.count++;
  return () => steps.shown() === index;
}
