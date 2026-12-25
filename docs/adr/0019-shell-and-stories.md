# ADR-0019: One list of commands, and a picture of every state

**Status:** accepted (UI6).

**Context.** The design spec asks for a command palette, a shortcut sheet, a Storybook story with an
axe check and a screenshot for every state of every component, and Lighthouse at 95 or more.

**Decision.**

1. *A key is defined once.* The shell and the page on show offer their commands to one registry
   (`web/src/lib/shell/commands.svelte.ts`). The key handler, the palette and the sheet read it, so
   the sheet cannot promise a key that does nothing. It lists the keys of the page it is opened on.
2. *The dialogs are downloaded when first opened.* They are built on Bits UI, which the first load
   does not contain. What is typed meanwhile goes into the palette's field.
3. *The palette finds whole words*, in any order, not letters scattered over a name.
4. *What is done before the script arrives counts.* The pages are prerendered, so their fields work
   at once, and hydration would put them back. The regex and the operation are read just before.
5. *The script has low priority*, because a prerendered page can be read without it.
6. *Stories take their data from the selectors* where they can, so they show what the Bench would.
   A test fails if a component has no stories or a state of a lane has none.
7. *Screenshots are taken in the Playwright image*, on every computer, since each system draws text
   in its own way. `npm run test:stories -- --update-snapshots` takes them anew.

**Consequences.** `npm run test:stories` needs Docker. A change to the look of a component changes
pictures in the same commit, where a reviewer sees them. A story cannot show what depends on how fast
an engine arrives, so the Bench story of a rejected regex leaves Python out.
