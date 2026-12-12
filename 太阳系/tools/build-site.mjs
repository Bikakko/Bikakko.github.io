/* ============================================================
   打包太阳系站点到 dist/

   产物是自包含的静态目录：JS 打成 bundle（压缩 + 代码分割），
   贴图/CSV 原样拷贝，solar.html 改写成 index.html。

   - 裸 specifier "three" 在打包时解析到 assets/vendor/three.module.min.js，
     产物里不再需要 importmap，也不会残留任何裸模块引用；
   - main.js 对 debug.js 的动态 import 保留为独立 chunk，
     ?debug=1 才下载解析，正常访问不付这部分体积；
   - vendor 目录不再拷贝（three 已内联进 bundle）。
   ============================================================ */
import { build } from "esbuild";
import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "dist");
const jsOut = join(out, "assets/solar");

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

/* ---------- JS：bundle + minify + splitting ---------- */
const result = await build({
  entryPoints: [join(root, "assets/solar/main.js")],
  outdir: jsOut,
  entryNames: "[name]",
  chunkNames: "chunks/[name]-[hash]",
  bundle: true,
  minify: true,
  splitting: true,
  format: "esm",
  target: ["es2022"],
  // 浏览器端走 solar.html 的 importmap，这里给打包器同等映射
  alias: { three: join(root, "assets/vendor/three.module.min.js") },
  legalComments: "none",
  metafile: true,
  logLevel: "warning",
});

/* ---------- 静态资源：原样拷贝 ---------- */
// 贴图已是压缩过的 JPEG，CSV 是数据表，都不再处理。
await cp(join(root, "assets/textures"), join(out, "assets/textures"), { recursive: true });
await cp(join(root, "assets/data"), join(out, "assets/data"), { recursive: true });
await cp(join(root, "CREDITS.md"), join(out, "CREDITS.md"));

/* ---------- HTML：去掉 importmap ---------- */
// 打包后 three 已内联进 bundle，importmap 留着只会误导浏览器。
let html = await readFile(join(root, "solar.html"), "utf8");
html = html.replace(/<script type="importmap">[\s\S]*?<\/script>\r?\n?/, "");
if (/type="importmap"/.test(html)) {
  throw new Error("importmap 未被移除，产物会与 bundle 冲突");
}
await writeFile(join(out, "index.html"), html);

/* ---------- 产物自检 ---------- */
// 任何残留的裸 specifier 都会让浏览器在运行时直接报模块解析错误。
async function* walk(dir) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else yield p;
  }
}
const offenders = [];
for await (const f of walk(jsOut)) {
  if (!f.endsWith(".js")) continue;
  const text = await readFile(f, "utf8");
  if (/from\s*["']three["']|import\s*["']three["']|require\(\s*["']three["']/.test(text)) {
    offenders.push(f);
  }
}
if (offenders.length) {
  throw new Error(`产物残留裸 specifier "three"：\n  ${offenders.join("\n  ")}`);
}

const kb = (n) => (n / 1024).toFixed(1) + " KB";
const js = Object.entries(result.metafile.outputs)
  .filter(([f]) => f.endsWith(".js"))
  .sort((a, b) => b[1].bytes - a[1].bytes);
const total = js.reduce((s, [, i]) => s + i.bytes, 0);
console.log(`built ${out}`);
console.log(`  JS ${kb(total)}（${js.length} 个文件）`);
for (const [f, i] of js) console.log(`    ${kb(i.bytes).padStart(9)}  ${f.replace(/\\/g, "/")}`);
