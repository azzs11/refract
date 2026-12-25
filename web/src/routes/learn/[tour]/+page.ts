import { error } from "@sveltejs/kit";
import { TOURS } from "$lib/tours";

export const entries = () => TOURS.map((t) => ({ tour: t.id }));

export function load({ params }) {
  const tour = TOURS.find((t) => t.id === params.tour);
  if (!tour) error(404, "There is no such tour");
  return { tour };
}
