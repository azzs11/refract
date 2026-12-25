<!-- One tour, on the real Bench. The step is in the address (?step=2) and the state in the hash,
     as on every page. -->
<script lang="ts">
  import { onMount } from "svelte";
  import Bench from "$lib/components/Bench.svelte";
  import TourPlayer from "$lib/components/TourPlayer.svelte";
  import { BenchStore } from "$lib/state/store.svelte";

  let { data } = $props();
  const store = new BenchStore(data.tour.steps[0]!.state);
  let at = $state(0);
  onMount(() => {
    const disconnect = store.connect(window);
    const asked = Number(new URLSearchParams(location.search).get("step"));
    if (Number.isInteger(asked) && asked >= 1 && asked <= data.tour.steps.length) at = asked - 1;
    // A link with a state in it shows that state.
    if (location.hash === "" || store.linkError) store.dispatch({ type: "replace", state: data.tour.steps[at]!.state });
    return disconnect;
  });
</script>

<svelte:head><title>Refract: {data.tour.title}</title></svelte:head>

<main>
  <h1>{data.tour.title}</h1>
  <TourPlayer tour={data.tour} {store} bind:at />
  <Bench {store} />
</main>

<style>
  h1 { padding: var(--s-4) var(--s-6) 0; background: var(--surface); font-size: var(--text-28); }
  @media (max-width: 639px) { h1 { padding: var(--s-3) var(--s-4) 0; font-size: var(--text-20); } }
</style>
