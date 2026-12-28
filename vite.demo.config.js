import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { calendarCode } from './tests/support/calendar.js'

// Builds the demo page (#96) into dist/demo, after the real app: npm run build does both. It's a separate build, so the
// real app's files have none of the demo's code, and the demo's app has the made-up address below and not the real one.
const at = (path) => fileURLToPath(new URL(path, import.meta.url))

// These come before Netlify's settings and anything in .env. No address that ends in .invalid can ever exist, so if a
// request got out of the page, it would go nowhere.
process.env.VITE_SUPABASE_URL = 'https://demo.invalid'
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'demo'
process.env.VITE_PRACTICE = '1'
process.env.VITE_DEMO = '1'

export default defineConfig({
  root: at('demo'),
  base: `${process.env.VITE_BASE || '/'}demo/`,
  publicDir: at('public'), // its own How to pictures
  build: { outDir: at('dist/demo'), emptyOutDir: true, target: 'es2022', chunkSizeWarningLimit: 1000 },
  plugins: [react(), {
    // The real calendar function for Phone calendar, as a function the page can call: (Deno, fetch) => ...
    name: 'calendar-function',
    resolveId: (id) => (id === 'virtual:calendar-function' ? `\0${id}` : null),
    load: async (id) => (id === '\0virtual:calendar-function' ? `export default (Deno, fetch) => {\n${await calendarCode()}\n}` : null),
  }],
})
