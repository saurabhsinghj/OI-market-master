import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// `npm run dev` proxies to the Python backend (default port 8000).
const target = process.env.BACKEND ?? 'http://127.0.0.1:8000'

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': target,
      '/login': target,
      '/callback': target,
      '/ws': { target: target.replace(/^http/, 'ws'), ws: true },
    },
  },
})
