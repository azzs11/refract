<!-- A drawing for components that are part of one. -->
<script lang="ts">
  import type { Snippet } from "svelte";

  let { children }: { children: Snippet } = $props();
</script>

<svg width="200" height="60" role="img" aria-label="A drawing">{@render children()}</svg>
