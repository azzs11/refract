<!-- The Lens's four pictures as tabs (WAI-ARIA tabs: arrows move, Home and End jump). -->
<script lang="ts">
  import { MODES } from "$lib/lens/view";
  import type { LensMode } from "$lib/state/schema";

  let { mode, panel, onchange }: { mode: LensMode; panel: string; onchange: (m: LensMode) => void } = $props();
  let list: HTMLElement | undefined = $state();

  function onkey(e: KeyboardEvent) {
    const at = MODES.findIndex((m) => m.id === mode);
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: MODES.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const next = (to + MODES.length) % MODES.length;
    onchange(MODES[next]!.id);
    list?.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
  }
</script>

<div class="tabs" role="tablist" aria-label="Picture" tabindex="-1" bind:this={list} onkeydown={onkey}>
  {#each MODES as m (m.id)}
    <button type="button" role="tab" id={`tab-${m.id}`} aria-selected={mode === m.id} aria-controls={panel} tabindex={mode === m.id ? 0 : -1} onclick={() => onchange(m.id)}>{m.label}</button>
  {/each}
</div>

<style>
  .tabs { display: flex; gap: var(--s-1); border-bottom: var(--line) solid var(--hairline); overflow-x: auto; }
  button { min-height: var(--target); padding: 0 var(--s-4); border: 0; background: none; color: var(--ink-muted); cursor: pointer; white-space: nowrap; }
  button[aria-selected="true"] { color: var(--ink); font-weight: 600; box-shadow: inset 0 -2px 0 var(--ink); }
  button:focus-visible { outline-offset: -2px; }
</style>
