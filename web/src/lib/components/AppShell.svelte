<!-- What is around every page (spec: Shell): the top bar, the keys, and the command palette and
     shortcut sheet, which are only downloaded when they are first opened. -->
<script lang="ts">
  import { onMount, type Component, type Snippet } from "svelte";
  import { goto } from "$app/navigation";
  import { base } from "$app/paths";
  import { page } from "$app/state";
  import { isTyping, registry, type Command } from "$lib/shell/commands.svelte";
  import { hydrated } from "$lib/shell/early";
  import { PAGES } from "$lib/shell/pages";
  import ErrorBoundary from "./ErrorBoundary.svelte";
  import PatternDefs from "./PatternDefs.svelte";
  import TopNav from "./TopNav.svelte";

  let { children }: { children: Snippet } = $props();

  type Overlay = Component<{ open: boolean; typed: string }, object, "open" | "typed">;
  const load = {
    palette: () => import("./CommandPalette.svelte"),
    sheet: () => import("./ShortcutSheet.svelte"),
  };
  let Shown = $state.raw<Overlay | null>(null);
  let open = $state(false);
  let problem = $state("");
  /** What is in the palette's field. Until the field has the focus, the keys are added here. */
  let typed = $state("");
  let loading = false;
  let wanted: keyof typeof load = "palette";

  async function show(which: keyof typeof load) {
    if (open || loading) return;
    wanted = which;
    problem = "";
    typed = "";
    loading = true;
    try {
      Shown = (await load[which]()).default;
      open = true;
    } catch {
      problem = "This part of the page could not be downloaded. Check the connection and try again.";
    } finally {
      loading = false;
    }
  }

  /** The state in the hash goes along, as with the links in the top bar. */
  const pages: Command[] = PAGES.map((p) => ({ id: `page:${p.route}`, group: "Go to", label: p.label, run: () => void goto(base + p.route + location.hash) }));
  const help: Command = { id: "shortcuts", group: "Help", label: "Keyboard shortcuts", key: "?", run: () => void show("sheet") };
  onMount(hydrated);
  onMount(() => registry.add(() => ({ commands: [...pages, help], hints: [{ keys: ["Esc"], label: "Close what is open" }] })));

  function onkey(e: KeyboardEvent) {
    if (e.defaultPrevented || e.isComposing || (open && isTyping(e.target))) return;
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
      e.preventDefault();
      void show("palette");
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (loading || open) {
      if (e.key.length !== 1) return;
      if (loading || wanted === "palette") e.preventDefault();
      typed += e.key;
      return;
    }
    if (isTyping(e.target)) return;
    const command = registry.forKey(e.key);
    if (!command) return;
    e.preventDefault();
    command.run();
  }
</script>

<svelte:window onkeydown={onkey} />

<PatternDefs />
<TopNav onpalette={() => void show("palette")} />
{#if problem}<p class="problem" role="alert">{problem}</p>{/if}
{#key page.route.id}
  <ErrorBoundary>{@render children()}</ErrorBoundary>
{/key}
{#if Shown}<Shown bind:open bind:typed />{/if}

<style>
  .problem { margin: 0; padding: var(--s-2) var(--s-4); border-left: 3px solid var(--witness); background: var(--surface); }
</style>
