// herdr's theme() is typed Record<string, string>; gpui-kit's styles want
// `#${string}`. Narrow it once here, with the names Herdr documents
// (~/.config/herdr-app/AGENTS.md), so a typo is a compile error.

import type { Color } from "gpui-kit";
import { theme as herdrTheme } from "herdr";

type Ansi = `ansi${0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15}`;
export type ThemeColor =
  | "background" | "canvas" | "chrome" | "surface" | "popover" | "raised" | "hover"
  | "selected" | "border" | "input" | "foreground" | "muted" | "dim" | "accent"
  | "accent_foreground" | "solid" | "solid_foreground" | "selection" | "working"
  | "blocked" | "done" | "idle" | "unknown" | Ansi;

export const theme = () => herdrTheme() as Record<ThemeColor, Color>;
