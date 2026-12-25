<!-- The Lens (spec: Other screens → Lens): the regex as a parse tree, an NFA, a DFA or the product
     of two engines, with the path one string takes. It shares the Bench's state and link. -->
<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { base } from "$app/paths";
  import AutomatonCanvas from "$lib/components/AutomatonCanvas.svelte";
  import EngineShape from "$lib/components/EngineShape.svelte";
  import ModeTabs from "$lib/components/ModeTabs.svelte";
  import StepperBar from "$lib/components/StepperBar.svelte";
  import { patternFor, regexRange } from "$lib/core/patterns";
  import { SHIPPED, engine, engineVars } from "$lib/engines";
  import { Layouter, type Placed } from "$lib/lens/layout";
  import { Lens } from "$lib/lens/lens.svelte";
  import { DRAWN_LIMIT, ofGraph, ofTree, toDot, type Picture } from "$lib/lens/picture";
  import { toSvg } from "$lib/lens/svg";
  import { MODES, caption, inputs, legend, omission, problem, summary, viewOf } from "$lib/lens/view";
  import { OPERATIONS } from "$lib/operations";
  import { offer } from "$lib/shell/commands.svelte";
  import { encodeEscapes } from "$lib/state/actions";
  import type { LensMode, LensState } from "$lib/state/schema";
  import { BenchStore } from "$lib/state/store.svelte";
  import type { Flavour, Operation } from "$lib/types";

  const store = new BenchStore();
  const lens = new Lens();
  const layouter = new Layouter();
  let ready = $state(false);
  onMount(() => {
    const disconnect = store.connect(window);
    ready = true;
    return () => {
      disconnect();
      lens.dispose();
      layouter.dispose();
    };
  });

  const s = $derived(store.state);
  const view = $derived(viewOf(s));
  const choose = (value: Partial<LensState>) => store.dispatch({ type: "lens", value });
  offer(() => ({
    commands: MODES.filter((m) => m.id !== view.mode).map((m) => ({ id: `mode:${m.id}`, group: "Lens", label: `Picture: ${m.label}`, run: () => choose({ mode: m.id }) })),
    hints: [
      { keys: ["←", "↑", "→", "↓"], label: "Move the picture, when it has the focus" },
      { keys: ["+", "-", "0"], label: "Zoom in, zoom out, and fit the picture" },
    ],
  }));
  $effect(() => {
    if (!ready) return;
    const [state, now] = [$state.snapshot(store.state), view];
    untrack(() => lens.show(state, now));
  });

  const shown = $derived(lens.shown);
  const graph = $derived(shown.status === "graph" ? shown.graph : null);
  const picture = $derived<Picture | null>(shown.status === "graph" ? ofGraph(shown.graph) : shown.status === "tree" ? ofTree(shown.nodes) : null);
  const tooLarge = $derived(picture !== null && picture.nodes.length > DRAWN_LIMIT);

  // The picture and its places change together, so an old layout is never drawn with a new graph.
  let drawn = $state.raw<{ picture: Picture; placed: Placed } | null>(null);
  let layoutProblem = $state("");
  $effect(() => {
    const p = picture;
    if (!p || tooLarge) return;
    let current = true;
    layoutProblem = "";
    layouter.place(p).then(
      (placed) => { if (current) drawn = { picture: p, placed }; },
      (e: unknown) => { if (current) layoutProblem = e instanceof Error ? e.message : String(e); },
    );
    return () => (current = false);
  });

  /** Until then only a placeholder stands here, so that nothing below it moves. */
  const settled = $derived(tooLarge || layoutProblem !== "" || drawn !== null);

  const steps = $derived(graph?.steps ?? []);
  const chars = $derived(steps.slice(1).map((x) => x.read ?? ""));
  let step = $state(0);
  // A new string is shown where it ends: that is the answer. Play starts it over.
  $effect.pre(() => {
    step = Math.max(0, steps.length - 1);
  });
  const followedText = $derived(shown.status === "graph" ? (shown.view.input ?? shown.witness ?? "") : "");
  const whole = $derived([...followedText].length === chars.length);
  const words = $derived(shown.status === "graph" && step < steps.length ? caption(shown.view, shown.graph, step, whole) : "");
  const sentence = $derived(
    shown.status === "graph" ? summary(shown.view, shown.graph, shown.witness)
    : shown.status === "tree" ? `Parse tree of ${engine(shown.view.engine).name}: ${shown.nodes.length} nodes.` : "");

  // Parse tree: the part of the regex the node under the pointer came from.
  let node = $state<number | null>(null);
  const spanOf = (i: number) => (shown.status === "tree" ? regexRange(patternFor(s, shown.view.engine), s.regex, shown.nodes[i]!.span) : [0, 0]);
  const span = $derived(shown.status === "tree" && node !== null && node < shown.nodes.length ? spanOf(node) : null);

  const strings = $derived(inputs(s));
  const FLAVOURS = SHIPPED.map((e) => e.id as Flavour);
  /** SVG files are drawn for pictures up to this size; laying out more takes minutes. */
  const SVG_LIMIT = 400;
  let saving = $state("");

  function save(name: string, type: string, text: string) {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function saveSvg(p: Picture) {
    saving = "Drawing the file";
    try {
      const placed = drawn?.picture === p ? drawn.placed : await layouter.place(p);
      const css = getComputedStyle(document.documentElement);
      const colour = (token: string) => css.getPropertyValue(token).trim();
      save(`refract-${view.mode}.svg`, "image/svg+xml", toSvg(p, placed, { paper: colour("--surface"), ink: colour("--ink"), muted: colour("--ink-muted") }));
      saving = "";
    } catch (e) {
      saving = `The file could not be drawn: ${e instanceof Error ? e.message : String(e)}`;
    }
  }
</script>

<svelte:head><title>Refract: the Lens</title></svelte:head>

{#snippet enginePicker(label: string, value: Flavour, options: Flavour[], onchange: (f: Flavour) => void)}
  <label class="field engine" style={engineVars(engine(value))}>
    <span class="label">{label}</span>
    <span class="pick"><EngineShape engine={engine(value)} />
      <select {value} onchange={(e) => onchange(e.currentTarget.value as Flavour)}>
        {#each options as f (f)}<option value={f}>{engine(f).name}</option>{/each}
      </select>
    </span>
  </label>
{/snippet}

<main class="lens">
  <h1>Lens</h1>
  {#if store.linkError}<p class="link-error" role="alert">{store.linkError}</p>{/if}
  <section class="controls" aria-label="What to look at">
    <label class="field regex">
      <span class="label">Regex</span>
      <textarea class="code" rows={s.regex.split("\n").length} value={s.regex} oninput={(e) => store.dispatch({ type: "regex", value: e.currentTarget.value })} spellcheck="false" autocomplete="off" autocapitalize="off"></textarea>
    </label>
    {@render enginePicker("Engine", view.engine, FLAVOURS, (f) => choose({ engine: f, against: view.against === f ? view.engine : s.lens.against }))}
    {#if view.mode === "product"}
      {@render enginePicker("Compared with", view.against, FLAVOURS.filter((f) => f !== view.engine), (f) => choose({ against: f }))}
    {/if}
    {#if view.mode !== "tree"}
      <label class="field">
        <span class="label">Operation</span>
        <select value={s.operation} onchange={(e) => store.dispatch({ type: "operation", value: e.currentTarget.value as Operation })}>
          {#each OPERATIONS as o (o.id)}<option value={o.id}>{o.label}</option>{/each}
        </select>
      </label>
      <label class="field">
        <span class="label">String to follow</span>
        <select class="code" value={view.input === null ? "witness" : `s${strings.indexOf(view.input)}`} onchange={(e) => { const v = e.currentTarget.value; choose({ input: v === "witness" ? null : strings[Number(v.slice(1))]! }); }}>
          {#if view.mode === "product"}<option value="witness">Shortest difference</option>{/if}
          {#each strings as t, i (i)}<option value={`s${i}`}>{t === "" ? "(empty string)" : encodeEscapes(t).slice(0, 60)}</option>{/each}
        </select>
      </label>
    {/if}
  </section>

  <ModeTabs mode={view.mode} panel="lens-panel" onchange={(mode: LensMode) => choose({ mode })} />
  <div id="lens-panel" class="panel" role="tabpanel" aria-labelledby={`tab-${view.mode}`}>
    {#if shown.status === "failed"}
      <p class="problem" role="alert">{problem(shown.view, shown.error)}</p>
    {:else if picture}
      <p class="sentence" aria-live="polite">{sentence}</p>
      {#if tooLarge}
        <p>That is more than {DRAWN_LIMIT} to read on a page, so it is not drawn. {graph ? `${graph.states.filter((x) => x.accepting).length} of the states are accepting.` : ""} Download it instead:</p>
      {:else if layoutProblem}
        <p class="problem" role="alert">The picture could not be laid out: {layoutProblem}. The table below has all of it.</p>
      {:else if drawn}
        <AutomatonCanvas picture={drawn.picture} placed={drawn.placed} steps={drawn.picture === picture ? steps : []} {step} label={sentence} lit={node} onnode={shown.status === "tree" ? (i) => (node = i) : undefined} />
      {:else}
        <p class="waiting">Laying out the picture</p>
      {/if}
      {#if !settled}
        <!-- The rest comes with the picture. -->
      {:else if shown.status === "graph"}
        {#if shown.view.input === null && shown.witness === null}
          <p>No string tells the two apart, so there is no path to follow.</p>
        {:else}
          <StepperBar {chars} bind:step />
          <p class="caption" aria-live="polite">{words}</p>
          {#if legend(words)}<p class="hint">{legend(words)}.</p>{/if}
          {#if !whole}<p class="hint">Only the first {chars.length} characters are followed.</p>{/if}
        {/if}
      {:else}
        <p class="source code" aria-hidden="true">{#if span}{s.regex.slice(0, span[0])}<mark>{s.regex.slice(span[0], span[1])}</mark>{s.regex.slice(span[1])}{:else}{s.regex}{/if}</p>
        <p class="hint">Point at a node to see the part of the regex it came from.</p>
      {/if}
      {#if settled}
      <div class="files">
        {#if picture.nodes.length <= SVG_LIMIT}
          <button type="button" onclick={() => saveSvg(picture)}>Download SVG</button>
        {/if}
        <button type="button" onclick={() => save(`refract-${view.mode}.dot`, "text/vnd.graphviz", toDot(picture))}>Download DOT</button>
        <span class="hint" role="status">{saving}</span>
      </div>
      {#if !tooLarge}
        <details>
          <summary>The same as text</summary>
          {#if graph}
            <table>
              <thead><tr><th scope="col">From</th><th scope="col">Reads</th><th scope="col">To</th></tr></thead>
              <tbody>
                {#each graph.edges as e, i (i)}
                  <tr class:on={steps[step]?.edges.includes(i)}><td>{e.from}{graph.states[e.from]!.accepting ? " (accepting)" : ""}</td><td><code>{e.label}</code>{e.kind === "conditional" ? " (nothing, if so)" : ""}</td><td>{e.to}{graph.states[e.to]!.accepting ? " (accepting)" : ""}</td></tr>
                {/each}
              </tbody>
            </table>
          {:else if shown.status === "tree"}
            <table>
              <thead><tr><th scope="col">Node</th><th scope="col">Part of</th><th scope="col">Regex</th></tr></thead>
              <tbody>
                {#each shown.nodes as x, i (i)}
                  {@const [a, b] = spanOf(i)}
                  <tr><td>{i}: {x.label}</td><td>{x.parent ?? ""}</td><td><code>{s.regex.slice(a, b)}</code></td></tr>
                {/each}
              </tbody>
            </table>
          {/if}
        </details>
      {/if}
      {#if graph?.omitted}<p class="hint">{omission(view)}</p>{/if}
      {/if}
      <p class="hint">Drawn from the model of {engine(view.engine).engine}{view.mode === "product" ? ` and ${engine(view.against).engine}` : ""}; no engine runs here. The <a href={`${base}/`} onpointerdown={(e) => (e.currentTarget.href = `${base}/${location.hash}`)} onfocus={(e) => (e.currentTarget.href = `${base}/${location.hash}`)}>Bench</a> asks the engines.</p>
    {:else}
      <p class="sentence">&nbsp;</p>
      <p class="waiting">Building the picture</p>
    {/if}
  </div>
</main>

<style>
  .lens { display: grid; gap: var(--s-4); max-width: 1280px; margin: 0 auto; padding: var(--s-4) var(--s-6) var(--s-12); }
  h1 { font-size: var(--text-28); }
  .link-error { margin: 0; padding: var(--s-2) var(--s-4); border-left: 3px solid var(--witness); background: var(--surface); }
  .controls { display: flex; flex-wrap: wrap; gap: var(--s-3); align-items: end; }
  .field { display: grid; gap: var(--s-1); min-width: 0; }
  .regex { flex: 1 1 280px; }
  .label { font-size: var(--text-12); font-weight: 500; color: var(--ink-muted); }
  select, textarea { min-height: var(--target); width: 100%; border: var(--line) solid var(--hairline); border-radius: var(--radius); background: var(--surface); padding: 0 var(--s-2); max-width: 100%; }
  textarea { padding: var(--s-3); line-height: var(--leading-code); resize: vertical; }
  .pick { display: flex; align-items: center; gap: var(--s-2); color: var(--eng-ink); }
  .pick select { color: var(--ink); }
  .panel { display: grid; gap: var(--s-3); min-width: 0; }
  .panel p { margin: 0; }
  .sentence { font-family: var(--font-serif); font-size: var(--text-20); }
  .caption { min-height: 3em; font-size: var(--text-16); overflow-wrap: anywhere; }
  .hint, .waiting { color: var(--ink-muted); font-size: var(--text-12); }
  .waiting { display: grid; place-items: center; min-height: 260px; border: var(--line) solid var(--hairline); border-radius: var(--radius); }
  .hint a { color: var(--focus); }
  .problem { padding: var(--s-2) var(--s-3); border-left: 3px solid var(--witness); background: var(--surface); }
  .source { white-space: pre-wrap; font-family: var(--font-mono); font-variant-ligatures: none; }
  .source mark { background: none; color: var(--witness); text-decoration: underline; text-underline-offset: 4px; }
  .files { display: flex; align-items: center; gap: var(--s-2); flex-wrap: wrap; }
  .files button { min-height: var(--target); padding: 0 var(--s-3); border: var(--line) solid var(--hairline); border-radius: var(--radius); background: var(--surface); cursor: pointer; }
  details { min-width: 0; overflow-x: auto; }
  summary { min-height: var(--target); display: flex; align-items: center; cursor: pointer; color: var(--ink-muted); }
  table { border-collapse: collapse; font-size: var(--text-12); }
  th, td { padding: var(--s-1) var(--s-3); text-align: left; border-bottom: var(--line) solid var(--hairline); }
  tr.on td { color: var(--witness); }
  @media (max-width: 639px) {
    .lens { padding: var(--s-4) var(--s-4) var(--s-8); }
  }
</style>
