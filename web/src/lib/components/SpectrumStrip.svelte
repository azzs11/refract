<!-- Spectrum strip (spec: Results → Spectrum strip): each test string once per engine on one
     monospace grid, with the match in the engine's pattern, numbered groups and an outline where
     the engine differs from the baseline. -->
<script lang="ts">
  import { engine, engineVars, type EngineId } from "$lib/engines";
  import type { SpectrumRow } from "$lib/selectors";
  import { segments } from "$lib/spectrum";
  import type { Span } from "$lib/types";
  import EngineShape from "./EngineShape.svelte";
  import InvisibleText from "./InvisibleText.svelte";

  let { strips, hovered = $bindable() }: { strips: { test: string; rows: SpectrumRow[] }[]; hovered: EngineId | null } = $props();

  /** Long strings are cut: the strip is for reading, the verdicts use the whole string. */
  const SHOWN = 500;
  let onlyDiffering = $state(false);
  let lit = $state<{ test: number; span: Span } | null>(null);

  const shown = $derived(
    strips
      .map((s, index) => ({ index, chars: [...s.test], rows: onlyDiffering ? s.rows.filter((r) => r.differs) : s.rows }))
      .filter((s) => s.rows.length > 0),
  );

  /** The row in words, for its label. */
  function spoken(r: SpectrumRow): string {
    const groups = r.groups.map((g, i) => `group ${i + 1} ${g ? `${g[0]} to ${g[1]}` : "empty"}`);
    return [`${engine(r.engine).name}: ${r.outcome}${r.span ? ` from ${r.span[0]} to ${r.span[1]}` : ""}`, ...groups, ...(r.differs ? ["differs from the baseline"] : [])].join(", ");
  }
  const result = (r: SpectrumRow) => (r.span ? `${r.span[0]}–${r.span[1]}` : r.outcome);
</script>

<section class="spectrum" data-part="spectrum" aria-labelledby="spectrum-title">
  <header>
    <h2 id="spectrum-title">Spectrum</h2>
    <label class="toggle"><input type="checkbox" bind:checked={onlyDiffering} />Only rows that differ</label>
  </header>
  {#if shown.length === 0}<p class="muted">{onlyDiffering ? "No engine differs from the baseline on a test string." : "Add a test string to see where each engine matches."}</p>{/if}
  {#each shown as s (s.index)}
    <div class="strip">
      <h3>Test string {s.index + 1}{#if s.chars.length > SHOWN}<span class="muted">, the first {SHOWN} of {s.chars.length} characters</span>{/if}</h3>
      <!-- svelte-ignore a11y_no_noninteractive_tabindex (a wide strip is scrolled with the keyboard) -->
      <div class="scroll" role="group" aria-label={`Matches in test string ${s.index + 1}`} tabindex="0">
        <ul>
          {#each s.rows as r (r.engine)}
            {@const e = engine(r.engine)}
            <li class:differs={r.differs} class:hovered={hovered === r.engine} style={engineVars(e)} aria-label={spoken(r)} onpointerenter={() => (hovered = r.engine)} onpointerleave={() => (hovered = null)}>
              <span class="who" aria-hidden="true"><EngineShape engine={e} />{e.name}</span>
              <code class="text" aria-hidden="true">{#if s.chars.length === 0 && !r.span}<InvisibleText text="" />{/if}{#each segments(s.chars.slice(0, SHOWN), r.span, r.groups, lit?.test === s.index ? lit.span : null) as g, i (i)}{#if g.matched}<span class="match" class:empty={g.start === g.end} class:lit={g.lit} role="presentation" onpointerenter={() => (lit = { test: s.index, span: r.span! })} onpointerleave={() => (lit = null)}>{#if g.groups.length > 0}<span class="badge">{g.groups.join(" ")}</span>{/if}<svg class="hatch"><rect width="100%" height="100%" fill={`url(#pat-${r.engine})`} /></svg><span class="chip">{#if g.text}<InvisibleText text={g.text} />{/if}</span></span>{:else}<span class:lit={g.lit}>{#if g.text}<InvisibleText text={g.text} />{/if}</span>{/if}{/each}</code>
              <span class="result" aria-hidden="true">{result(r)}</span>
            </li>
          {/each}
        </ul>
      </div>
    </div>
  {/each}
</section>

<style>
  .spectrum { display: grid; gap: var(--s-3); margin-top: var(--s-6); padding: var(--s-4); background: var(--surface); border: var(--line) solid var(--hairline); border-radius: var(--radius); }
  header { display: flex; align-items: center; justify-content: space-between; gap: var(--s-3); flex-wrap: wrap; }
  h2 { font-size: var(--text-20); }
  h3 { font: 500 var(--text-12) var(--font-ui); color: var(--ink-muted); }
  .muted { margin: 0; color: var(--ink-muted); font-size: var(--text-12); font-weight: 400; }
  .toggle { display: inline-flex; align-items: center; gap: var(--s-2); min-height: var(--target); font-size: var(--text-12); cursor: pointer; }
  .toggle input { width: 18px; height: 18px; margin: 0; }
  .strip { min-width: 0; }
  .scroll { overflow-x: auto; }
  ul { list-style: none; margin: 0; padding: 0; width: max-content; min-width: 100%; }
  li { display: flex; align-items: center; min-height: 36px; border-top: var(--line) solid var(--hairline); }
  li.hovered { background: var(--paper); }
  /* The names stay in sight while a long string is scrolled. */
  .who { position: sticky; left: 0; z-index: 2; flex: none; display: inline-flex; align-items: center; gap: var(--s-1); width: 112px; min-height: 35px; color: var(--eng-ink); font-size: var(--text-12); font-weight: 500; background: var(--surface); }
  li.hovered .who { background: var(--paper); }
  .text { padding: 0 var(--s-4) 0 var(--s-1); white-space: pre; font-size: var(--text-14); }
  .match { position: relative; display: inline-block; padding: 5px 0; }
  .match.empty { width: 2px; margin: 0 -1px; min-height: 28px; vertical-align: middle; background: var(--eng-ink); }
  .hatch { position: absolute; inset: 0; width: 100%; height: 100%; }
  .chip { position: relative; background: var(--surface); }
  /* Drawn outside the flow, so that it does not push the text off the grid. */
  .badge { position: absolute; z-index: 1; top: -4px; left: 0; padding: 0 2px; border-radius: 3px; background: var(--eng-ink); color: var(--surface); font: 600 10px/12px var(--font-ui); }
  .differs .match { outline: 1.5px solid var(--witness); }
  .lit, .match.lit .chip { background: var(--grid-dot); }
  .result { margin-left: auto; padding-left: var(--s-3); color: var(--ink-muted); font-size: var(--text-12); white-space: nowrap; }
  .differs .result { color: var(--witness); font-weight: 600; }
  @media (max-width: 639px) { .who { width: 96px; } }
</style>
