<!-- Input column (spec: Bench → Layout): source flavour, regex editor, operation, flags, test
     strings, engine chips. Every change is a store action; nothing here computes a verdict. -->
<script lang="ts">
  import { ENGINES, SHIPPED, engineVars } from "$lib/engines";
  import { baselineOf, encodeEscapes, decodeEscapes, type Action } from "$lib/state/actions";
  import { FLAGS, LIMITS, type BenchState } from "$lib/state/schema";
  import { CASES, caseOf, caseState, specHref } from "$lib/cases";
  import { flagReach } from "$lib/core/patterns";
  import type { Diagnostic } from "$lib/core/session.svelte";
  import type { Flavour, Operation } from "$lib/types";
  import EngineShape from "./EngineShape.svelte";
  import InvisibleText from "./InvisibleText.svelte";

  let {
    bench,
    dispatch,
    diagnostic,
    onrun,
    regexInput = $bindable(),
  }: { bench: BenchState; dispatch: (a: Action) => void; diagnostic: Diagnostic | null; onrun: () => void; regexInput?: HTMLTextAreaElement } = $props();

  const FLAVOURS: { id: Flavour; label: string }[] = [
    { id: "js", label: "JavaScript" },
    { id: "python", label: "Python re" },
    { id: "go", label: "Go (RE2)" },
    { id: "java", label: "Java" },
  ];
  const OPS: { id: Operation; label: string }[] = [
    { id: "full", label: "Full match" },
    { id: "search", label: "Search" },
    { id: "start", label: "Match at start" },
  ];
  const FLAG_NAMES: Record<string, string> = {
    i: "ignore case", m: "multiline", s: "dot matches newline", x: "verbose", u: "Unicode",
    v: "Unicode sets", y: "sticky", a: "ASCII", U: "ungreedy", d: "Unix lines",
  };
  const rows = $derived(Math.max(3, bench.regex.split("\n").length));
  const base = $derived(baselineOf(bench));
  const ESCAPE_HINT = "\\n, \\t, \\u{…} for invisibles";
  const label = (id: Flavour) => FLAVOURS.find((f) => f.id === id)?.label ?? id;
  /** Which engines a flag reaches, when that is not all of them. */
  function reach(flag: string): string {
    const to = flagReach(flag, bench.flavour);
    return to.length === FLAVOURS.length ? "" : `(${to.map(label).join(" and ")} only)`;
  }
  function onRegexKey(e: KeyboardEvent) {
    if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
    e.preventDefault();
    onrun();
  }
  const example = $derived(caseOf(bench));
  let importText = $state("");
  let importOpen = $state(false);
</script>

