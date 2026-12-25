import type { StoryObj } from "@storybook/sveltekit";
import WitnessCard from "$lib/components/WitnessCard.svelte";
import { nothing, settled, state, witnessOf } from "./fixtures";

const bench = state({ engines: ["js", "python", "go"] });

export default { title: "Evidence/WitnessCard", component: WitnessCard };
type Story = StoryObj<typeof WitnessCard>;

export const Confirmed: Story = { args: { witness: witnessOf(), bench, onlens: nothing } };
export const Predicted: Story = { args: { witness: witnessOf({ ...settled, explanations: [], results: [settled.results[0]!, { engine: "python", status: "unconfirmed", tests: [{ matched: true }] }] }), bench, onlens: nothing } };
