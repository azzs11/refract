<!-- Walks a tour (spec: Other screens → Learn): the text of a step, a change to try, Back and
     Next. It sets the store and outlines the part of the Bench the step is about; the Bench
     itself does the rest. -->
<script lang="ts">
  import { base } from "$app/paths";
  import { sameState, type BenchState } from "$lib/state/schema";
  import type { BenchStore } from "$lib/state/store.svelte";
  import type { Tour } from "$lib/tours";
  import TourText from "./TourText.svelte";

  let { tour, store, at = $bindable() }: { tour: Tour; store: BenchStore; at: number } = $props();
  const step = $derived(tour.steps[at]!);
  const last = $derived(at === tour.steps.length - 1);
  const tried = $derived(sameState(store.state, step.tryIt.state));
  let player: HTMLElement;

  const show = (state: BenchState) => store.dispatch({ type: "replace", state });

  let moved = false;
  function go(to: number) {
    moved = true;
    at = to;
    history.replaceState(history.state, "", `?step=${to + 1}`);
    show(step.state);
  }

  // Outline the part, and bring it into view below the player, which covers the top of the page.
  $effect(() => {
    const el = document.querySelector<HTMLElement>(`[data-part="${step.part}"]`);
    if (!el) return;
    el.setAttribute("data-lit", "");
    if (moved) {
      el.style.scrollMarginTop = `${player.getBoundingClientRect().bottom + 16}px`;
      el.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    }
    return () => {
      el.removeAttribute("data-lit");
      el.style.scrollMarginTop = "";
    };
  });
</script>

<section class="player" aria-label="Tour" bind:this={player}>
  <p class="count">Step {at + 1} of {tour.steps.length}</p>
  <div class="text" aria-live="polite"><TourText {tour} {at} /></div>
  <div class="buttons">
    <button type="button" class="try" onclick={() => show(tried ? step.state : step.tryIt.state)}>{tried ? "Put it back" : `Try it: ${step.tryIt.label}`}</button>
    <span class="move">
      <button type="button" disabled={at === 0} onclick={() => go(at - 1)}>Back</button>
      {#if last}
        <a href={`${base}/learn`}>Finish</a>
      {:else}
        <button type="button" class="next" onclick={() => go(at + 1)}>Next</button>
      {/if}
    </span>
  </div>
</section>

<style>
  .player { position: sticky; top: var(--topbar-h); z-index: 4; display: grid; gap: var(--s-2); padding: var(--s-3) var(--s-6); background: var(--surface); border-bottom: var(--line) solid var(--hairline); }
  .player :global(p) { margin: 0; }
  .count { color: var(--ink-muted); font-size: var(--text-12); }
  .text { max-width: var(--text-max); min-height: calc(3 * 1.5 * var(--text-16)); font-family: var(--font-serif); font-size: var(--text-16); line-height: 1.5; }
  .text :global(code) { font-size: var(--text-14); }
  .buttons { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); max-width: var(--text-max); }
  .move { display: flex; gap: var(--s-2); margin-left: auto; }
  button, a { display: inline-flex; align-items: center; min-height: var(--target); padding: 0 var(--s-4); border: var(--line) solid var(--hairline); border-radius: var(--radius); background: var(--surface); color: var(--ink); text-decoration: none; cursor: pointer; }
  button:hover:not(:disabled), a:hover { border-color: var(--ink-muted); }
  button:disabled { color: var(--ink-muted); cursor: default; }
  .try { border-radius: var(--radius-pill); border-style: dashed; border-color: var(--ink-muted); }
  .next, .move a { background: var(--ink); border-color: var(--ink); color: var(--surface); }
  :global([data-lit]) { outline: 2px solid var(--focus); outline-offset: 4px; border-radius: var(--radius); }
  @media (max-width: 639px) { .player { padding: var(--s-2) var(--s-4) var(--s-3); } }
</style>
