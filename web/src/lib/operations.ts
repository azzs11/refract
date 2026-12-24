import type { Operation } from "./types";

export const OPERATIONS: readonly { id: Operation; label: string }[] = [
  { id: "full", label: "Full match" },
  { id: "search", label: "Search" },
  { id: "start", label: "Match at start" },
];
