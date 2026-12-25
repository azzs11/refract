<script lang="ts">
  import "@fontsource-variable/inter";
  import "@fontsource-variable/newsreader";
  import "@fontsource-variable/jetbrains-mono";
  import "$lib/styles/tokens.css";
  import AppShell from "$lib/components/AppShell.svelte";
  import type { Snippet } from "svelte";

  let { children }: { children: Snippet } = $props();
</script>

<AppShell>{@render children()}</AppShell>
