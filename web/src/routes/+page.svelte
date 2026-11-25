<!-- The Bench (spec: Bench screen). UI1: state lives in the URL hash (the store), and what the
     page shows comes from selectors over the analysis. The analysis is still fake: only the
     curated example's answers, checked on the real engines; UI2 runs the core. -->
<script lang="ts">
  import { onMount } from "svelte";
  import { SHIPPED, engine, type EngineId } from "$lib/engines";
  import { fakeAnalysis } from "$lib/fake/results";
  import { disagreeCount, lanes as laneSelector, summary as summarySelector, witness as witnessSelector } from "$lib/selectors";
  import { baselineOf } from "$lib/state/actions";
  import { BenchStore } from "$lib/state/store.svelte";
  import BeamLane from "$lib/components/BeamLane.svelte";
  import InputColumn from "$lib/components/InputColumn.svelte";
  import Prism from "$lib/components/Prism.svelte";
  import WitnessCard from "$lib/components/WitnessCard.svelte";
  import WitnessDrawer from "$lib/components/WitnessDrawer.svelte";

  const store = new BenchStore();
  onMount(() => store.connect(window));

  const s = $derived(store.state);
  const analysis = $derived(fakeAnalysis(s));
  const lanes = $derived(laneSelector(s, analysis));
  const sentence = $derived(summarySelector(s, analysis));
  const count = $derived(disagreeCount(s, analysis));
  const base = $derived(baselineOf(s));
  const shown = $derived(SHIPPED.filter((e) => s.engines.includes(e.id)));

  let drawer = $state(false);
  let focusEngine = $state<EngineId | undefined>();
  const witness = $derived(witnessSelector(s, analysis, focusEngine) ?? witnessSelector(s, analysis));
  let regexInput: HTMLTextAreaElement | undefined = $state();

  function openWitness(id?: EngineId) {
    focusEngine = id;
    if (witnessSelector(s, analysis, id) ?? witnessSelector(s, analysis)) drawer = true;
  }

  let beamsEl: HTMLElement | undefined = $state();
  let centres = $state<number[]>([]);
  let beamsH = $state(0);

  // Measure where each lane is, so the prism's rays land on them at every width and height.
  $effect(() => {
    const el = beamsEl;
    void lanes.length; // re-measure when lanes change
    if (!el) return;
    const measure = () => {
      const top = el.getBoundingClientRect().top;
      centres = [...el.querySelectorAll("li.lane")].map((li) => {
        const r = li.getBoundingClientRect();
        return r.top - top + r.height / 2;
      });
      beamsH = el.getBoundingClientRect().height;
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    el.querySelectorAll("li.lane").forEach((li) => ro.observe(li));
    measure();
    return () => ro.disconnect();
  });

  function onkey(e: KeyboardEvent) {
    const t = e.target as HTMLElement;
    const typing = t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement;
    if (e.key === "Escape" && drawer) {
      drawer = false;
      return;
    }
    if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "/") {
      e.preventDefault();
      regexInput?.focus();
    } else if (/^[1-4]$/.test(e.key)) {
      const id = SHIPPED.find((x) => x.key === Number(e.key))?.id;
      if (id) store.dispatch({ type: "toggleEngine", engine: id });
    } else if (e.key === "w") {
      openWitness();
    }
  }
</script>

<svelte:window onkeydown={onkey} />

<main class="bench">
  <h1 class="visually-hidden">Bench</h1>
  <p class="preview" role="note">
    Preview (UI1): state lives in the URL, so every view is a link. Results are known only for the
    example <code>^\d+$</code> on its test strings (checked on the real engines); live analysis
    arrives in UI2.
  </p>
  {#if store.linkError}<p class="link-error" role="alert">{store.linkError}</p>{/if}
  <div class="canvas">
    <div class="col-input">
      <InputColumn bench={s} dispatch={(a) => store.dispatch(a)} bind:regexInput />
    </div>
    <div class="col-prism">
      <Prism engines={shown} {centres} height={beamsH} />
    </div>
    <section class="col-beams" aria-label="Verdict per engine" bind:this={beamsEl}>
      <p class="summary" aria-live="polite">
        <svg class="glyph" width="18" height="18" viewBox="0 0 22 22" aria-hidden="true" focusable="false"><path d="M4 19 L11 4 L18 19 Z" /></svg>
        {sentence}
        {#if count.of > 0 && base}<span class="count">{count.disagree} of {count.of} engines disagree with {engine(base).name}</span>{/if}
      </p>
      <ol class="lanes">
        {#each lanes as l (l.engine)}
          <BeamLane engine={engine(l.engine)} lane={l} baseline={base === l.engine} onwitness={() => openWitness(l.engine)} />
        {/each}
      </ol>
      <p class="hint">Select a bent beam or a <em>Differs</em> badge to see the witness. Keys: <kbd>/</kbd> regex, <kbd>1</kbd>–<kbd>4</kbd> engines, <kbd>w</kbd> witness, <kbd>Esc</kbd> close.</p>
    </section>
  </div>
</main>

{#if witness}
  <WitnessDrawer bind:open={drawer}>
    <WitnessCard {witness} {lanes} />
  </WitnessDrawer>
{/if}

<style>
  .bench { min-height: calc(100vh - var(--topbar-h)); }
  .preview, .link-error { margin: 0; padding: var(--s-2) var(--s-4); font-size: var(--text-12); color: var(--ink-muted); border-bottom: var(--line) solid var(--hairline); background: var(--surface); }
  .link-error { color: var(--ink); border-left: 3px solid var(--witness); }
  .canvas {
    display: grid;
    grid-template-columns: var(--input-col) var(--prism-col) minmax(0, 1fr);
    align-items: start;
    padding: var(--s-6) var(--s-6) var(--s-12);
    min-height: calc(100vh - var(--topbar-h) - 40px);
    background-color: var(--paper);
    background-image: radial-gradient(circle, var(--grid-dot) 1px, transparent 1.5px);
    background-size: var(--grid-step) var(--grid-step);
  }
  .col-input { min-width: 0; }
  .summary { display: flex; align-items: center; gap: var(--s-2); flex-wrap: wrap; min-height: var(--s-12); margin: 0 0 var(--s-1); font-family: var(--font-serif); font-size: var(--text-20); }
  .summary .count { font-family: var(--font-ui); font-size: var(--text-12); color: var(--ink-muted); }
  .summary .glyph { display: none; fill: var(--surface); stroke: var(--ink); stroke-width: 1.3; }
  .lanes { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
  .hint { color: var(--ink-muted); font-size: var(--text-12); }
  kbd { font-size: 11px; border: var(--line) solid var(--hairline); border-radius: 3px; padding: 0 3px; background: var(--surface); }
  @media (max-width: 1279px) {
    .canvas { padding-left: var(--s-4); padding-right: var(--s-4); }
  }
  @media (max-width: 1023px) {
    .canvas { grid-template-columns: minmax(0, 1fr); padding: var(--s-4); gap: var(--s-6); }
    .col-prism { display: none; }
    .summary .glyph { display: inline; }
  }
</style>
