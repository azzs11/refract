<!-- An engine's shape, filled with its pattern and outlined in its ink. Decorative: the
     engine name always sits next to it. -->
<script lang="ts">
  import { SHAPE_PATHS, type Engine } from "$lib/engines";

  let { engine, size = 14 }: { engine: Engine; size?: number } = $props();
</script>

<svg class="shape" width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" focusable="false">
  <path d={SHAPE_PATHS[engine.shape]} fill={`url(#pat-${engine.id})`} stroke={engine.ink} stroke-width="1.4" stroke-linejoin="round" />
</svg>

<style>
  .shape { flex: none; display: block; }
</style>
