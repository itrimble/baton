import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { resolve, sep } from 'node:path'

const dir = resolve('dist')
const read = name => readFileSync(resolve(dir, name))
const site = JSON.parse(readFileSync('site.json'))
const page = read('index.html').toString()
assert.equal(page.match(/<h1[\s>]/g)?.length, 1)
assert.ok(page.includes('<link rel="canonical" href="' + site.siteUrl + '"'))
assert.ok(page.includes('id="install"') && page.includes('id="workflow"') && page.includes('id="results"'))
assert.ok(!page.includes('{{') && !page.includes('%%DATA%%'))
const ld = JSON.parse(page.match(/<script type="application\/ld\+json">(.+?)<\/script>/s)[1])
assert.equal(ld.url, site.siteUrl)
assert.equal(ld.offers.price, '0')
assert.equal(ld['@type'], 'SoftwareApplication')
assert.ok(read('sitemap.xml').includes(site.siteUrl))
for (const [,key,target] of page.matchAll(/\s(src|poster|href)="([^"]+)"/g)) {
  if (target.startsWith('#')) {
    assert.ok(page.includes('id="' + target.slice(1) + '"'), target)
  } else if (/^(https?:|mailto:)/.test(target)) {
    assert.ok(key === 'href', 'Remote resource ' + target)
  } else {
    const path = resolve(dir, target)
    assert.ok(path.startsWith(dir + sep) && statSync(path).size > 0, target)
  }
}
const og = read('og-image.png')
assert.ok(og.readUInt32BE(16) === 1200 && og.readUInt32BE(20) === 630)
const digest = createHash('sha256').update(read('baton.pyz')).digest('hex')
assert.equal(read('baton.pyz.sha256').toString(), digest + '  baton.pyz\n')
let bytes = 0
for (const filename of readdirSync('dist/media')) {
  const size = statSync('dist/media/' + filename).size
  bytes += size
  assert.ok(size < 3 * 1024 * 1024, filename)
}
assert.ok(bytes < 15 * 1024 * 1024)
for (const sample of readdirSync('dist/replay')) {
  assert.ok(page.includes('./replay/' + sample))
  assert.ok(read('replay/' + sample).includes('id="receipt"'))
}
console.log('Prerendered copy, links, social card, media, replays and download digest verified.')
