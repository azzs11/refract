/** The keys that open the command palette, as this computer's keyboard names them. */
export const paletteKeys = (): string[] => (/Mac|iPhone|iPad/.test(navigator.platform) ? ["⌘", "K"] : ["Ctrl", "K"]);
