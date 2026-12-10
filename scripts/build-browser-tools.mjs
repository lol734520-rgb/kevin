import {cp, copyFile, mkdir} from "node:fs/promises";
import {build} from "esbuild";

await mkdir("docs/tools", {recursive: true});
const options = {
  outdir: "docs/tools",
  bundle: true,
  format: "esm",
  minify: true,
  target: "es2022",
};
await build({...options, entryPoints: ["scripts/markdown.js"]});
await build({...options, entryPoints: ["scripts/document-reader.js", "scripts/document-export.js",
  "scripts/document-preview.js", "scripts/document-images.js"], splitting: true});
const pdf = "node_modules/pdfjs-dist/";
await copyFile(pdf + "legacy/build/pdf.worker.mjs", "docs/tools/pdf.worker.mjs");
for (const name of ["cmaps", "standard_fonts", "wasm"]) {
  await cp(pdf + name, "docs/tools/" + name, {recursive: true});
}
