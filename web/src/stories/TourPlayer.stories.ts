import type { StoryObj } from "@storybook/sveltekit";
import TourPlayer from "$lib/components/TourPlayer.svelte";
import { TOURS } from "$lib/tours";
import { store } from "./fixtures";

const tour = TOURS[0]!;
const last = tour.steps.length - 1;

export default { title: "Learn/TourPlayer", component: TourPlayer };
type Story = StoryObj<typeof TourPlayer>;

export const First: Story = { args: { tour, store: store(tour.steps[0]!.state), at: 0 } };
export const Tried: Story = { args: { tour, store: store(tour.steps[0]!.tryIt.state), at: 0 } };
export const Last: Story = { args: { tour, store: store(tour.steps[last]!.state), at: last } };
