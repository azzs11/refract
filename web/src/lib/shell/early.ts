// What the reader did before the script arrived. The page is prerendered, so its fields can be used
// at once, but hydration puts them back to the prerendered state. This reads them just before.
import type { Action } from "$lib/state/actions";
import { OPERATIONS } from "$lib/operations";

let hydrating = true;
/** The page has its script: from now on every change is an event. */
export const hydrated = () => void (hydrating = false);

/** The changes made to the Bench so far, as actions. */
export function earlyChanges(): Action[] {
  if (!hydrating || typeof document === "undefined") return [];
  const actions: Action[] = [];
  const regex = document.querySelector<HTMLTextAreaElement>("textarea#regex");
  if (regex && regex.value !== regex.defaultValue) actions.push({ type: "regex", value: regex.value });
  const chosen = document.querySelector<HTMLInputElement>('input[name="operation"]:checked');
  const operation = OPERATIONS.find((o) => o.id === chosen?.value);
  if (operation && !chosen?.defaultChecked) actions.push({ type: "operation", value: operation.id });
  return actions;
}
