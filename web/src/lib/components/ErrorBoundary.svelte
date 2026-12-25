<!-- A part of the page that fails says so, instead of leaving a gap. -->
<script lang="ts">
  import type { Snippet } from "svelte";

  let { children }: { children: Snippet } = $props();
  const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
</script>

<svelte:boundary onerror={(e) => console.error(e)}>
  {@render children()}
  {#snippet failed(error, reset)}
    <section class="failed" role="alert">
      <h2>This page stopped working</h2>
      <p>The link in the address bar still holds your regex. The reason given: <code>{message(error)}</code></p>
      <button type="button" onclick={reset}>Try again</button>
    </section>
  {/snippet}
</svelte:boundary>

<style>
  .failed { max-width: var(--text-max); margin: var(--s-8) auto; padding: var(--s-4) var(--s-6); background: var(--surface); border: var(--line) solid var(--hairline); border-left: 3px solid var(--witness); border-radius: var(--radius); }
  button { height: var(--target); padding: 0 var(--s-4); border: var(--line) solid var(--hairline); border-radius: var(--radius); background: var(--surface); cursor: pointer; }
</style>
