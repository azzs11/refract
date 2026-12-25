import type { StoryObj } from "@storybook/sveltekit";
import SpectrumStrip from "$lib/components/SpectrumStrip.svelte";
import { settled, strips } from "./fixtures";

const span = (a: number, b: number): [number, number] => [a, b];

export default { title: "Evidence/SpectrumStrip", component: SpectrumStrip };
type Story = StoryObj<typeof SpectrumStrip>;

export const Differs: Story = { args: { strips: strips(), hovered: null } };
export const AnEngineIsPointedAt: Story = { args: { strips: strips(), hovered: "python" } };
export const Groups: Story = { args: { strips: [{ test: "2026-12", rows: [{ engine: "js" as const, outcome: "match" as const, span: span(0, 7), groups: [span(0, 4), span(5, 7), null], differs: false }] }], hovered: null } };
export const Predicted: Story = { args: { strips: strips({ ...settled, results: [{ engine: "js", status: "unconfirmed", tests: [{ matched: false }] }, { engine: "python", status: "unconfirmed", tests: [{ matched: true }] }] }), hovered: null } };
