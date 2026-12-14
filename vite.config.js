import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// VITE_BASE lets the app live under a path (e.g. /call-schedule/) instead of its own subdomain.
export default defineConfig({
  base: process.env.VITE_BASE || '/',
  plugins: [react()],
})
