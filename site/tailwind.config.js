/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: { brand: { 300: 'rgb(var(--brand-300) / <alpha-value>)', 400: 'rgb(var(--brand-400) / <alpha-value>)' } },
      fontFamily: { mono: ['"JetBrains Mono Variable"', 'ui-monospace', 'monospace'] },
    },
  },
}
