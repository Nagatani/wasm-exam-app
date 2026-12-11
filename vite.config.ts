import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// @wasmer/sdk needs SharedArrayBuffer (used for its Web Worker thread pool,
// even for single-threaded WASIX programs), which browsers only expose on
// cross-origin-isolated pages. These headers must also be set by whatever
// serves the production build (reverse proxy / static host), not just here.
const crossOriginIsolationHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  // Self-hosted runtimes (VITE_RUNTIMES_BASE_URL=/runtimes) are served by the
  // API server; in dev, proxy them there so they stay same-origin.
  const apiBase = loadEnv(mode, process.cwd(), 'VITE_').VITE_API_BASE_URL || 'http://localhost:4000'
  return {
    plugins: [react(), tailwindcss()],
    server: {
      headers: crossOriginIsolationHeaders,
      proxy: { '/runtimes': apiBase },
    },
    preview: { headers: crossOriginIsolationHeaders },
  }
})
