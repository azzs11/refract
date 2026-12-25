// The evidence levels (spec: Results → Evidence levels), as the chips and the About page say them.
import type { EvidenceLevel } from "./types";

export const EVIDENCE: Record<EvidenceLevel, { name: string; shown: string; means: string }> = {
  proved: { name: "Proved", shown: "Proved for all strings", means: "The models of the two engines match exactly the same strings, of any length" },
  confirmed: { name: "Confirmed", shown: "Confirmed live", means: "The real engine has just run in your browser" },
  recorded: { name: "Recorded", shown: "Recorded on (engine and version)", means: "The real engine ran on this pinned version, and CI repeats the run" },
  bounded: { name: "Bounded", shown: "Checked up to length n", means: "The models agree on every string up to this length, over the characters that matter to the regex; the regex is not regular, so this is not a proof" },
  tested: { name: "Tested", shown: "No difference in n strings", means: "The real engines agree on the strings tried; this is not a proof" },
};
