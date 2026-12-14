// The Jira mod. scripts/dev-load bundles this into dist/main.js and installs
// it as ~/.config/herdr-app/mods/jira.

import { View, div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { theme } from "./theme";

const VERSION = "0.1.0";

export default class Jira extends View {
  render() {
    const t = theme();
    return v_flex().id("jira").size_full().bg(t.surface).p(10).gap(4).text_size(13)
      .child(div().font_semibold().text_color(t.foreground).child("Jira"))
      .child(div().text_color(t.muted).child(`herdr-jira is loaded (v${VERSION}, TypeScript)`));
  }
}
