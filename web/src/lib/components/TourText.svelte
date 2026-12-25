<!-- The text of step `at` of a tour. -->
<script lang="ts">
  import type { Tour } from "$lib/tours";
  import { provideSteps } from "$lib/tours/step";

  let { tour, at }: { tour: Tour; at: number } = $props();
  provideSteps(() => at);
</script>

<tour.Text />
