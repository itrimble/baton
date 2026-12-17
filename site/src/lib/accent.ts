// The one accent colour of the site, applied as CSS variables so every `brand-*` class follows it.
// Add a palette by copying the 300 and 400 steps of any Tailwind colour as "r g b".
export const ACCENTS: Record<string, { 300: string; 400: string }> = {
  emerald: { 300: '110 231 183', 400: '52 211 153' },
  teal: { 300: '94 234 212', 400: '45 212 191' },
  cyan: { 300: '103 232 249', 400: '34 211 238' },
  sky: { 300: '125 211 252', 400: '56 189 248' },
  violet: { 300: '196 181 253', 400: '167 139 250' },
  fuchsia: { 300: '240 171 252', 400: '232 121 249' },
  rose: { 300: '253 164 175', 400: '251 113 133' },
  orange: { 300: '253 186 116', 400: '251 146 60' },
  amber: { 300: '252 211 77', 400: '251 191 36' },
  lime: { 300: '190 242 100', 400: '163 230 53' },
}

export function applyAccent(name: string) {
  const a = ACCENTS[name] ?? ACCENTS.emerald
  const root = document.documentElement.style
  root.setProperty('--brand-300', a[300])
  root.setProperty('--brand-400', a[400])
}
