<!-- The patterns fill things; here, a square for each engine. -->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { ENGINES } from "$lib/engines";

  let { children }: { children: Snippet } = $props();
</script>

{@render children()}
<svg width="400" height="50" role="img" aria-label="The pattern of every engine">
  {#each ENGINES as e, i (e.id)}<rect x={i * 50} width="42" height="42" fill={`url(#pat-${e.id})`} />{/each}
</svg>
