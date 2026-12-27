import esbuild from "esbuild";

// BRAT only downloads main.js, manifest.json and styles.css, so the typeface is embedded in styles.css.
const shared = { bundle: true, minify: true, target: "es2020" };
await esbuild.build({
  ...shared,
  entryPoints: ["src/main.ts"],
  external: ["obsidian"],
  format: "cjs",
  jsx: "automatic",
  jsxImportSource: "preact",
  outfile: "main.js",
});
await esbuild.build({ ...shared, entryPoints: ["src/style.css"], target: "chrome100", loader: { ".woff2": "dataurl" }, outfile: "styles.css" });
