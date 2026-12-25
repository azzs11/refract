<!-- What a <Step> finds around it in a tour: here it is the first, and the first is shown. -->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { provideSteps } from "$lib/tours/step";

  let { children }: { children: Snippet } = $props();
  provideSteps(() => 0);
</script>

{@render children()}
