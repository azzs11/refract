<!-- What a component finds around it on a page: the engine patterns and some room. -->
<script lang="ts">
  import type { Snippet } from "svelte";
  import PatternDefs from "$lib/components/PatternDefs.svelte";

  let { children }: { children: Snippet } = $props();
</script>

<PatternDefs />
<main data-frame>{@render children()}</main>

<style>
  main { padding: var(--s-4); }
</style>
