#!/usr/bin/env node
// Runs after `vite build` and `vite build --ssr`: renders the page to HTML and writes it into dist/index.html,
// so crawlers, link previews and no-JS visitors get the full page, not an empty <div id="root">.
// The build fails if the result looks wrong (too small, no <h1>) rather than shipping an empty shell.
import { readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const site = JSON.parse(readFileSync(resolve(root, 'site.json'), 'utf8'))
const ssrDir = resolve(root, 'dist-ssr')
const entry = ['entry-server.js', 'entry-server.mjs'].map((f) => resolve(ssrDir, f)).find(existsSync)
if (!entry) throw new Error('prerender: dist-ssr/entry-server.js missing; run `vite build --ssr src/entry-server.tsx --outDir dist-ssr` first')

const { render, palette: ACCENTS } = await import(pathToFileURL(entry).href)
const appHtml = render()
if (appHtml.length < 5000 || !appHtml.includes('<h1')) throw new Error(`prerender: output looks wrong (${appHtml.length} bytes)`)

const indexPath = resolve(root, 'dist/index.html')
let html = readFileSync(indexPath, 'utf8')
if (!html.includes('<div id="root"></div>')) throw new Error('prerender: dist/index.html has no empty #root to fill')
html = html.replace('<div id="root"></div>', `<div id="root">${appHtml}</div>`)

// The accent is applied by script after load; bake it into the HTML too so there is no colour flash.
const a = (ACCENTS[site.accent] ?? ACCENTS.emerald)
html = html.replace('</head>', `<style>:root{--brand-300:${a[300]};--brand-400:${a[400]}}</style></head>`)
writeFileSync(indexPath, html)
rmSync(ssrDir, { recursive: true, force: true })
console.log(`prerender: dist/index.html ${html.length} bytes (page ${appHtml.length})`)
