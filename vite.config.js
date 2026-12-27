import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// The demo page (#96) is built apart, by vite.demo.config.js, so it's only in the finished site (npm run build). Without this,
// its address would show the app itself: with npm run dev, that's the one that uses the real data.
const NOT_HERE = 'The demo is only in the finished site. Run npm run build, then npm run preview, and open http://localhost:4173/demo/'
const demoPage = {
  name: 'demo-page',
  configureServer: (server) => { server.middlewares.use('/demo', (req, res) => res.writeHead(404, { 'content-type': 'text/plain' }).end(NOT_HERE)) },
  configurePreviewServer: (server) => { server.middlewares.use((req, res, next) => { if (req.url === '/demo') req.url = '/demo/'; next() }) },
}

// VITE_BASE lets the app live under a path (e.g. /call-schedule/) instead of its own subdomain.
export default defineConfig({
  base: process.env.VITE_BASE || '/',
  plugins: [react(), demoPage],
  optimizeDeps: { entries: ['index.html'] }, // or it gets the demo's code ready too, can't, and the first start is slow
})
