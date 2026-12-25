import type { StoryObj } from "@storybook/sveltekit";
import InputColumn from "$lib/components/InputColumn.svelte";
import { nothing, state } from "./fixtures";

export default { title: "Input/InputColumn", component: InputColumn };
type Story = StoryObj<typeof InputColumn>;

export const AnExample: Story = { args: { bench: state(), dispatch: nothing, diagnostic: null, onrun: nothing } };
export const OwnRegex: Story = { args: { bench: state({ regex: "(a|b)+", flavour: "python", flags: "i", tests: ["ab", "", "a\tb"] }), dispatch: nothing, diagnostic: null, onrun: nothing } };
export const Empty: Story = { args: { bench: state({ regex: "", tests: [] }), dispatch: nothing, diagnostic: null, onrun: nothing } };
export const Rejected: Story = { args: { bench: state({ regex: "a(b" }), dispatch: nothing, diagnostic: { message: "Unterminated group", start: 1, end: 2, unsupported: false }, onrun: nothing } };
export const NotAnalysed: Story = { args: { bench: state({ regex: "\\X", flavour: "java" }), dispatch: nothing, diagnostic: { message: "\\X is not analysed yet", start: 0, end: 2, unsupported: true }, onrun: nothing } };
