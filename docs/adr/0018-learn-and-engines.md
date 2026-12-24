# ADR-0018: Tours and the engines table say only what an engine did

**Status:** accepted (UI5).

**Context.** The design spec asks for guided tours that drive the real components, a support matrix
generated from `spec/`, and a page on the method. All three make claims about engines in prose,
where a mistake is easily made and hard to notice.

**Decision.**

1. *A tour is data* (`web/src/lib/tours.ts`): each step has its text, a state of the Bench, the part
   to look at and a change to try. It also names the engines that match, and `tours.test.ts` holds
   that against the recordings and V8. The design spec says MDX files; MDX is for React, and text in
   a component could not be checked this way.
2. *A tour runs on the Bench*, which is a component now, not a picture of it. The step is in the
   address and the state in the hash, so a tour can be left, edited and shared like any page.
3. *The table is asked, not written.* `spec/constructs.json` has a regex per construct, with strings
   that it must and must not match. The pinned engines answer (`npm run record`), and CI repeats
   that. An engine has a construct only if every string comes out right. So "accepted, but with
   another meaning" is told apart from support: JavaScript takes `\A` and reads the letter A.
4. *The models are held against the same answers*, or have none (`support.test.ts`). The first run
   found a wrong prediction for Java look-behinds (docs/findings.md).
5. *The notes under the table* are the "Semantics profile" tables of `spec/flavours`, read when the
   page is built. Whoever edits a spec edits the page.
6. *Licences.* `scripts/licences.mjs` lists the npm packages and crates that end up in the site, and
   collects their licence texts into `/licences.txt`.

**Consequences.** A new tour step or construct needs `npm run record`, which needs Docker. A probe is a
few strings, not a proof: a construct can still differ in a case that no probe asks about.
