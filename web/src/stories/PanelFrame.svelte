<!-- The panel that tabs switch. -->
<script lang="ts">
  import type { Snippet } from "svelte";

  let { children }: { children: Snippet } = $props();
</script>

{@render children()}
<div id="picture" role="tabpanel" aria-label="The picture"></div>
