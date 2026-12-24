<!-- A state (circle, double when accepting) or a parse tree node (box). -->
<script lang="ts">
  import { RADIUS, type Box } from "$lib/lens/layout";
  import type { PictureNode } from "$lib/lens/picture";

  let { node, box, on }: { node: PictureNode; box: Box; on: boolean } = $props();
  const x = $derived(box.x + box.width / 2);
  const y = $derived(box.y + box.height / 2);
</script>

<g class="node" class:on>
  {#if node.shape === "box"}
    <rect class="shape" x={box.x} y={box.y} width={box.width} height={box.height} rx="6" />
  {:else}
    <circle class="shape" cx={x} cy={y} r={RADIUS} />
    {#if node.accepting}<circle class="ring" cx={x} cy={y} r={RADIUS - 4} />{/if}
  {/if}
  <text {x} {y}>{node.label}</text>
</g>

<style>
  .shape { fill: var(--surface); stroke: var(--ink); stroke-width: 1.3; }
  .ring { fill: none; stroke: var(--ink); stroke-width: 1.3; }
  text { font-family: var(--font-mono); font-size: 12px; font-variant-ligatures: none; text-anchor: middle; dominant-baseline: central; fill: var(--ink); }
  .on .shape { stroke: var(--witness); stroke-width: 3; }
  .on .ring { stroke: var(--witness); }
  .on text { fill: var(--witness); font-weight: 600; }
</style>
