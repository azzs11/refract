<!-- The Bench page (spec: Bench screen). State lives in the URL hash (the store). -->
<script lang="ts">
  import { onMount } from "svelte";
  import Bench from "$lib/components/Bench.svelte";
  import { BenchStore } from "$lib/state/store.svelte";

  const store = new BenchStore();
  onMount(() => store.connect(window));
</script>

<svelte:head><title>Refract: the Bench</title></svelte:head>

<main class="bench">
  <h1 class="visually-hidden">Bench</h1>
  <p class="preview" role="note">
    Nothing you type leaves your browser. JavaScript, Python and Rust run in it; answers of Go, Java and PCRE2
    are recorded for the examples and otherwise predicted, marked <em>Not confirmed</em>.
  </p>
  {#if store.linkError}<p class="link-error" role="alert">{store.linkError}</p>{/if}
  <Bench {store} />
</main>

<style>
  .bench { min-height: calc(100vh - var(--topbar-h)); }
  .preview, .link-error { margin: 0; padding: var(--s-2) var(--s-4); font-size: var(--text-12); color: var(--ink-muted); border-bottom: var(--line) solid var(--hairline); background: var(--surface); }
  .link-error { color: var(--ink); border-left: 3px solid var(--witness); }
</style>
