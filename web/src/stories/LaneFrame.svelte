<!-- The list that a lane is in. -->
<script lang="ts">
  import type { Snippet } from "svelte";

  let { children }: { children: Snippet } = $props();
</script>

<ol>{@render children()}</ol>

<style>
  ol { margin: 0; padding: 0; list-style: none; }
</style>
