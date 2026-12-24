<!-- Engines (spec: Pages and routes): what each pinned engine supports, as it answered itself,
     and the semantics notes of the specs. Everything here is made from spec/ and recordings. -->
<script lang="ts">
  import EngineShape from "$lib/components/EngineShape.svelte";
  import Prose from "$lib/components/Prose.svelte";
  import { engine, engineVars } from "$lib/engines";
  import type { Cell } from "$lib/support";

  let { data } = $props();
  const MARK: Record<Cell["kind"], string> = { yes: "●", flag: "◐", other: "≠", rejected: "○" };
  const words = (c: Cell) => (c.kind === "yes" ? "Yes" : c.kind === "flag" ? `With ${c.flag}` : c.kind === "other" ? "Other meaning" : "Rejected");
</script>

<svelte:head><title>Refract: Engines</title></svelte:head>

<main class="prose wide">
  <h1>Engines</h1>
  <p>Refract models one version of each engine. For the table, each of these engines searched a few strings for every regex; an engine has a construct if it matched exactly the strings it should.</p>
  <dl class="legend">
    <div><dt class="yes"><span aria-hidden="true">{MARK.yes}</span> Yes</dt><dd>works as named</dd></div>
    <div><dt class="flag"><span aria-hidden="true">{MARK.flag}</span> With u or v</dt><dd>works only with that flag</dd></div>
    <div><dt class="other"><span aria-hidden="true">{MARK.other}</span> Other meaning</dt><dd>accepted, but read as something else</dd></div>
    <div><dt class="rejected"><span aria-hidden="true">{MARK.rejected}</span> Rejected</dt><dd>an error when the regex is compiled</dd></div>
  </dl>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex (a wide table is scrolled with the keyboard) -->
  <div class="scroll" role="region" aria-label="Supported constructs" tabindex="0">
    <table class="matrix">
      <thead>
        <tr>
          <th scope="col">Construct</th>
          {#each data.engines as e (e.id)}
            <th scope="col" style={engineVars(engine(e.id))}><span class="who"><EngineShape engine={engine(e.id)} />{engine(e.id).name}</span><span class="version">{e.version}</span></th>
          {/each}
        </tr>
      </thead>
      {#each data.groups as g (g.name)}
        <tbody>
          <tr class="group"><th scope="rowgroup" colspan={data.engines.length + 1}>{g.name}</th></tr>
          {#each g.rows as r (r.regex)}
            <tr>
              <th scope="row">{r.name} <code>{r.regex}</code></th>
              {#each r.cells as c, i (i)}<td class={c.kind}><span aria-hidden="true">{MARK[c.kind]}</span> {words(c)}</td>{/each}
            </tr>
          {/each}
        </tbody>
      {/each}
    </table>
  </div>

  <h2>What the same signs mean</h2>
  <p>Without flags, unless a note says otherwise.</p>
  {#each data.engines as e (e.id)}
    <section style={engineVars(engine(e.id))}>
      <h3 class="who"><EngineShape engine={engine(e.id)} />{engine(e.id).name} <span class="version">{e.version}</span></h3>
      <dl class="semantics">
        {#each e.semantics as row (row.aspect)}
          <div><dt><Prose text={row.aspect} /></dt><dd><Prose text={row.meaning} /></dd></div>
        {/each}
      </dl>
      <p><a href={e.spec} rel="noopener">Full notes for {engine(e.id).name}</a></p>
    </section>
  {/each}
</main>

<style>
  .legend { display: flex; flex-wrap: wrap; gap: var(--s-1) var(--s-6); margin: var(--s-4) 0; font-size: var(--text-14); font-family: var(--font-ui); }
  .legend div { display: flex; gap: var(--s-2); }
  .legend dt { font-weight: 600; }
  .legend dd { margin: 0; color: var(--ink-muted); }
  .scroll { overflow-x: auto; border: var(--line) solid var(--hairline); border-radius: var(--radius); background: var(--surface); }
  table { width: 100%; border-collapse: collapse; font-family: var(--font-ui); font-size: var(--text-14); line-height: var(--leading-ui); }
  th, td { padding: var(--s-2) var(--s-3); border-top: var(--line) solid var(--hairline); text-align: left; vertical-align: top; }
  thead th { border-top: 0; vertical-align: bottom; }
  tbody th { font-weight: 400; }
  .group th { padding-top: var(--s-4); font-weight: 600; }
  td { white-space: nowrap; }
  code { overflow-wrap: anywhere; }
  tbody th code { display: block; color: var(--ink-muted); font-size: var(--text-12); }
  .who { display: flex; align-items: center; gap: var(--s-2); color: var(--eng-ink); font-family: var(--font-ui); font-weight: 600; white-space: nowrap; }
  .version { color: var(--ink-muted); font-size: var(--text-12); font-weight: 400; }
  td.rejected { color: var(--ink-muted); }
  td.other, .legend .other { color: var(--witness); }
  h3.who { margin-top: var(--s-8); font-size: var(--text-16); }
  .semantics { margin: var(--s-2) 0; font-family: var(--font-ui); font-size: var(--text-14); }
  .semantics div { display: grid; grid-template-columns: 200px minmax(0, 1fr); gap: var(--s-3); padding: var(--s-2) 0; border-top: var(--line) solid var(--hairline); }
  .semantics dd { margin: 0; overflow-wrap: anywhere; }
  @media (max-width: 639px) { .semantics div { grid-template-columns: minmax(0, 1fr); gap: 0; } .semantics dt { font-weight: 600; } }
</style>
