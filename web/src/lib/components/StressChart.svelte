<!-- Time against input length, one line per engine (spec: Stress). Colour, dash and marker all say
     which engine it is. The table on the page has every value. -->
<script lang="ts">
  import { SHAPE_PATHS, engine, type EngineId } from "$lib/engines";
  import { draw, nearest, type Placed, type Series } from "$lib/stress/chart";
  import { characters, seconds } from "$lib/stress/view";

  let { series, logX, logY, budgetSecs, label, empty }: { series: Series[]; logX: boolean; logY: boolean; budgetSecs: number; label: string; /** Said when there is no curve. */ empty: string } = $props();

  const HEIGHT = 360;
  const MARKER = 10;
  let width = $state(720);
  const d = $derived(draw(series, { width, height: HEIGHT }, { logX, logY }, budgetSecs));
  const any = $derived(d.lines.length > 0);

  let near = $state.raw<Placed | null>(null);
  function point(e: PointerEvent & { currentTarget: SVGSVGElement }) {
    const box = e.currentTarget.getBoundingClientRect();
    near = nearest(d, e.clientX - box.left, e.clientY - box.top);
  }
  // A point that is no longer there is not described.
  const shown = $derived(near && d.lines.some((l) => l.points.some((p) => p.engine === near!.engine && p.x === near!.x && p.y === near!.y)) ? near : null);
  const marker = (id: EngineId) => SHAPE_PATHS[engine(id).shape];
</script>

<div class="chart" bind:clientWidth={width}>
  <svg {width} height={HEIGHT} role="img" aria-label={label} onpointermove={point} onpointerleave={() => (near = null)}>
    <g class="grid">
      {#each d.y as t (t.at)}<path d={`M${d.plot.left} ${t.at} H${d.plot.right}`} /><text x={d.plot.left - 8} y={t.at} dy="0.35em" text-anchor="end">{t.label}</text>{/each}
      {#each d.x as t (t.at)}<path d={`M${t.at} ${d.plot.bottom} v5`} /><text x={t.at} y={d.plot.bottom + 18} text-anchor="middle">{t.label}</text>{/each}
      <path class="axis" d={`M${d.plot.left} ${d.plot.bottom} H${d.plot.right}`} />
      <text class="title" x={(d.plot.left + d.plot.right) / 2} y={HEIGHT - 6} text-anchor="middle">Characters in the text</text>
    </g>
    {#if d.budget !== null}
      <path class="budget" d={`M${d.plot.left} ${d.budget} H${d.plot.right}`} />
      <text class="limit" x={d.plot.left + 6} y={d.budget - 9}>Stopped at {seconds(budgetSecs)}</text>
    {/if}
    {#each d.lines as l (l.engine)}
      {@const e = engine(l.engine)}
      <path class="line" d={l.path} stroke={e.ink} stroke-dasharray={e.dash || undefined} />
      {#each l.points as p (p.n)}
        <path class="marker" d={marker(l.engine)} transform={`translate(${p.x - MARKER / 2} ${p.y - MARKER / 2}) scale(${MARKER / 16})`} fill={p.timedOut ? "var(--surface)" : e.ink} stroke={p.timedOut ? e.ink : "var(--surface)"} />
      {/each}
    {/each}
    {#each d.names as n (n.engine)}<text class="name" x={n.x} y={n.y} dy="0.35em">{engine(n.engine).name}</text>{/each}
    {#if shown}<circle class="near" cx={shown.x} cy={shown.y} r="9" />{/if}
  </svg>
  {#if !any}<p class="empty">{empty}</p>{/if}
  {#if shown}
    <div class="tip" style={`left:${Math.min(Math.max(shown.x, 90), width - 90)}px;top:${shown.y}px`} class:below={shown.y < 90} aria-hidden="true">
      <strong>{shown.timedOut ? `over ${seconds(shown.secs)}` : seconds(shown.secs)}</strong>
      <span>{engine(shown.engine).name}, {characters(shown.len)}</span>
    </div>
  {/if}
</div>

<style>
  .chart { position: relative; min-width: 0; height: 360px; border: var(--line) solid var(--hairline); border-radius: var(--radius); background: var(--surface); overflow: hidden; }
  svg { display: block; }
  .grid path { stroke: var(--hairline); stroke-width: 1; fill: none; }
  .grid .axis { stroke: var(--ink-muted); }
  text { fill: var(--ink-muted); font-size: var(--text-12); font-family: var(--font-ui); font-variant-numeric: tabular-nums; }
  .name { fill: var(--ink); font-weight: 500; stroke: var(--surface); stroke-width: 6; stroke-linejoin: round; paint-order: stroke; }
  .line { fill: none; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
  .marker { stroke-width: 3; stroke-linejoin: round; paint-order: stroke; }
  .budget { stroke: var(--ink-muted); stroke-width: 1.5; stroke-dasharray: 6 4; }
  .near { fill: none; stroke: var(--ink); stroke-width: 1.5; }
  .empty { position: absolute; inset: 0 var(--s-6) var(--s-12); display: grid; place-items: center; margin: 0; text-align: center; color: var(--ink-muted); }
  .tip { position: absolute; display: grid; padding: var(--s-1) var(--s-2); transform: translate(-50%, calc(-100% - 14px)); border: var(--line) solid var(--hairline); border-radius: var(--radius); background: var(--surface); box-shadow: var(--popover-shadow); font-size: var(--text-12); pointer-events: none; white-space: nowrap; }
  .tip.below { transform: translate(-50%, 14px); }
  .tip span { color: var(--ink-muted); }
</style>
