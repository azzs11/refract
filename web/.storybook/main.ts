import type { StorybookConfig } from "@storybook/sveltekit";

export default {
  framework: "@storybook/sveltekit",
  stories: ["../src/stories/*.stories.ts"],
  staticDirs: ["../static"],
  core: { disableTelemetry: true, disableWhatsNewNotifications: true },
} satisfies StorybookConfig;
