<!-- Learn (spec: Other screens → Learn): the guided tours. -->
<script lang="ts">
  import { base } from "$app/paths";
  import { TOURS } from "$lib/tours";
</script>

<svelte:head><title>Refract: Learn</title></svelte:head>

<main class="prose">
  <h1>Learn</h1>
  <p>A tour runs on the Bench itself: every step sets it up, says what to look at and suggests a change. You can edit anything on the way.</p>
  <ul class="tours">
    {#each TOURS as t (t.id)}
      <li>
        <h2><a href={`${base}/learn/${t.id}`}>{t.title}</a></h2>
        <p>{t.about}</p>
        <p class="hint">{t.steps.length} steps</p>
      </li>
    {/each}
  </ul>
  <p>More differences between the engines, each with its reason, are in the list of examples on the <a href={`${base}/`}>Bench</a>. What every engine supports is on <a href={`${base}/engines`}>Engines</a>.</p>
</main>

<style>
  .tours { list-style: none; margin: var(--s-6) 0; padding: 0; display: grid; gap: var(--s-4); }
  .tours li { position: relative; padding: var(--s-4) var(--s-6); background: var(--surface); border: var(--line) solid var(--hairline); border-radius: var(--radius); }
  .tours li:hover { border-color: var(--ink-muted); }
  .tours a::after { content: ""; position: absolute; inset: 0; }
  .tours h2 { margin: 0; }
  .tours p { margin: var(--s-1) 0 0; }
</style>
