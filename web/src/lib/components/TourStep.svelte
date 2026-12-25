<!-- The text of one step in a tour file; only the player's current one is there. -->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { joinSteps } from "$lib/tours/step";

  let { children }: { children: Snippet } = $props();
  const shown = joinSteps();
</script>

{#if shown()}{@render children()}{/if}
