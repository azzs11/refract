<!-- The Bench without its page: input column, prism, lanes, spectrum and witness drawer. The
     session runs the analysis of the store's state, and what is shown comes from selectors over
     both. The Bench page and the tours use it. -->
<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { goto } from "$app/navigation";
  import { base as root } from "$app/paths";
  import { SHIPPED, engine, type EngineId } from "$lib/engines";
  import { Session } from "$lib/core/session.svelte";
  import { disagreeCount, joinNames, lanes as laneSelector, predictedEngines, spectrum, summary as summarySelector, witness as witnessSelector } from "$lib/selectors";
  import { isFlavour } from "$lib/core/patterns";
  import { OPERATIONS } from "$lib/operations";
  import { offer, type Command } from "$lib/shell/commands.svelte";
  import { earlyChanges } from "$lib/shell/early";
  import { baselineOf } from "$lib/state/actions";
  import { LIMITS } from "$lib/state/schema";
  import type { BenchStore } from "$lib/state/store.svelte";
  import BeamLane from "./BeamLane.svelte";
  import InputColumn from "./InputColumn.svelte";
  import Prism from "./Prism.svelte";
  import SpectrumStrip from "./SpectrumStrip.svelte";
  import WitnessCard from "./WitnessCard.svelte";
  import WitnessDrawer from "./WitnessDrawer.svelte";

  let { store }: { store: BenchStore } = $props();
  const session = new Session();
  onMount(() => () => session.dispose());

  const s = $derived(store.state);
  let early = earlyChanges();
  $effect(() => {
    if (!store.connected) return;
    untrack(() => early.forEach((a) => store.dispatch(a)));
    early = [];
  });
  $effect(() => {
    if (!store.connected) return;
    const now = $state.snapshot(store.state);
    untrack(() => session.update(now));
  });
  const analysis = $derived(session.analysis);
  const predicted = $derived(predictedEngines(s, analysis));
  const lanes = $derived(laneSelector(s, analysis));
  const sentence = $derived(summarySelector(s, analysis));
  const count = $derived(disagreeCount(s, analysis));
  const base = $derived(baselineOf(s));
  const shown = $derived(SHIPPED.filter((e) => s.engines.includes(e.id)));

  let hovered = $state<EngineId | null>(null);
  let drawer = $state(false);
  let focusEngine = $state<EngineId | undefined>();
  const witness = $derived(witnessSelector(s, analysis, focusEngine) ?? witnessSelector(s, analysis));
  let regexInput: HTMLTextAreaElement | undefined = $state();

  function openWitness(id?: EngineId) {
    focusEngine = id;
    if (witnessSelector(s, analysis, id) ?? witnessSelector(s, analysis)) drawer = true;
  }

  const openLens = () => goto(`${root}/lens${location.hash}`);
  /** The product of the two engines on the witness card, following the witness. */
  function witnessInLens() {
    const [a, b] = witness?.panes.map((p) => p.engine).filter(isFlavour) ?? [];
    if (!witness || !a || !b) return;
    store.dispatch({ type: "lens", value: { mode: "product", engine: a, against: b, input: witness.text } });
    void openLens();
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

  const benchCommands = $derived<Command[]>([
    { id: "regex", group: "Bench", label: "Edit the regex", key: "/", run: () => regexInput?.focus() },
    ...SHIPPED.map((e): Command => ({ id: `engine:${e.id}`, group: "Bench", label: `Show or hide ${e.name}`, key: String(e.key), run: () => store.dispatch({ type: "toggleEngine", engine: e.id }) })),
    { id: "witness", group: "Bench", label: "Show the witness", key: "w", run: () => openWitness() },
    { id: "lens", group: "Bench", label: "Open in the Lens", key: "l", run: () => void openLens() },
    ...OPERATIONS.filter((o) => o.id !== s.operation).map((o): Command => ({ id: `operation:${o.id}`, group: "Bench", label: `Operation: ${o.label}`, run: () => store.dispatch({ type: "operation", value: o.id }) })),
    ...shown.filter((e) => e.id !== base).map((e): Command => ({ id: `baseline:${e.id}`, group: "Bench", label: `Make ${e.name} the baseline`, run: () => store.dispatch({ type: "baseline", engine: e.id }) })),
  ]);
  offer(() => ({ commands: benchCommands }));

  function onkey(e: KeyboardEvent) {
    if (e.key === "Escape" && !e.defaultPrevented) drawer = false;
  }
</script>

<svelte:window onkeydown={onkey} />

<div class="canvas">
  <div class="col-input">
    <InputColumn bench={s} dispatch={(a) => store.dispatch(a)} diagnostic={session.diagnostic} onrun={() => session.flush()} bind:regexInput />
  </div>
  <div class="col-prism">
    <Prism engines={shown} {centres} height={beamsH} />
  </div>
  <section class="col-beams" aria-label="Verdict per engine" bind:this={beamsEl}>
    <p class="summary" aria-live="polite">
      <svg class="glyph" width="18" height="18" viewBox="0 0 22 22" aria-hidden="true" focusable="false"><path d="M4 19 L11 4 L18 19 Z" /></svg>
      {sentence}
      {#if count.of > 0 && base}<span class="count">{count.disagree} of {count.of} engines disagree with {engine(base).name}{predicted.length > 0 ? ` (${joinNames(predicted)} predicted)` : ""}</span>{/if}
    </p>
    <ol class="lanes" data-part="lanes">
      {#each lanes as l (l.engine)}
        <BeamLane highlighted={hovered === l.engine} onhover={(on) => (hovered = on ? l.engine : null)} engine={engine(l.engine)} lane={l} baseline={base === l.engine} onwitness={() => openWitness(l.engine)} onsplit={s.tests.length < LIMITS.tests ? (value) => store.dispatch({ type: "addTest", value }) : undefined} />
      {/each}
    </ol>
    {#if analysis.ms !== undefined}<p class="hint timing">Analysed in {analysis.ms} ms in WebAssembly.</p>{/if}
    <p class="hint">Select a bent beam or a badge that reports a difference to see the witness. Keys: <kbd>/</kbd> regex, {#each SHIPPED as e (e.id)}<kbd>{e.key}</kbd>{" "}{/each}engines, <kbd>w</kbd> witness, <kbd>l</kbd> Lens, <kbd>Esc</kbd> close, <kbd>?</kbd> all.</p>
    {#if s.regex !== ""}<SpectrumStrip strips={spectrum(s, analysis)} bind:hovered />{/if}
  </section>
</div>

{#if witness}
  <WitnessDrawer bind:open={drawer}>
    <WitnessCard {witness} bench={s} onlens={witnessInLens} />
  </WitnessDrawer>
{/if}

<style>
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
