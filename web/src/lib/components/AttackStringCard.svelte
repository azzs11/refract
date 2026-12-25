<!-- The text that makes a regex slow: how it is built, and a copy of it. -->
<script lang="ts">
  import type { Attack } from "$lib/core/api";
  import { build, lengthOf } from "$lib/stress/predict";
  import { characters } from "$lib/stress/view";
  import InvisibleText from "./InvisibleText.svelte";

  let { attack, repeats, found }: { attack: Attack; repeats: number; /** Which engine it was built for. */ found: string } = $props();

  const string = $derived(build(attack, repeats));
  let copied = $state("");
  let timer: ReturnType<typeof setTimeout> | undefined;
  async function copy() {
    try {
      await navigator.clipboard.writeText(string);
      copied = "Copied";
    } catch {
      copied = "The browser did not allow copying";
    }
    clearTimeout(timer);
    timer = setTimeout(() => (copied = ""), 2000);
  }
</script>

<section class="card" aria-labelledby="attack-title">
  <h2 id="attack-title">The text that slows it down</h2>
  <p class="built">
    {#if attack.prefix !== ""}<span class="part"><InvisibleText spaces text={attack.prefix} /></span> then {/if}
    {#each attack.pumps as pump, i (i)}{#if i > 0} then {/if}<span class="part pump"><InvisibleText spaces text={pump} /></span> repeated n times{/each}
    {#if attack.suffix !== ""} then <span class="part"><InvisibleText spaces text={attack.suffix} /></span>{/if}
  </p>
  <p class="hint">Built from the model of {found} so that the match fails at the very end.</p>
  <p class="copy"><button type="button" onclick={copy}>Copy with n = {repeats.toLocaleString("en")}</button> <span class="hint">{characters(lengthOf(string))}</span> <span class="hint" role="status">{copied}</span></p>
</section>

<style>
  .card { display: grid; gap: var(--s-2); align-content: start; padding: var(--s-4); border: var(--line) solid var(--hairline); border-radius: var(--radius); background: var(--surface); min-width: 0; }
  h2 { font-size: var(--text-20); }
  p { margin: 0; overflow-wrap: anywhere; }
  .built { line-height: 2; }
  .part { padding: 2px var(--s-2); border: var(--line) solid var(--hairline); border-radius: var(--radius); }
  .pump { border-color: var(--witness); color: var(--witness); }
  .hint { color: var(--ink-muted); font-size: var(--text-12); }
  .copy { display: flex; align-items: center; gap: var(--s-2); flex-wrap: wrap; }
  button { min-height: var(--target); padding: 0 var(--s-3); border: var(--line) solid var(--hairline); border-radius: var(--radius); background: var(--surface); cursor: pointer; }
  button:hover { border-color: var(--ink-muted); }
</style>
