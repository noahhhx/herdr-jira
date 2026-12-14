// Bundle src/ into mods/jira/, the committed mod folder that installers copy
// and scripts/dev-load installs. Herdr's built-in modules are provided by the
// runtime, so they stay imports.
import { build } from "esbuild";
import { copyFileSync, mkdirSync } from "node:fs";

const out = "mods/jira";
const builtins = [
  "buffer", "console", "crypto", "fs/promises", "gpui", "gpui-base", "gpui-component",
  "gpui-fps", "gpui-kit", "gpui-shell", "herdr", "net", "os", "path", "process", "url",
  "websocket", "zlib",
];

mkdirSync(out, { recursive: true });
await build({
  entryPoints: ["src/main.ts"],
  outfile: `${out}/main.js`,
  bundle: true,
  format: "esm",
  target: "es2022",
  external: builtins,
  logLevel: "warning",
});
copyFileSync("src/mod.json", `${out}/mod.json`);
