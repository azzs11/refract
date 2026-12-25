<!-- About (spec: Other screens → About): the method, what counts as proof, what Refract does not
     claim, privacy, citations and licences. -->
<script lang="ts">
  import { base } from "$app/paths";
  import { EVIDENCE } from "$lib/evidence";
  import { SHIPPED } from "$lib/engines";
  import { joinNames } from "$lib/selectors";

  let { data } = $props();
  const REPO = "https://github.com/azzs11/refract";
  const engines = joinNames(SHIPPED.map((e) => e.engine));
  const WORKS = [
    { doi: "10.1145/321239.321249", text: "J. A. Brzozowski. Derivatives of Regular Expressions. Journal of the ACM, 1964.", use: "The first of the two constructions." },
    { doi: "10.1145/363347.363387", text: "K. Thompson. Regular expression search algorithm. Communications of the ACM, 1968.", use: "The second." },
    { doi: "10.1017/S0956796808007090", text: "S. Owens, J. Reppy, A. Turon. Regular-expression derivatives re-examined. Journal of Functional Programming, 2009.", use: "Derivatives over sets of characters." },
    { doi: "10.1145/3338906.3338909", text: "J. C. Davis, L. G. Michael IV, C. A. Coghlan, F. Servant, D. Lee. Why aren’t regular expressions a lingua franca? ESEC/FSE, 2019.", use: "How often people reuse a regex in another language, and what goes wrong." },
  ];
</script>

<svelte:head><title>Refract: About</title></svelte:head>

<main class="prose">
  <h1>About</h1>
  <p>The same regex can mean different things in different languages. Refract finds out where, and shows the shortest string on which two engines disagree.</p>

  <h2>How it works</h2>
  <ol>
    <li>The regex is read once for each engine, by a model of each engine’s own parser: {engines}. Each model knows what that engine means by <code>\w</code>, <code>$</code>, <code>.</code> and the rest.</li>
    <li>Every reading becomes an automaton: a machine that accepts exactly the strings the regex matches. The <a href={`${base}/lens`}>Lens</a> draws it.</li>
    <li>Two automata are walked side by side, one character at a time. If one ever accepts where the other does not, the way there is a string that tells the engines apart, and the first one found is a shortest. If that never happens, the engines agree on every string.</li>
    <li>The real engines then run on that string. Only their answer makes a difference a fact.</li>
  </ol>

  <h2>What counts as proof</h2>
  <p>Every verdict says how it is known.</p>
  <dl>
    {#each Object.values(EVIDENCE) as e (e.name)}
      <div><dt>{e.name} <span class="shown">{e.shown}</span></dt><dd>{e.means}.</dd></div>
    {/each}
  </dl>
  <p>For a proof the automata are built a second time in another way, and both results must be the same. If the second way is not possible, the label says <em>Proved, one construction</em>. A verdict without any of these is a prediction, marked <em>Not confirmed</em>.</p>

  <h2>What it does not claim</h2>
  <ul>
    <li>A proof is about the models. They are tested against the real engines on many random regexes, but a model can be wrong. If an engine contradicts its model, the page says so.</li>
    <li>A proof is about which strings match. Where the match lies and what the groups hold is compared on your test strings only.</li>
    <li>A proof is about one operation. Two engines can agree on a full match and differ in a search.</li>
    <li>Regexes with back-references cannot be decided for all strings; they are checked up to a length, which the label gives. Look-ahead, look-behind, <code>\b</code> and anchors are no obstacle to a proof.</li>
    <li>A few constructs are not analysed, and a very large regex can go over the budget. The page then says that it has no answer.</li>
    <li>Only the versions above are covered. JavaScript runs on your browser’s engine, which may be another one; its lane says <em>This browser</em>.</li>
  </ul>

  <h2>Privacy</h2>
  <p>Nothing you type leaves your browser. The analysis, JavaScript, Python and Rust run in it; the answers of Go, Java and PCRE2 were recorded beforehand. There are no analytics, no cookies and no requests to other sites. A link you share holds your regex and your test strings in the part after <code>#</code>, which browsers do not send to a server.</p>

  <h2>Reading</h2>
  <ul>
    {#each WORKS as w (w.doi)}<li>{w.text} <a href={`https://doi.org/${w.doi}`} rel="noopener">doi:{w.doi}</a><br /><span class="hint">{w.use}</span></li>{/each}
  </ul>
  <p>The <a href={`${REPO}/blob/main/docs/method.md`} rel="noopener">method</a> in full, the <a href={REPO} rel="noopener">source</a> (MIT or Apache-2.0) and <a href={`${REPO}/blob/main/CITATION.cff`} rel="noopener">how to cite Refract</a> are on GitHub.</p>

  <h2>Made with</h2>
  <p>The site contains these libraries, as published. Their <a href={`${base}/licences.txt`} data-sveltekit-reload>licence texts</a> are in one file.</p>
  <ul class="libraries">
    {#each data.libraries as l (l.name)}<li><a href={l.url} rel="noopener">{l.name}</a> {l.version} <span class="hint">{l.licence}</span></li>{/each}
  </ul>
</main>

<style>
  dl div { padding: var(--s-2) 0; border-top: var(--line) solid var(--hairline); }
  dt { font-weight: 600; }
  dd { margin: 0; }
  .shown { margin-left: var(--s-2); color: var(--ink-muted); font-family: var(--font-ui); font-size: var(--text-12); font-weight: 400; }
  .libraries { columns: 2 280px; padding: 0; list-style: none; font-family: var(--font-ui); font-size: var(--text-14); }
  .libraries li { margin: 0; padding: var(--s-1) 0; break-inside: avoid; }
</style>
