<!-- The Stress page (spec: Other screens → Stress): how the time of one match grows with the text,
     per engine. It opens with predictions and recorded curves; engines run here only when asked.
     It shares the Bench's state and link. -->
<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { base } from "$app/paths";
  import AttackStringCard from "$lib/components/AttackStringCard.svelte";
  import EngineShape from "$lib/components/EngineShape.svelte";
  import EvidenceChip from "$lib/components/EvidenceChip.svelte";
  import SealBadge from "$lib/components/SealBadge.svelte";
  import StressChart from "$lib/components/StressChart.svelte";
  import { LIVE_BUDGET_MS } from "$lib/core/live";
  import { patternFor } from "$lib/core/patterns";
  import { SHIPPED, engine, engineVars } from "$lib/engines";
  import { OPERATIONS } from "$lib/operations";
  import { offer } from "$lib/shell/commands.svelte";
  import { BenchStore } from "$lib/state/store.svelte";
  import { EXAMPLES, exampleOf, exampleState, type StressExample } from "$lib/stress/examples";
  import { LIVE, Stress, type Row } from "$lib/stress/stress.svelte";
  import { because, characters, command, growthName, headline, longest, names, repeats, seconds, shownAttack, verdict } from "$lib/stress/view";
  import type { Flavour, Operation } from "$lib/types";

  const store = new BenchStore();
  const stress = new Stress();
  let ready = $state(false);
  onMount(() => {
    const disconnect = store.connect(window);
    ready = true;
    return () => {
      disconnect();
      stress.dispose();
    };
  });

  const s = $derived(store.state);
  $effect(() => {
    if (!ready) return;
    const state = $state.snapshot(store.state);
    untrack(() => stress.show(state));
  });

  const open = (x: StressExample) => store.dispatch({ type: "example", value: exampleState(x) });
  const example = $derived(exampleOf(s));
  const attack = $derived(stress.settled ? shownAttack(stress.rows, s.flavour) : null);
  const canMeasure = $derived(stress.settled && stress.rows.some((r) => LIVE.includes(r.engine) && r.attack));
  offer(() => ({
    commands: [
      ...(stress.measuring ? [{ id: "stress:stop", group: "Stress" as const, label: "Stop measuring", run: () => stress.stop() }]
        : canMeasure ? [{ id: "stress:measure", group: "Stress" as const, label: "Measure in this browser", keywords: ["time", "run"], run: () => void stress.measure() }] : []),
      ...EXAMPLES.map((x, i) => ({ id: `stress:example:${i}`, group: "Examples" as const, label: x.title, keywords: ["slow", "redos"], run: () => open(x) })),
    ],
  }));

  const BUDGET = LIVE_BUDGET_MS / 1000;
  const pointsOf = (r: Row) => r.running?.points ?? r.curve?.points ?? [];
  const series = $derived(stress.rows.map((r) => ({ engine: r.engine, points: pointsOf(r) })));
  const timed = $derived(stress.rows.filter((r) => pointsOf(r).length > 0));
  const running = $derived(stress.rows.find((r) => r.running));
  const status = $derived(running ? `Timing ${engine(running.engine).name}${running.running!.length > 0 ? ` on ${characters(running.running!.length)}` : ""}` : "");
  const empty = $derived(
    !stress.settled ? "Looking for a text that slows it down"
    : attack === null ? "There is nothing to time: no text was found that slows this regex down."
    : "This regex has no recorded curves. Measure it to see them.");
  const label = $derived(timed.length === 0 ? empty : `Time against the length of the text for ${names(timed.map((r) => r.engine))}. The table below has every value.`);
  const cli = $derived(command(s, patternFor(s, s.flavour).text));
  const FLAVOURS = SHIPPED.map((e) => e.id as Flavour);
</script>

<svelte:head><title>Refract: Stress</title></svelte:head>

