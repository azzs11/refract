import type { StoryObj } from "@storybook/sveltekit";
import EvidenceChip from "$lib/components/EvidenceChip.svelte";

export default { title: "Prism and beams/EvidenceChip", component: EvidenceChip };
type Story = StoryObj<typeof EvidenceChip>;

export const Proved: Story = { args: { evidence: { level: "proved", label: "Proved for all strings" } } };
export const ProvedOnce: Story = { args: { evidence: { level: "proved", label: "Proved, one construction", caveat: "The second construction does not cover this regex" } } };
export const Confirmed: Story = { args: { evidence: { level: "confirmed", label: "Confirmed live" } } };
export const Recorded: Story = { args: { evidence: { level: "recorded", label: "Recorded on JDK 25.0.5.1" } } };
export const Bounded: Story = { args: { evidence: { level: "bounded", label: "Checked up to length 8" } } };
export const Tested: Story = { args: { evidence: { level: "tested", label: "No difference in 3 strings" } } };
