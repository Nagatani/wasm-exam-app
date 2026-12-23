import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

// The build ships Demitasse's wasm under /assets, and its license asks that
// LICENSE and THIRD-PARTY-LICENSES.txt go with it: copy both into the build
// at fixed paths (/licenses/demitasse-wasm/…).
function demitasseLicenses(): Plugin {
  const require = createRequire(import.meta.url)
  return {
    name: 'demitasse-licenses',
    apply: 'build',
    generateBundle() {
      for (const name of ['LICENSE', 'THIRD-PARTY-LICENSES.txt']) {
        this.emitFile({
          type: 'asset',
          fileName: `licenses/demitasse-wasm/${name.endsWith('.txt') ? name : `${name}.txt`}`,
          source: readFileSync(require.resolve(`demitasse-wasm/${name}`)),
        })
      }
    },
  }
}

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
    plugins: [react(), demitasseLicenses()],
    server: {
      headers: crossOriginIsolationHeaders,
      proxy: { '/runtimes': apiBase },
    },
    preview: { headers: crossOriginIsolationHeaders },
  }
})
