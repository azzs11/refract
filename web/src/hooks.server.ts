import type { Handle } from "@sveltejs/kit";

/** Runs when the pages are prerendered. They can be read without their script, so on a slow
 *  connection the fonts go first. */
export const handle: Handle = ({ event, resolve }) =>
  resolve(event, { transformPageChunk: ({ html }) => html.replaceAll('rel="modulepreload"', 'rel="modulepreload" fetchpriority="low"') });
