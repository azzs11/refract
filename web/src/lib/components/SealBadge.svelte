<!-- The seal of a rewrite (spec: Stress): there is one only with a proof. -->
<script lang="ts">
  import { EVIDENCE } from "$lib/evidence";
</script>

<span class="seal" title="Both automaton constructions agree that the two regexes match the same strings, of any length">
  <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" focusable="false"><circle cx="7" cy="7" r="6" /><path d="M4 7.3 L6.2 9.5 L10 4.8" /></svg>
  {EVIDENCE.proved.shown}
</span>

<style>
  .seal { display: inline-flex; align-items: center; gap: var(--s-1); padding: 2px var(--s-2); border: var(--line) solid var(--same); border-radius: var(--radius-pill); background: var(--surface); color: var(--same); font-size: var(--text-12); font-weight: 600; white-space: nowrap; }
  svg { fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
</style>
