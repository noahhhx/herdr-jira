// herdr's theme() is typed Record<string, string>; gpui-kit's styles want
// `#${string}`. Narrow it once here, with the names Herdr documents
// (~/.config/herdr-app/AGENTS.md), so a typo is a compile error.

import type { Color } from "gpui-kit";
import { theme as herdrTheme } from "herdr";

// Every theme color name, as a runtime list so config can validate against it.
export const THEME_COLORS = [
  "background", "canvas", "chrome", "surface", "popover", "raised", "hover",
  "selected", "border", "input", "foreground", "muted", "dim", "accent",
  "accent_foreground", "solid", "solid_foreground", "selection", "working",
  "blocked", "done", "idle", "unknown",
  "ansi0", "ansi1", "ansi2", "ansi3", "ansi4", "ansi5", "ansi6", "ansi7",
  "ansi8", "ansi9", "ansi10", "ansi11", "ansi12", "ansi13", "ansi14", "ansi15",
] as const;
export type ThemeColor = (typeof THEME_COLORS)[number];

export const theme = () => herdrTheme() as Record<ThemeColor, Color>;
