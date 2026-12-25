import type { StoryObj } from "@storybook/sveltekit";
import BeamLane from "$lib/components/BeamLane.svelte";
import { engine } from "$lib/engines";
import LaneFrame from "./LaneFrame.svelte";
import { baselineLane, lane, results, RECORDED } from "./fixtures";

const { yes, no, ran, predicted, SPLITS } = results;
const PY = "CPython 3.15.2";

export default { title: "Prism and beams/BeamLane", component: BeamLane, decorators: [() => LaneFrame] };
type Story = StoryObj<typeof BeamLane>;

export const Pending: Story = { args: lane({ engine: "python", status: "pending" }) };
export const Same: Story = { args: lane(ran("python", [no], RECORDED, PY), { kind: "same", crossChecked: true }) };
export const SameUpToALength: Story = { args: lane(ran("python", [no], RECORDED, PY), { kind: "bounded", maxLen: 8 }) };
export const SameOnTheStringsTried: Story = { args: lane(ran("python", [no], RECORDED, PY), { kind: "unknown", note: "The analysis ran out of its budget" }) };
export const Differs: Story = { args: lane(ran("python", [yes], RECORDED, PY), SPLITS) };
export const DiffersOnAnotherString: Story = { args: lane(ran("python", [no], RECORDED, PY), SPLITS) };
export const Rejected: Story = { args: lane({ engine: "go", status: "error", reason: "look-behind is not supported", version: "Go 1.27.4", evidence: { level: "recorded", label: "Recorded on Go 1.27.4" } }) };
export const Slow: Story = { args: lane({ engine: "python", status: "slow", ms: 2000, budgetMs: 2000 }) };
export const PredictedToDiffer: Story = { args: lane(predicted("java", true), SPLITS) };
export const NotAvailable: Story = { args: lane({ engine: "java", status: "unavailable", note: "The model does not cover this regex" }) };
export const Baseline: Story = { args: { ...lane(ran("python", [no], RECORDED, PY)), engine: engine("js"), lane: baselineLane, baseline: true } };
export const Highlighted: Story = { args: { ...lane(ran("python", [no], RECORDED, PY), { kind: "same", crossChecked: true }), highlighted: true } };
export const Idle: Story = { args: { ...lane({ engine: "python", status: "pending" }), lane: { engine: "python", state: "idle", summary: "Waiting for a regex", hasWitness: false } } };
