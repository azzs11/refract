import type { StoryObj } from "@storybook/sveltekit";
import StressChart from "$lib/components/StressChart.svelte";
import type { Point } from "$lib/core/api";

export default { title: "Stress/StressChart", component: StressChart };
type Story = StoryObj<typeof StressChart>;

// Made-up curves with the shapes that matter.
const curve = (ns: number[], secs: (n: number) => number): Point[] => ns.map((n) => ({ n, len: 2 * n + 1, secs: secs(n), timedOut: false }));
const doubling = [8, 16, 32, 64, 128, 256, 512, 1024, 2048, 4096];
const exponential: Point[] = [...curve([2, 4, 6, 8, 10, 12], (n) => 1e-7 * 4 ** n), { n: 14, len: 29, secs: 2, timedOut: true }];
const args = { logX: true, logY: true, budgetSecs: 2, label: "Time against the length of the text", empty: "Nothing to show" };
const series = [
  { engine: "js" as const, points: exponential },
  { engine: "python" as const, points: curve([2, 4, 6, 8, 10, 12], (n) => 7e-8 * 4 ** n) },
  { engine: "go" as const, points: curve(doubling, (n) => 4e-8 * n) },
  { engine: "java" as const, points: curve(doubling, (n) => 3e-8 * n * n) },
];

export const FourEngines: Story = { args: { ...args, series } };
export const LinearAxes: Story = { args: { ...args, logX: false, logY: false, series } };
export const OneEngine: Story = { args: { ...args, series: series.slice(2, 3) } };
export const OnePoint: Story = { args: { ...args, series: [{ engine: "python", points: curve([8], () => 2e-6) }] } };
export const Empty: Story = { args: { ...args, series: [], empty: "There is nothing to time: no text was found that slows this regex down." } };
