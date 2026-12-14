// Bundle src/ into dist/, the folder scripts/dev-load installs as the mod.
// Herdr's built-in modules are provided by the runtime, so they stay imports.
import { build } from "esbuild";
import { copyFileSync, mkdirSync } from "node:fs";

const builtins = [
  "buffer", "console", "crypto", "fs/promises", "gpui", "gpui-base", "gpui-component",
  "gpui-fps", "gpui-kit", "gpui-shell", "herdr", "net", "os", "path", "process", "url",
  "websocket", "zlib",
];

mkdirSync("dist", { recursive: true });
await build({
  entryPoints: ["src/main.ts"],
  outfile: "dist/main.js",
  bundle: true,
  format: "esm",
  target: "es2022",
  external: builtins,
  logLevel: "warning",
});
copyFileSync("src/mod.json", "dist/mod.json");