<section class="inputs" aria-label="Regex and test strings">
  <label class="field">
    <span class="label">Example</span>
    <select value={example ? CASES.indexOf(example) : -1} onchange={(e) => { const c = CASES[Number(e.currentTarget.value)]; if (c) dispatch({ type: "example", value: caseState(c) }); }}>
      <option value={-1} disabled>Your own regex</option>
      {#each CASES as c, i (c.title)}<option value={i}>{c.title}</option>{/each}
    </select>
  </label>
  {#if example}<p class="why">{example.why} <a href={specHref(example.spec)} rel="noopener">Spec entry</a></p>{/if}
  <label class="field">
    <span class="label">Written for</span>
    <select value={bench.flavour} onchange={(e) => dispatch({ type: "flavour", value: e.currentTarget.value as Flavour })}>
      {#each FLAVOURS as f (f.id)}<option value={f.id}>{f.label}</option>{/each}
    </select>
  </label>

  <div class="field">
    <label class="label" for="regex">Regex <kbd>/</kbd> <span class="muted">(Enter runs, Shift+Enter adds a line)</span></label>
    <textarea id="regex" class="code editor" class:invalid={diagnostic && !diagnostic.unsupported} aria-invalid={diagnostic !== null && !diagnostic.unsupported} aria-describedby={diagnostic ? "regex-problem" : undefined} onkeydown={onRegexKey} bind:this={regexInput} value={bench.regex} oninput={(e) => dispatch({ type: "regex", value: e.currentTarget.value })} {rows} spellcheck="false" autocomplete="off" autocapitalize="off"></textarea>
    {#if diagnostic}
      <div id="regex-problem" class="problem">
        <p>{diagnostic.unsupported ? "Valid, but not analysed" : `${label(bench.flavour)} rejects this`}: {diagnostic.message}</p>
        {#if diagnostic.end > diagnostic.start}<pre class="code" aria-hidden="true">{bench.regex.slice(0, diagnostic.start)}<mark>{bench.regex.slice(diagnostic.start, diagnostic.end)}</mark>{bench.regex.slice(diagnostic.end)}</pre>{/if}
      </div>
    {/if}
  </div>

  <fieldset class="field">
    <legend class="label">Operation</legend>
    <div class="segmented">
      {#each OPS as o (o.id)}
        <label class:on={bench.operation === o.id}><input type="radio" name="operation" value={o.id} checked={bench.operation === o.id} onchange={() => dispatch({ type: "operation", value: o.id })} />{o.label}</label>
      {/each}
    </div>
  </fieldset>

  <details class="field flags">
    <summary><span class="label">Flags</span> <span class="muted">{bench.flags === "" ? "none" : bench.flags}</span></summary>
    <div class="flag-list">
      {#each FLAGS[bench.flavour] as f (f)}
        <label class="flag"><input type="checkbox" checked={bench.flags.includes(f)} onchange={(e) => dispatch({ type: "flag", letter: f, on: e.currentTarget.checked })} /><code>{f}</code> {FLAG_NAMES[f] ?? ""} <span class="muted">{reach(f)}</span></label>
      {/each}
    </div>
  </details>

  <div class="field">
    <div class="label-row">
      <span class="label" id="tests-label">Test strings <span class="muted">({ESCAPE_HINT})</span></span>
      <span class="tools">
        <button type="button" class="mini" disabled={bench.tests.length >= LIMITS.tests} onclick={() => dispatch({ type: "addTest" })}>Add</button>
        <button type="button" class="mini" aria-expanded={importOpen} onclick={() => (importOpen = !importOpen)}>Import</button>
      </span>
    </div>
    {#if importOpen}
      <div class="import">
        <label class="visually-hidden" for="import-text">One test string per line</label>
        <textarea id="import-text" class="code editor" rows="3" placeholder="One test string per line" bind:value={importText}></textarea>
        <button type="button" class="mini" onclick={() => { dispatch({ type: "importTests", text: importText }); importText = ""; importOpen = false; }}>Add these lines</button>
      </div>
    {/if}
    <ol class="tests" aria-labelledby="tests-label">
      {#each bench.tests as t, i (i)}
        <li>
          <span class="index">{i + 1}</span>
          <span class="test">
            <input class="code" aria-label={`Test string ${i + 1}`} value={encodeEscapes(t)} oninput={(e) => dispatch({ type: "editTest", index: i, value: decodeEscapes(e.currentTarget.value) })} spellcheck="false" autocomplete="off" />
            <span class="drawn" aria-hidden="true"><InvisibleText text={t} /></span>
          </span>
          <button type="button" class="remove" aria-label={`Remove test string ${i + 1}`} onclick={() => dispatch({ type: "removeTest", index: i })}>×</button>
        </li>
      {/each}
    </ol>
  </div>

  <fieldset class="field">
    <legend class="label">Engines <span class="muted">(keys 1–4; ★ marks the baseline)</span></legend>
    <ul class="engines">
      {#each SHIPPED as e (e.id)}
        {@const on = bench.engines.includes(e.id)}
        <li class="engine-item" style={engineVars(e)}>
          <button type="button" class="engine" aria-pressed={on} onclick={() => dispatch({ type: "toggleEngine", engine: e.id })}>
            <EngineShape engine={e} />
            <span>{e.name}</span>
            <kbd>{e.key}</kbd>
          </button>
          {#if on}
            <button type="button" class="star" aria-pressed={base === e.id} aria-label={base === e.id ? `${e.name} is the baseline` : `Make ${e.name} the baseline`} onclick={() => dispatch({ type: "baseline", engine: e.id })}>{base === e.id ? "★" : "☆"}</button>
          {/if}
        </li>
      {/each}
      {#each ENGINES.filter((e) => e.ships !== "v0.5") as e (e.id)}
        <li><span class="engine later" style={engineVars(e)} title={`Joins in ${e.ships}`}><EngineShape engine={e} /><span>{e.name}</span><span class="muted small">{e.ships}</span></span></li>
      {/each}
    </ul>
  </fieldset>
</section>

<style>
  .inputs { display: grid; gap: var(--s-4); align-content: start; padding: var(--s-4); background: var(--surface); border: var(--line) solid var(--hairline); border-radius: var(--radius); }
  .field { display: grid; gap: var(--s-1); margin: 0; padding: 0; border: 0; min-width: 0; }
  .label { font-size: var(--text-12); font-weight: 500; color: var(--ink-muted); }
  .label-row { display: flex; align-items: center; justify-content: space-between; gap: var(--s-2); }
  .muted { color: var(--ink-muted); font-weight: 400; }
  .why { margin: 0; color: var(--ink-muted); font-size: var(--text-12); }
  .why a { color: var(--focus); }
  .small { font-size: var(--text-12); margin: 0; }
  select, .editor { width: 100%; border: var(--line) solid var(--hairline); border-radius: var(--radius); background: var(--paper); }
  select { height: var(--target); padding: 0 var(--s-2); }
  .editor { padding: var(--s-2) var(--s-3); font-size: var(--text-14); line-height: var(--leading-code); resize: vertical; }
  .editor.invalid { border-color: var(--witness); }
  .problem { display: grid; gap: var(--s-1); font-size: var(--text-12); }
  .problem p { margin: 0; }
  .problem pre { margin: 0; padding: var(--s-1) var(--s-2); overflow-x: auto; background: var(--paper); border-radius: var(--radius); }
  .problem mark { background: none; color: var(--witness); text-decoration: underline wavy; text-underline-offset: 3px; }
  .segmented { display: flex; border: var(--line) solid var(--hairline); border-radius: var(--radius); overflow: hidden; }
  .segmented label { flex: 1; position: relative; display: flex; align-items: center; justify-content: center; min-height: var(--target); padding: 0 var(--s-2); font-size: var(--text-12); cursor: pointer; border-left: var(--line) solid var(--hairline); text-align: center; }
  .segmented label:first-child { border-left: 0; }
  .segmented label.on { background: var(--ink); color: var(--surface); font-weight: 600; }
  .segmented input { position: absolute; opacity: 0; inset: 0; margin: 0; cursor: pointer; }
  .segmented label:has(input:focus-visible) { outline: 2px solid var(--focus); outline-offset: -2px; }
  .flags summary { cursor: pointer; list-style: none; min-height: var(--target); display: flex; gap: var(--s-2); align-items: center; }
  .flag-list { display: grid; gap: var(--s-1); padding: var(--s-2) 0; }
  .flag { display: flex; align-items: center; gap: var(--s-2); min-height: 32px; font-size: var(--text-12); }
  .flag input { width: 18px; height: 18px; }
  .tests { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--s-1); }
  .tests li { display: grid; grid-template-columns: auto 1fr auto; align-items: center; gap: var(--s-2); padding: var(--s-1) var(--s-1) var(--s-1) var(--s-2); border: var(--line) solid var(--hairline); border-radius: var(--radius); background: var(--paper); }
  .test { display: grid; min-width: 0; }
  .test input { width: 100%; min-height: 32px; border: 0; background: transparent; font-size: var(--text-14); padding: 0; }
  .drawn { font-size: var(--text-12); color: var(--ink-muted); overflow: hidden; text-overflow: ellipsis; }
  .index { font-size: var(--text-12); color: var(--ink-muted); width: 1.5em; }
  .remove { width: var(--target); height: var(--target); border: 0; background: none; color: var(--ink-muted); font-size: var(--text-20); cursor: pointer; border-radius: var(--radius); }
  .tools { display: flex; gap: var(--s-1); }
  .mini { min-height: var(--target); padding: 0 var(--s-3); font-size: var(--text-12); border: var(--line) solid var(--hairline); border-radius: var(--radius); background: var(--surface); cursor: pointer; }
  .mini:disabled { color: var(--ink-muted); cursor: default; }
  .import { display: grid; gap: var(--s-2); }
  .engines { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--s-2); }
  .engine-item { display: inline-flex; align-items: center; }
  .engine { display: inline-flex; align-items: center; gap: var(--s-2); min-height: var(--target); padding: 0 var(--s-3); border: var(--line) solid var(--hairline); border-radius: var(--radius-pill); background: var(--surface); color: var(--eng-ink); font-weight: 500; cursor: pointer; }
  .engine[aria-pressed="true"] { border-color: var(--eng-ink); }
  .engine[aria-pressed="false"] { color: var(--ink-muted); text-decoration: line-through; }
  .engine kbd { font-size: 11px; color: var(--ink-muted); border: var(--line) solid var(--hairline); border-radius: 3px; padding: 0 3px; }
  .star { width: var(--target); height: var(--target); border: 0; background: none; color: var(--ink); font-size: var(--text-16); cursor: pointer; border-radius: var(--radius-pill); }
  .engine.later { cursor: default; color: var(--ink-muted); border-style: dashed; }
  kbd { font-size: 11px; }
</style>
