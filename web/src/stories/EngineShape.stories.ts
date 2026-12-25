import type { StoryObj } from "@storybook/sveltekit";
import EngineShape from "$lib/components/EngineShape.svelte";
import { engine } from "$lib/engines";

export default { title: "Prism and beams/EngineShape", component: EngineShape };
type Story = StoryObj<typeof EngineShape>;

export const JavaScript: Story = { args: { engine: engine("js"), size: 40 } };
export const Python: Story = { args: { engine: engine("python"), size: 40 } };
export const Go: Story = { args: { engine: engine("go"), size: 40 } };
export const Java: Story = { args: { engine: engine("java"), size: 40 } };
export const Pcre2: Story = { args: { engine: engine("pcre2"), size: 40 } };
export const Rust: Story = { args: { engine: engine("rust"), size: 40 } };
export const Ruby: Story = { args: { engine: engine("ruby"), size: 40 } };
export const DotNet: Story = { args: { engine: engine("dotnet"), size: 40 } };
