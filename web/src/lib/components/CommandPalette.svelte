<!-- Command palette (spec: Bench → Layout; Ctrl or Command plus K): everything the page offers and
     the examples, found by typing. -->
<script lang="ts">
  import { Command as Palette, Dialog } from "bits-ui";
  import { goto } from "$app/navigation";
  import { base } from "$app/paths";
  import { page } from "$app/state";
  import { CASES, caseState } from "$lib/cases";
  import { matching, registry, type Command, type Group } from "$lib/shell/commands.svelte";
  import { reduce } from "$lib/state/actions";
  import { decodeHash, encodeHash } from "$lib/state/hash";

  let { open = $bindable(), typed = $bindable("") }: { open: boolean; typed?: string } = $props();

  /** An example opens on the Bench, with the engines that are selected now. */
  function openCase(value: ReturnType<typeof caseState>) {
    const hash = encodeHash(reduce(decodeHash(location.hash).state, { type: "example", value }));
    if (page.route.id === "/") location.hash = hash;
    else void goto(`${base}/${hash ? `#${hash}` : ""}`);
  }
  const examples: Command[] = CASES.map((c) => ({ id: `case:${c.title}`, group: "Examples", label: c.title, keywords: [c.regex], run: () => openCase(caseState(c)) }));

  const ORDER: Group[] = ["Bench", "Lens", "Go to", "Examples", "Help"];
  const all = $derived(matching([...registry.commands, ...examples], typed));
  const groups = $derived(ORDER.map((name) => ({ name, commands: all.filter((c) => c.group === name) })).filter((g) => g.commands.length > 0));

  let field = $state<HTMLElement | null>(null);
  /** The dialog would select what is in the field, and the next letter would replace it. */
  function opened(e: Event) {
    e.preventDefault();
    field?.focus();
    if (field instanceof HTMLInputElement) field.setSelectionRange(typed.length, typed.length);
  }

  // The command runs once the palette has given the focus back, so that it can move it.
  let chosen: Command | null = null;
  function choose(c: Command) {
    chosen = c;
    open = false;
  }
  function closed(e: Event) {
    if (!chosen) return;
    e.preventDefault();
    const { run } = chosen;
    chosen = null;
    run();
  }
</script>

<Dialog.Root bind:open>
  <Dialog.Portal>
    <Dialog.Overlay class="overlay" />
    <Dialog.Content class="dialog palette" onOpenAutoFocus={opened} onCloseAutoFocus={closed}>
      <Dialog.Title class="visually-hidden">Commands</Dialog.Title>
      <Palette.Root label="Commands" loop shouldFilter={false}>
        <Palette.Input class="search" bind:ref={field} bind:value={typed} placeholder="Type a command or an example" aria-label="Find a command" />
        <Palette.List class="list" hidden={groups.length === 0} aria-label="Commands" tabindex={0}>
          <Palette.Viewport>
            {#each groups as g (g.name)}
              <Palette.Group value={g.name}>
                <Palette.GroupHeading class="heading">{g.name}</Palette.GroupHeading>
                <Palette.GroupItems>
                  {#each g.commands as c (c.id)}
                    <Palette.Item class="item" value={c.id} onSelect={() => choose(c)}>
                      <span>{c.label}</span>
                      {#if c.key}<kbd>{c.key}</kbd>{/if}
                    </Palette.Item>
                  {/each}
                </Palette.GroupItems>
              </Palette.Group>
            {/each}
          </Palette.Viewport>
        </Palette.List>
        <p class="empty" role="status">{groups.length === 0 ? "No command has these words." : ""}</p>
      </Palette.Root>
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>

<style>
  /* Bits UI renders these elements, outside this component's scope. */
  :global(.dialog.palette) { padding: 0; }
  :global(.palette .search) { width: 100%; height: 52px; padding: 0 var(--s-4); border: 0; border-bottom: var(--line) solid var(--hairline); border-radius: var(--radius) var(--radius) 0 0; background: var(--surface); font-size: var(--text-16); }
  :global(.palette .search:focus-visible) { outline-offset: -2px; }
  :global(.palette .list) { max-height: min(50vh, 420px); overflow-y: auto; padding: var(--s-2); }
  :global(.palette .heading) { padding: var(--s-2) var(--s-2) var(--s-1); color: var(--ink-muted); font-size: var(--text-12); }
  :global(.palette .item) { display: flex; align-items: center; justify-content: space-between; gap: var(--s-3); min-height: var(--target); padding: var(--s-1) var(--s-2); border-radius: var(--radius); cursor: pointer; }
  :global(.palette .item[data-selected]) { background: var(--paper); box-shadow: inset 2px 0 0 var(--focus); }
  .empty:empty { display: none; }
  .empty { margin: 0; padding: var(--s-4); color: var(--ink-muted); }
  @media (forced-colors: active) {
    :global(.palette .item[data-selected]) { outline: 2px solid Highlight; }
  }
</style>
