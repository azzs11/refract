import type { StoryObj } from "@storybook/sveltekit";
import TourText from "$lib/components/TourText.svelte";
import { TOURS } from "$lib/tours";

const tour = TOURS[0]!;

export default { title: "Learn/TourText", component: TourText };
type Story = StoryObj<typeof TourText>;

export const First: Story = { args: { tour, at: 0 } };
export const Last: Story = { args: { tour, at: tour.steps.length - 1 } };
