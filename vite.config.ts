import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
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

// @wasmer/sdk (0.11+) starts its thread workers itself, from files it finds by
// URL next to its own module (dist/browser-worker.js, pkg/wasmer_sdk_js.js,
// the wasm). Bundled, those would be emitted as single hashed assets whose
// own relative imports are broken, so the package is served as it is, under
// /assets (cached immutably, hence the version in the path) in the build and
// by the dev server alike. The C workers import() it from __WASMER_SDK_URL__
// (src/runner/wasmerSdk.ts). Its LICENSE goes with it, as it asks.
function wasmerSdk(): Plugin {
  const root = path.resolve(import.meta.dirname, 'node_modules/@wasmer/sdk')
  const { version } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as { version: string }
  const base = `assets/wasmer-sdk-${version}`
  const types: Record<string, string> = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm' }
  const files = new Map<string, string>([[`${base}/LICENSE.txt`, path.join(root, 'LICENSE')]])
  for (const dir of ['dist', 'pkg']) {
    for (const entry of readdirSync(path.join(root, dir), { recursive: true, encoding: 'utf8' })) {
      if (path.extname(entry) in types) files.set(`${base}/${dir}/${entry.split(path.sep).join('/')}`, path.join(root, dir, entry))
    }
  }
  return {
    name: 'wasmer-sdk',
    config: () => ({ define: { __WASMER_SDK_URL__: JSON.stringify(`/${base}/dist/index.js`) } }),
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const file = files.get((req.url ?? '').split('?')[0].slice(1))
        if (!file) return next()
        res.setHeader('Content-Type', types[path.extname(file)] ?? 'text/plain')
        for (const [name, value] of Object.entries(crossOriginIsolationHeaders)) res.setHeader(name, value)
        res.end(readFileSync(file))
      })
    },
    generateBundle() {
      for (const [fileName, file] of files) this.emitFile({ type: 'asset', fileName, source: readFileSync(file) })
    },
  }
}

// Tells the server whether this build loads the runtimes from it, so that it
// keeps them complete (server/src/lib/runtimes.ts).
function runtimesMarker(selfHosted: boolean): Plugin {
  return {
    name: 'runtimes-marker',
    apply: 'build',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'runtimes.json', source: JSON.stringify({ selfHosted }) })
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
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  const apiBase = env.VITE_API_BASE_URL || 'http://localhost:4000'
  return {
    plugins: [react(), demitasseLicenses(), wasmerSdk(), runtimesMarker(env.VITE_RUNTIMES_BASE_URL === '/runtimes')],
    server: {
      headers: crossOriginIsolationHeaders,
      proxy: { '/runtimes': apiBase },
    },
    preview: { headers: crossOriginIsolationHeaders },
    // The bundled packages' licenses, linked from the settings page.
    build: { license: { fileName: 'licenses/third-party.txt' } },
  }
})
