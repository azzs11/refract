<!-- Shortcut sheet (spec: Accessibility → Keys; opened with ?): the keys that work on this page. -->
<script lang="ts">
  import { Dialog } from "bits-ui";
  import { registry } from "$lib/shell/commands.svelte";
  import { paletteKeys } from "$lib/shell/keys";

  let { open = $bindable() }: { open: boolean } = $props();
  const rows = $derived([
    { keys: paletteKeys(), label: "Commands" },
    ...registry.commands.flatMap((c) => (c.key ? [{ keys: [c.key], label: c.label }] : [])),
    ...registry.hints,
  ]);
</script>

<Dialog.Root bind:open>
  <Dialog.Portal>
    <Dialog.Overlay class="overlay" />
    <Dialog.Content class="dialog sheet">
      <Dialog.Title class="title">Keyboard shortcuts</Dialog.Title>
      <Dialog.Description class="about">The keys of this page. Single letters work when no text field has the focus.</Dialog.Description>
      <table>
        <thead class="visually-hidden"><tr><th scope="col">Key</th><th scope="col">What it does</th></tr></thead>
        <tbody>
          {#each rows as r (r.label)}
            <tr>
              <td>{#each r.keys as k (k)}<kbd>{k}</kbd> {/each}</td>
              <td>{r.label}</td>
            </tr>
          {/each}
        </tbody>
      </table>
      <Dialog.Close class="close">Close</Dialog.Close>
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>

<style>
  :global(.sheet .title) { font-family: var(--font-serif); font-size: var(--text-20); font-weight: 500; }
  :global(.sheet .about) { margin: var(--s-1) 0 var(--s-4); color: var(--ink-muted); }
  :global(.sheet .close) { height: var(--target); margin-top: var(--s-4); padding: 0 var(--s-4); border: var(--line) solid var(--hairline); border-radius: var(--radius); background: var(--surface); cursor: pointer; }
  table { width: 100%; border-collapse: collapse; }
  td { padding: var(--s-2) var(--s-4) var(--s-2) 0; border-top: var(--line) solid var(--hairline); }
  td:first-child { width: 9rem; white-space: nowrap; }
</style>