<main class="stress">
  <h1>Stress</h1>
  {#if store.linkError}<p class="link-error" role="alert">{store.linkError}</p>{/if}
  <section class="controls" aria-label="What to time">
    <label class="field regex">
      <span class="label">Regex</span>
      <textarea class="code" rows={s.regex.split("\n").length} value={s.regex} oninput={(e) => store.dispatch({ type: "regex", value: e.currentTarget.value })} spellcheck="false" autocomplete="off" autocapitalize="off"></textarea>
    </label>
    <label class="field">
      <span class="label">Written for</span>
      <span class="pick" style={engineVars(engine(s.flavour))}><EngineShape engine={engine(s.flavour)} />
        <select value={s.flavour} onchange={(e) => store.dispatch({ type: "flavour", value: e.currentTarget.value as Flavour })}>
          {#each FLAVOURS as f (f)}<option value={f}>{engine(f).name}</option>{/each}
        </select>
      </span>
    </label>
    <label class="field">
      <span class="label">Operation</span>
      <select value={s.operation} onchange={(e) => store.dispatch({ type: "operation", value: e.currentTarget.value as Operation })}>
        {#each OPERATIONS as o (o.id)}<option value={o.id}>{o.label}</option>{/each}
      </select>
    </label>
    <label class="field">
      <span class="label">Example</span>
      <select value={example ? String(EXAMPLES.indexOf(example)) : ""} onchange={(e) => { const x = EXAMPLES[Number(e.currentTarget.value)]; if (e.currentTarget.value !== "" && x) open(x); }}>
        <option value="">Your own</option>
        {#each EXAMPLES as x, i (x.regex)}<option value={String(i)}>{x.title}</option>{/each}
      </select>
    </label>
  </section>

  <div class="says">
    <p class="sentence" aria-live="polite">{stress.settled ? headline(stress.rows) : "Looking for a text that slows it down"}</p>
    {#if example}<p class="why">{example.why}</p>{/if}
  </div>

  <div class="bar">
    {#if stress.measuring}
      <button type="button" class="main" onclick={() => stress.stop()}>Stop</button>
    {:else}
      <button type="button" class="main" disabled={!canMeasure} onclick={() => void stress.measure()}>Measure in this browser</button>
    {/if}
    <label class="check"><input type="checkbox" checked={s.stress.logX} onchange={(e) => store.dispatch({ type: "stress", value: { logX: e.currentTarget.checked } })} /> Logarithmic length</label>
    <label class="check"><input type="checkbox" checked={s.stress.logY} onchange={(e) => store.dispatch({ type: "stress", value: { logY: e.currentTarget.checked } })} /> Logarithmic time</label>
    <span class="hint" role="status">{status}</span>
  </div>

  <div class="results">
    <StressChart {series} logX={s.stress.logX} logY={s.stress.logY} budgetSecs={BUDGET} {label} {empty} />
    <ul class="engines" aria-label="Engines">
      {#each stress.rows as r (r.engine)}
        {@const e = engine(r.engine)}
        <li style={engineVars(e)}>
          <p class="name">
            <svg width="34" height="14" viewBox="0 0 34 14" aria-hidden="true" focusable="false"><path d="M0 7 H34" stroke={e.ink} stroke-width="2" stroke-dasharray={e.dash || undefined} /></svg>
            <EngineShape engine={e} /> <strong>{e.name}</strong>
            {#if r.prediction}<span class="class">Predicted: {growthName(r.prediction.growth)}</span>{/if}
          </p>
          {#if r.prediction}
            <p class="hint">{because(r.prediction)}</p>
            {#if r.curve}
              <p>{verdict(r.curve)} <EvidenceChip evidence={r.curve.evidence} /></p>
              <p class="hint">{longest(r.curve)}</p>
            {/if}
          {:else if r.error}
            <p class="hint">{r.error.kind === "syntax" ? "Rejects the regex" : "No prediction"}: {r.error.message}</p>
          {:else}
            <p class="hint">Working it out</p>
          {/if}
          {#if r.problem}<p class="problem" role="alert">It could not be timed: {r.problem}</p>{/if}
        </li>
      {/each}
    </ul>
  </div>

  {#if stress.settled}
    <div class="cards">
      {#if attack}
        <AttackStringCard attack={attack.attack} repeats={repeats(stress.rows.find((r) => r.engine === attack.engine), attack.attack)} found={engine(attack.engine).engine} />
      {/if}
      <section class="card" aria-labelledby="rewrite-title">
        <h2 id="rewrite-title">Make it safe</h2>
        {#if stress.rewrite.status === "found"}
          {@const rewrite = stress.rewrite}
          <p class="code new">{rewrite.regex}</p>
          <p><SealBadge /></p>
          <p>It matches the same strings, and no loop in it can read a text in two ways.</p>
          <ul class="steps">{#each rewrite.steps as step, i (i)}<li>{step.charAt(0).toUpperCase()}{step.slice(1)}.</li>{/each}</ul>
          <p class="hint">What the groups capture, and where a match in a longer text ends, may differ.</p>
          <p><button type="button" onclick={() => store.dispatch({ type: "regex", value: rewrite.regex })}>Use this regex</button></p>
        {:else if stress.rewrite.status === "none"}
          <p>There is no rewrite to offer: {stress.rewrite.why}.</p>
        {:else}
          <p class="hint">Looking for one with a proof</p>
        {/if}
      </section>
    </div>

    {#if timed.length > 0}
      <details>
        <summary>The same as text</summary>
        <table>
          <thead><tr><th scope="col">Engine</th><th scope="col">Repeats</th><th scope="col">Characters</th><th scope="col">Time</th></tr></thead>
          <tbody>
            {#each timed as r (r.engine)}
              {#each pointsOf(r) as p (p.n)}
                <tr><td>{engine(r.engine).name}</td><td>{p.n.toLocaleString("en")}</td><td>{p.len.toLocaleString("en")}</td><td>{p.timedOut ? `stopped after ${seconds(p.secs)}` : seconds(p.secs, 3)}</td></tr>
              {/each}
            {/each}
          </tbody>
        </table>
      </details>
    {/if}
  {/if}

  <footer class="notes">
    <p class="hint">Each run is stopped after {seconds(BUDGET)}, and no text is longer than 50,000 characters. {names([...LIVE])} run in your browser; {names(FLAVOURS.filter((f) => !LIVE.includes(f)))} do not.{stress.computer ? ` Recorded curves were timed on another computer (${stress.computer}): compare their shapes, not their times.` : ""}</p>
    {#if cli}<p class="hint">To time them all on your computer: <code>{cli}</code></p>{/if}
    <p class="hint">What each engine matches is on the <a href={`${base}/`} onpointerdown={(e) => (e.currentTarget.href = `${base}/${location.hash}`)} onfocus={(e) => (e.currentTarget.href = `${base}/${location.hash}`)}>Bench</a>.</p>
  </footer>
</main>

<style>
  .stress { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--s-4); max-width: 1280px; margin: 0 auto; padding: var(--s-4) var(--s-6) var(--s-12); }
  h1 { font-size: var(--text-28); }
  h2 { font-size: var(--text-20); }
  p { margin: 0; overflow-wrap: anywhere; }
  .link-error { padding: var(--s-2) var(--s-4); border-left: 3px solid var(--witness); background: var(--surface); }
  .controls { display: flex; flex-wrap: wrap; gap: var(--s-3); align-items: end; }
  .field { display: grid; gap: var(--s-1); min-width: 0; }
  .regex { flex: 1 1 280px; }
  .label { font-size: var(--text-12); font-weight: 500; color: var(--ink-muted); }
  select, textarea { min-height: var(--target); width: 100%; max-width: 100%; border: var(--line) solid var(--hairline); border-radius: var(--radius); background: var(--surface); padding: 0 var(--s-2); }
  textarea { padding: var(--s-3); line-height: var(--leading-code); resize: vertical; }
  .pick { display: flex; align-items: center; gap: var(--s-2); color: var(--eng-ink); }
  .pick select { color: var(--ink); }
  .says { display: grid; gap: var(--s-1); align-content: start; min-height: 6em; }
  .sentence { font-family: var(--font-serif); font-size: var(--text-20); }
  .why { max-width: 70ch; }
  .hint { color: var(--ink-muted); font-size: var(--text-12); }
  .hint a { color: var(--focus); }
  .bar { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2) var(--s-4); }
  .check { display: inline-flex; align-items: center; gap: var(--s-2); min-height: var(--target); cursor: pointer; }
  button { min-height: var(--target); padding: 0 var(--s-3); border: var(--line) solid var(--hairline); border-radius: var(--radius); background: var(--surface); cursor: pointer; }
  button:hover:not(:disabled) { border-color: var(--ink-muted); }
  button:disabled { color: var(--ink-muted); cursor: default; }
  .main { min-width: 200px; font-weight: 600; }
  .results { display: grid; grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); gap: var(--s-4); align-items: start; }
  .engines { display: grid; margin: 0; padding: 0; list-style: none; }
  .engines li { display: grid; gap: var(--s-1); align-content: start; min-height: 88px; padding: var(--s-2) 0; border-bottom: var(--line) solid var(--hairline); }
  .name { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); }
  .class { margin-left: auto; }
  .problem { padding-left: var(--s-2); border-left: 3px solid var(--witness); }
  .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 320px), 1fr)); gap: var(--s-4); }
  .card { display: grid; gap: var(--s-2); align-content: start; min-width: 0; padding: var(--s-4); border: var(--line) solid var(--hairline); border-radius: var(--radius); background: var(--surface); }
  .new { font-family: var(--font-mono); font-size: var(--text-16); font-variant-ligatures: none; white-space: pre-wrap; }
  .steps { margin: 0; padding-left: var(--s-4); }
  details { min-width: 0; overflow-x: auto; }
  summary { min-height: var(--target); display: flex; align-items: center; cursor: pointer; color: var(--ink-muted); }
  table { border-collapse: collapse; font-size: var(--text-12); font-variant-numeric: tabular-nums; }
  th, td { padding: var(--s-1) var(--s-3); text-align: left; border-bottom: var(--line) solid var(--hairline); }
  .notes { display: grid; gap: var(--s-1); }
  @media (max-width: 899px) {
    .results { grid-template-columns: minmax(0, 1fr); }
  }
  @media (max-width: 639px) {
    .stress { padding: var(--s-4) var(--s-4) var(--s-8); }
  }
</style>
