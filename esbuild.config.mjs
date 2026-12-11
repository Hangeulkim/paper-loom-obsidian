import esbuild from "esbuild";
import process from "process";
import { builtinModules, createRequire } from "node:module";
import { readFile, cp, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
const require = createRequire(import.meta.url);

const vendor = dirname(require.resolve("pdfjs-dist/package.json"));
await mkdir("resources",{recursive:true});
await esbuild.build({entryPoints:["src/loom/paper-download-main.ts"],bundle:true,platform:"node",format:"cjs",target:"es2022",external:["electron","@electron/remote",...builtinModules,...builtinModules.map(m=>`node:${m}`)],outfile:"resources/paper-download-main.cjs"});
for(const name of ["cmaps","standard_fonts","wasm","iccs"]) await cp(join(vendor,name),join("resources",name),{recursive:true});
const prod = process.argv[2] === "production";

const context = await esbuild.context({
  plugins: [{name:"pdf-worker-text", setup(build) {
    build.onResolve({filter:/\?text$/}, args=>({path:args.path.replace(/\?text$/,""),namespace:"worker-text"}));
    build.onLoad({filter:/.*/,namespace:"worker-text"},async args=>({contents:await readFile(require.resolve(args.path),"utf8"),loader:"text"}));
  }}],
  entryPoints: ["src/main.ts"],
  bundle: true,
  external: [
    "obsidian",
    "electron",
    "@electron/remote",
    ...builtinModules,
    ...builtinModules.map((m) => `node:${m}`),
  ],
  format: "cjs",
  target: "es2022",
  logLevel: "info",
  sourcemap: prod ? false : "inline",
  treeShaking: true,
  outfile: "main.js",
});

if (prod) {
  await context.rebuild();
  process.exit(0);
} else {
  await context.watch();
}
