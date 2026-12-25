<!-- A line of text with code, strong and emphasis marks (lib/prose.ts). -->
<script lang="ts">
  import { runs } from "$lib/prose";
  import Prose from "./Prose.svelte";

  let { text }: { text: string } = $props();
</script>

{#each runs(text) as r, i (i)}{#if r.kind === "code"}<code>{r.text}</code>{:else if r.kind === "strong"}<strong><Prose text={r.text} /></strong>{:else if r.kind === "em"}<em>{r.text}</em>{:else}{r.text}{/if}{/each}
