<!-- How sure we are (spec: Evidence levels): exactly one level per verdict. -->
<script lang="ts">
  import { EVIDENCE } from "$lib/evidence";
  import type { Evidence } from "$lib/types";

  let { evidence }: { evidence: Evidence } = $props();
  const tip = $derived([EVIDENCE[evidence.level].means, ...(evidence.caveat ? [evidence.caveat] : [])].join(". "));
</script>

<span class={`evidence ${evidence.level}`} title={tip}>{evidence.label}</span>

<style>
  .evidence {
    display: inline-block;
    padding: 1px var(--s-2);
    border: var(--line) dashed var(--hairline);
    border-radius: var(--radius-pill);
    background: var(--surface);
    color: var(--ink-muted);
    font-size: var(--text-12);
    white-space: nowrap;
  }
  .proved, .confirmed { border-style: solid; color: var(--ink); }
</style>
