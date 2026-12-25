// The licence of everything the site is made of, as one file.
import { text } from "@sveltejs/kit";
import libraries from "../../wasm/licences.json";

export const prerender = true;

const RULE = "=".repeat(78);

export const GET = () =>
  text(libraries.map((l) => `${RULE}\n${l.name} ${l.version}\n${l.licence}\n${l.url}\n${RULE}\n\n${l.text || `The package has no licence file; its licence and its source are at ${l.url}.`}\n`).join("\n"));
