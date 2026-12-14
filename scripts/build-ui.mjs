// Builds each widget into its own self-contained HTML file: dist/ui/<name>/index.html.
// vite-plugin-singlefile inlines JS and CSS, so each file is a complete MCP resource.
import { rm } from "node:fs/promises";
import { build } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

const WIDGETS = ["analog", "dashboard", "custom"];

await rm("dist/ui", { recursive: true, force: true });

for (const name of WIDGETS) {
  await build({
    configFile: false,
    root: "ui",
    logLevel: "warn",
    plugins: [viteSingleFile()],
    build: {
      outDir: "../dist/ui",
      emptyOutDir: false,
      rollupOptions: { input: `ui/${name}/index.html` },
    },
  });
  console.log(`built dist/ui/${name}/index.html`);
}
