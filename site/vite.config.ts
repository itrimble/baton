import path from 'path'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import site from './site.json'

/**
 * Fills the {{tokens}} in index.html from site.json, so the page title, social cards, canonical URL and
 * structured data come from the same place as the page. Unknown tokens fail the build instead of shipping.
 */
/** schema.org data for the page: a SoftwareApplication or VideoGame, with an Offer only once it can be bought. */
function jsonLd() {
  const s = site as typeof site & { status: string; schemaType: string }
  const data: Record<string, unknown> = {
    '@context': 'https://schema.org', '@type': s.schemaType || 'SoftwareApplication', name: s.name,
    url: s.siteUrl, image: `${s.siteUrl}og-image.png`, applicationCategory: s.category, operatingSystem: s.platform,
    description: s.description,
    publisher: { '@type': 'Organization', name: s.company, url: s.companyUrl },
  }
  if (s.status === 'available') data.offers = { '@type': 'Offer', price: s.price, priceCurrency: s.currency }
  return data
}

function siteTokens(): Plugin {
  const values: Record<string, string> = {
    name: site.name, tagline: site.tagline, metaTitle: site.metaTitle, description: site.description,
    shortDescription: site.shortDescription, category: site.category, platform: site.platform,
    siteUrl: site.siteUrl, price: site.price, currency: site.currency, priceLabel: site.priceLabel,
    company: site.company, companyUrl: site.companyUrl, guideHref: site.guideHref,
    jsonld: JSON.stringify(jsonLd()),
  }
  return {
    name: 'site-tokens',
    transformIndexHtml(html) {
      return html.replace(/\{\{(\w+)\}\}/g, (_m, key: string) => {
        if (!(key in values)) throw new Error(`index.html uses {{${key}}} but site.json has no such field`)
        return key === 'jsonld' ? values[key].replace(/</g, '\\u003c') : values[key].replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
      })
    },
  }
}

// base './' so dist/ works from any static host (GitHub Pages, a NAS, a subfolder).
export default defineConfig({
  base: './',
  plugins: [react(), siteTokens()],
  server: { port: 3000 },
  resolve: { alias: { '@': path.resolve(__dirname, './src') } },
})
