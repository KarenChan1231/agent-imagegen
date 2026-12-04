import { build } from 'esbuild'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { writeFile } from 'node:fs/promises'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
await build({
  entryPoints: [resolve(root, 'skills/artclaw-imagegen/web/app.js')],
  bundle: true, format: 'esm', target: ['chrome120'], minify: true,
  outfile: resolve(root, 'skills/artclaw-imagegen/assets/app.js'),
  define: { 'process.env.NODE_ENV': '"production"' },
  legalComments: 'eof',
})
const capsule = await build({
  entryPoints: [resolve(root, 'skills/artclaw-imagegen/web/capsule.js')],
  bundle: true, format: 'iife', target: ['chrome120'], minify: true, write: false,
  outfile: resolve(root, 'skills/artclaw-imagegen/assets/capsule.js'),
  define: { 'process.env.NODE_ENV': '"production"' }, legalComments: 'none',
})
const javascript = capsule.outputFiles.find(file => file.path.endsWith('.js')).text.replace(/<\/script/gi, '<\\/script')
const css = capsule.outputFiles.find(file => file.path.endsWith('.css')).text
await writeFile(resolve(root, 'skills/artclaw-imagegen/assets/capsule.html'), `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>ArtClaw 生图胶囊</title><style>${css}</style></head><body><div id="root"></div><script>${javascript}</script></body></html>`)
await build({
  entryPoints: [resolve(root, 'skills/artclaw-imagegen/scripts/mcp-entry.mjs')],
  bundle: true, platform: 'node', format: 'esm', target: 'node22', minify: true,
  outfile: resolve(root, 'skills/artclaw-imagegen/scripts/mcp-server.mjs'),
  banner: { js: "import { createRequire as artclawCreateRequire } from 'node:module'; const require = artclawCreateRequire(import.meta.url);" },
})
console.log('Built ArtClaw capsule and control strip')
