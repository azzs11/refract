<!-- Walks the followed string one character at a time (spec: Lens): previous, next, and play at
     one step a second. Playing stops at the end. -->
<script lang="ts">
  import InvisibleText from "./InvisibleText.svelte";

  let { chars, step = $bindable() }: { chars: string[]; step: number } = $props();
  const STEP_MS = 1000;
  let playing = $state(false);

  $effect(() => {
    if (!playing) return;
    const timer = setInterval(() => {
      if (step < chars.length) step++;
      if (step >= chars.length) playing = false;
    }, STEP_MS);
    return () => clearInterval(timer);
  });

  function play() {
    if (!playing && step >= chars.length) step = 0;
    playing = !playing;
  }
  function go(to: number) {
    playing = false;
    step = to;
  }
</script>

<div class="stepper" role="group" aria-label="Steps">
  <button type="button" disabled={step === 0} onclick={() => go(step - 1)}>Previous</button>
  <button type="button" disabled={step >= chars.length} onclick={() => go(step + 1)}>Next</button>
  <button type="button" disabled={chars.length === 0} onclick={play}>{playing ? "Pause" : "Play"}</button>
  <span class="count">Step {step} of {chars.length}</span>
  <ol class="text" aria-label="Characters">
    {#each chars as c, i (i)}
      <li><button type="button" class="char" class:read={i < step} aria-current={i === step - 1 ? "step" : undefined} onclick={() => go(i + 1)}><InvisibleText text={c} /></button></li>
    {/each}
  </ol>
</div>

<style>
  .stepper { display: flex; align-items: center; gap: var(--s-2); flex-wrap: wrap; }
  button { min-height: var(--target); min-width: var(--target); padding: 0 var(--s-3); border: var(--line) solid var(--hairline); border-radius: var(--radius); background: var(--surface); cursor: pointer; }
  button:disabled { color: var(--ink-muted); cursor: default; }
  .count { min-width: 9em; color: var(--ink-muted); font-size: var(--text-12); font-variant-numeric: tabular-nums; }
  .text { display: flex; gap: 2px; margin: 0; padding: var(--s-1); list-style: none; overflow-x: auto; max-width: 100%; }
  .char { min-width: 28px; padding: 0 var(--s-1); color: var(--ink-muted); }
  .char.read { color: var(--ink); }
  .char[aria-current] { color: var(--witness); border-color: var(--witness); font-weight: 600; }
</style>
