<!-- Witness card (spec: Results → Witness card): the construct, the witness with invisibles
     drawn, one pane per engine with the raw engine output, the evidence, why, and actions. -->
<script lang="ts">
  import { engine } from "$lib/engines";
  import { isFlavour } from "$lib/core/patterns";
  import type { BenchState } from "$lib/state/schema";
  import { framework, issueText, testCase } from "$lib/testcase";
  import type { Witness } from "$lib/types";
  import EngineChip from "./EngineChip.svelte";
  import EvidenceChip from "./EvidenceChip.svelte";
  import InvisibleText from "./InvisibleText.svelte";

  let { witness, bench }: { witness: Witness; bench: BenchState } = $props();
  let copied = $state("");
  // Another witness: nothing of it has been copied yet.
  $effect(() => {
    void witness;
    copied = "";
  });

  async function copy(what: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      copied = what;
    } catch {
      copied = "";
    }
  }
  const groupText = (g: [number, number]) => [...witness.text].slice(g[0], g[1]).join("");
</script>

<article class="card" aria-labelledby="witness-title">
  <h2 id="witness-title">{witness.title}</h2>
  <div class="witness-row">
    <span class="label">{witness.shortest ? "Shortest witness" : "Test string"}</span>
    <code class="witness"><InvisibleText text={witness.text} /></code>
    <button type="button" class="action" onclick={() => copy("witness", witness.text)}>{copied === "witness" ? "Copied" : "Copy"}</button>
  </div>
  <div class="panes">
    {#each witness.panes as p (p.engine)}
      {@const e = engine(p.engine)}
      {@const o = p.outcome}
      <section class="pane" aria-label={`${e.name} result`}>
        <header><EngineChip engine={e} version={p.ran?.version ?? e.engine} /> {#if p.ran}<EvidenceChip evidence={p.ran.evidence} />{/if}</header>
        <p class="outcome">
          {#if o.matched && o.span}
            Matches <code class="span"><InvisibleText text={[...witness.text].slice(o.span[0], o.span[1]).join("")} /></code> at {o.span[0]}–{o.span[1]}
          {:else if o.matched}
            Matches
          {:else}
            No match
          {/if}
        </p>
        {#if o.groups?.length}
          <ul class="groups">
            {#each o.groups as g, i (i)}<li>Group {i + 1}: {#if g}<code><InvisibleText text={groupText(g)} /></code> at {g[0]}–{g[1]}{:else}took no part{/if}</li>{/each}
          </ul>
        {/if}
        {#if !p.ran}
          <p class="prediction">Predicted by the model of {e.engine}; the engine has not run.</p>
        {:else}
          <details>
            <summary>Engine output</summary>
            <pre>{o.raw}</pre>
          </details>
          {#if isFlavour(p.engine)}
            {@const f = p.engine}
            <button type="button" class="action" onclick={() => copy(`test-${f}`, testCase(bench, f, witness.text, o))}>{copied === `test-${f}` ? "Copied" : `Copy as ${framework(f)} test`}</button>
          {/if}
        {/if}
      </section>
    {/each}
  </div>
  {#if witness.why}<p class="why">{witness.why} <a href={witness.specHref} rel="noopener">Spec entry</a></p>{/if}
  <div class="actions">
    <button type="button" class="action" onclick={() => copy("issue", issueText(bench, witness, location.href))}>{copied === "issue" ? "Copied" : "Copy as issue text"}</button>
    <button type="button" class="action" onclick={() => copy("link", location.href)}>{copied === "link" ? "Copied" : "Copy permalink"}</button>
    <button type="button" class="action" aria-disabled="true" title="Arrives in a later UI phase">Open in Lens</button>
  </div>
</article>

<style>
  .card { display: grid; gap: var(--s-4); }
  h2 { font-size: var(--text-20); }
  .label { font-size: var(--text-12); color: var(--ink-muted); }
  .witness-row { display: flex; align-items: center; gap: var(--s-3); flex-wrap: wrap; }
  .witness { padding: var(--s-1) var(--s-3); border: var(--line) solid var(--witness); border-radius: var(--radius); color: var(--witness); background: var(--surface); font-size: var(--text-16); }
  .panes { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: var(--s-3); }
  .pane { display: grid; gap: var(--s-2); padding: var(--s-3); border: var(--line) solid var(--hairline); border-radius: var(--radius); background: var(--surface); }
  .pane header { display: flex; align-items: center; gap: var(--s-2); flex-wrap: wrap; }
  .outcome, .prediction { margin: 0; }
  .prediction { color: var(--ink-muted); font-size: var(--text-12); }
  .groups { margin: 0; padding: 0; list-style: none; font-size: var(--text-12); }
  .pane .action { justify-self: start; }
  .span { outline: 1.5px solid var(--witness); outline-offset: 1px; border-radius: 2px; padding: 0 2px; }
  details summary { cursor: pointer; color: var(--ink-muted); font-size: var(--text-12); min-height: 24px; }
  pre { margin: var(--s-2) 0 0; padding: var(--s-2); background: var(--paper); border-radius: var(--radius); font-size: var(--text-12); white-space: pre-wrap; }
  .why { margin: 0; max-width: var(--text-max); }
  .why a { color: var(--focus); }
  .actions { display: flex; gap: var(--s-2); flex-wrap: wrap; }
  .action { min-height: var(--target); padding: 0 var(--s-3); border: var(--line) solid var(--hairline); border-radius: var(--radius); background: var(--surface); cursor: pointer; }
  .action[aria-disabled="true"] { color: var(--ink-muted); cursor: default; }
</style>
