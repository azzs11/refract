<!-- The picture, with pan and zoom (spec: Lens). The followed path is drawn once over the edges;
     the current step is stronger. Drag, arrow keys, plus, minus and 0 move the view; the wheel
     zooms only with Ctrl or Command, so the page still scrolls. -->
<script lang="ts">
  import { onMount } from "svelte";
  import { select } from "d3-selection";
  import { zoom as d3zoom, zoomIdentity, type ZoomBehavior, type ZoomTransform } from "d3-zoom";
  import type { GraphStep } from "$lib/core/api";
  import type { Placed } from "$lib/lens/layout";
  import { shorten, type Picture } from "$lib/lens/picture";
  import StateNode from "./StateNode.svelte";

  let { picture, placed, steps, step, label, lit, onnode }: {
    picture: Picture;
    placed: Placed;
    steps: GraphStep[];
    step: number;
    /** The picture in words. */
    label: string;
    /** A node to mark besides the current states. */
    lit?: number | null;
    onnode?: (i: number | null) => void;
  } = $props();

  const PAN = 60;
  /** Below `SMALLEST` a whole picture cannot be read, so it opens at `READABLE` instead. */
  const SMALLEST = 0.65;
  const READABLE = 0.9;
  let svg: SVGSVGElement | undefined = $state();
  let view = $state.raw<ZoomTransform>(zoomIdentity);
  let zoomer: ZoomBehavior<SVGSVGElement, unknown> | undefined;

  const now = $derived(steps[step]);
  const followed = $derived(new Set(steps.flatMap((s) => s.edges)));

  onMount(() => {
    zoomer = d3zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.1, 4])
      .filter((e: Event) => (e instanceof WheelEvent ? e.ctrlKey || e.metaKey : !(e instanceof MouseEvent && e.button !== 0)))
      .on("zoom", (e: { transform: ZoomTransform }) => (view = e.transform));
    const el = select(svg!);
    el.call(zoomer).on("dblclick.zoom", null);
    return () => void el.on(".zoom", null);
  });

  // A new picture starts whole, or at its start when that would be too small to read.
  $effect(() => {
    void placed;
    fit();
  });

  function fit() {
    if (!svg || !zoomer) return;
    const { clientWidth: w, clientHeight: h } = svg;
    const whole = Math.min(1, w / placed.width, h / placed.height);
    const k = whole < SMALLEST ? READABLE : whole;
    const x = placed.width * k <= w ? (w - placed.width * k) / 2 : 0;
    // A picture taller than the canvas is centred on its start.
    const start = placed.nodes[picture.start ?? 0];
    const y = placed.height * k <= h || !start ? (h - placed.height * k) / 2 : h / 2 - (start.y + start.height / 2) * k;
    select(svg).call(zoomer.transform, zoomIdentity.translate(x, y).scale(k));
  }
  function by(factor: number) {
    if (svg && zoomer) select(svg).call(zoomer.scaleBy, factor);
  }
  function pan(x: number, y: number) {
    if (svg && zoomer) select(svg).call(zoomer.translateBy, x / view.k, y / view.k);
  }
  function onkey(e: KeyboardEvent) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const act: Record<string, () => void> = {
      ArrowLeft: () => pan(PAN, 0), ArrowRight: () => pan(-PAN, 0), ArrowUp: () => pan(0, PAN), ArrowDown: () => pan(0, -PAN),
      "+": () => by(1.25), "=": () => by(1.25), "-": () => by(0.8), "0": fit,
    };
    if (!act[e.key]) return;
    e.preventDefault();
    act[e.key]!();
  }
</script>

<div class="frame">
  <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
  <div class="stage" role="group" tabindex="0" aria-label="Picture. Arrow keys move it, plus and minus zoom, 0 shows all of it." onkeydown={onkey}>
    <svg bind:this={svg} style={`--picture:${Math.ceil(placed.height) + 80}px`} role="img" aria-label={label}>
      <g transform={view.toString()}>
        {#if placed.entry}<path class="edge" d={placed.entry.line} /><path class="head" d={placed.entry.head} />{/if}
        {#each picture.edges as e, i (i)}
          <path class="edge" class:silent={e.kind !== "read"} d={placed.edges[i]!.line} />
          <path class="head" d={placed.edges[i]!.head} />
        {/each}
        {#key steps}
          {#each followed as i (i)}
            {@const on = now?.edges.includes(i)}
            <path class="path" class:on pathLength="1" d={placed.edges[i]!.line} />
            <path class="path-head" class:on d={placed.edges[i]!.head} />
          {/each}
        {/key}
        {#each picture.edges as e, i (i)}
          {@const at = placed.edges[i]!.label}
          {#if at}<text class="label" class:on={now?.edges.includes(i)} x={at.x} y={at.y}>{shorten(e.label)}<title>{e.label}</title></text>{/if}
        {/each}
        {#each picture.nodes as n, i (i)}
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <g onpointerenter={() => onnode?.(i)} onpointerleave={() => onnode?.(null)}>
            <StateNode node={n} box={placed.nodes[i]!} on={lit === i || (now?.states.includes(i) ?? false)} />
          </g>
        {/each}
      </g>
    </svg>
  </div>
  <div class="zoom" role="group" aria-label="Zoom">
    <button type="button" aria-label="Zoom in" onclick={() => by(1.25)}>+</button>
    <button type="button" aria-label="Zoom out" onclick={() => by(0.8)}>−</button>
    <button type="button" onclick={fit}>Fit</button>
  </div>
</div>

<style>
  .frame { position: relative; }
  .stage { border: var(--line) solid var(--hairline); border-radius: var(--radius); background: var(--paper); }
  svg { display: block; width: 100%; height: clamp(260px, var(--picture), min(60vh, 620px)); cursor: grab; touch-action: none; }
  svg:active { cursor: grabbing; }
  .edge { fill: none; stroke: var(--ink-muted); stroke-width: 1.3; }
  .edge.silent { stroke-dasharray: 4 3; }
  .head { fill: var(--ink-muted); }
  .path { fill: none; stroke: var(--witness); stroke-width: 1.6; stroke-dasharray: 1; animation: draw var(--t-beam) var(--ease) both; }
  .path.on { stroke-width: 3.5; }
  .path-head { fill: var(--witness); }
  @keyframes draw {
    from { stroke-dashoffset: 1; }
    to { stroke-dashoffset: 0; }
  }
  .label { font-family: var(--font-mono); font-size: 12px; font-variant-ligatures: none; text-anchor: middle; dominant-baseline: central; fill: var(--ink); stroke: var(--paper); stroke-width: 4; paint-order: stroke; direction: ltr; unicode-bidi: bidi-override; }
  .label.on { fill: var(--witness); font-weight: 600; }
  .zoom { position: absolute; right: var(--s-2); bottom: var(--s-2); display: flex; gap: var(--s-1); }
  .zoom button { min-width: var(--target); min-height: var(--target); border: var(--line) solid var(--hairline); border-radius: var(--radius); background: var(--surface); cursor: pointer; }
</style>
