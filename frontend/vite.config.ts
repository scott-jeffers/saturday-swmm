import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import { execSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'

/**
 * The example models' .inp / .rpt / .out files, gzipped beside the originals
 * (name.inp.gz): the website serves them as plain files, so this cuts what an
 * example downloads (Philadelphia citywide: 27 MB of them down to ~10 MB).
 * The viewer asks for the .gz first (viewer/examples.ts).
 */
function gzipExampleFiles(dir: string) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) gzipExampleFiles(p)
    else if (/\.(inp|rpt|out)$/i.test(e.name)) writeFileSync(`${p}.gz`, gzipSync(readFileSync(p)))
  }
}

/**
 * Each 2D example's mesh file (the .2dm its .inp names under [2D_MESH_FILE]), gzipped
 * beside the example's .inp as <name>.2dm.gz. Taken from the desktop examples
 * (../examples/<Folder>/<name>.2dm) at build time so the repo keeps one copy. The
 * viewer fetches it only when a tool edits the mesh, such as 2D roughness from land cover.
 */
function exampleMeshFiles(dir: string) {
  const desktop = fileURLToPath(new URL('../examples', import.meta.url))
  const folders = existsSync(desktop) ? readdirSync(desktop, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => join(desktop, e.name)) : []
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name)
      if (e.isDirectory()) walk(p)
      else if (/\.inp$/i.test(e.name)) {
        const text = readFileSync(p, 'utf8')
        const sec = /^\s*\[2D_MESH_FILE\][^\n]*\n((?:[^[][^\n]*\n?)*)/im.exec(text)?.[1] ?? ''
        const ref = /^\s*FILE\s+"?([^"\r\n;]+?)"?\s*(?:;.*)?$/im.exec(sec)?.[1]?.trim()
        const name = ref?.split(/[\\/]/).pop()
        if (!name) continue
        const src = folders.map((f) => join(f, name)).find((f) => existsSync(f))
        if (src) writeFileSync(join(d, `${name}.gz`), gzipSync(readFileSync(src)))
      }
    }
  }
  walk(dir)
}

// Single source of truth for the app version: the repo-level VERSION file.
const APP_VERSION = readFileSync(fileURLToPath(new URL('../VERSION', import.meta.url)), 'utf8').trim()

// The website viewer deploys from every push to main, between releases, so it
// also shows the commit it was built from and the engine versions it runs.
function buildInfo() {
  const read = (rel: string) => {
    try {
      return readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')
    } catch {
      return ''
    }
  }
  let commit = process.env.GITHUB_SHA ?? ''
  if (!commit) {
    try {
      commit = execSync('git rev-parse HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
    } catch {
      commit = ''
    }
  }
  let pyodide: string | null = null
  try {
    pyodide = (JSON.parse(read('./public/pyodide/manifest.json')) as { pyodide?: string }).pyodide ?? null
  } catch {
    pyodide = null
  }
  return {
    commit: commit.slice(0, 7) || null,
    date: new Date().toISOString().slice(0, 10),
    epaSwmm: read('../tools/wasm/build-swmm-wasm.sh').match(/--branch v([0-9.]+)/)?.[1] ?? null,
    pyodide,
  }
}

export default defineConfig(({ mode }) => ({
  // Saturday-SWMM Online (the 'viewer' build) is published at saturday-swmm.com/app/
  base: mode === 'viewer' ? '/app/' : '/',
  plugins: [
    react(),
    tailwindcss(),
    mode === 'viewer' && {
      name: 'online-title',
      transformIndexHtml: (html: string) => html.replace('<title>Saturday-SWMM</title>', '<title>Saturday-SWMM Online</title>'),
    },
    mode === 'viewer' && {
      name: 'gzip-example-files',
      apply: 'build' as const,
      closeBundle() {
        gzipExampleFiles(fileURLToPath(new URL('./dist-viewer/examples', import.meta.url)))
        exampleMeshFiles(fileURLToPath(new URL('./dist-viewer/examples', import.meta.url)))
      },
    },
    // Saturday-SWMM Online as an installable app (service worker + manifest). New
    // versions wait for a quiet moment or the Update button (lib/pwa.ts).
    mode === 'viewer' &&
      VitePWA({
        registerType: 'prompt',
        injectRegister: false,
        includeAssets: ['favicon.svg', 'favicon-32.png', 'apple-touch-icon.png'],
        manifest: {
          name: 'Saturday-SWMM',
          short_name: 'Saturday-SWMM',
          description: 'Open, edit and run SWMM models on a map. Runs in your browser and never uploads your files.',
          theme_color: '#18252D',
          background_color: '#F5F6F4',
          display: 'standalone',
          start_url: '/app/',
          scope: '/app/',
          id: '/app/',
          icons: [
            { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
            { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
            { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
          // The installed app opens SWMM models and saved projects from the computer.
          file_handlers: [
            {
              action: '/app/',
              accept: {
                'application/x-swmm-inp': ['.inp'],
                'application/zip': ['.zip'],
              },
            },
          ],
          // Opening another model reuses the open window.
          launch_handler: { client_mode: ['focus-existing', 'auto'] },
          categories: ['productivity', 'utilities', 'education'],
        } as Record<string, unknown>,
        workbox: {
          // When the person presses Update, the new version takes over the open window.
          clientsClaim: true,
          // The app and both engines (about 12 MB) are kept for offline use. The code
          // editor's language workers are cached the first time the editor opens.
          globPatterns: ['index.html', '*.{svg,png,ico}', 'assets/**/*.{js,css,wasm,ttf,woff2}', 'examples/thumbs/*.svg'],
          // The EPANET viewer's engine and page load only when someone opens it.
          globIgnores: ['**/*.worker-*.js', '**/editor.api-*.js', '**/toggleHighContrast-*', '**/epanet-*.wasm', '**/epanetmsx-*.wasm', '**/EpanetPage-*.js', '**/Mission-*.js', '**/Mission-*.css', '**/Downingtown-*.js', '**/Gwinnett-*.js'],
          maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
          navigateFallback: 'index.html',
          runtimeCaching: [
            {
              // Hashed build files never change: whatever wasn't kept up front is kept once used.
              urlPattern: ({ url, sameOrigin }) => sameOrigin && url.pathname.startsWith('/app/assets/'),
              handler: 'CacheFirst',
              options: { cacheName: 'ss-assets', expiration: { maxEntries: 200 } },
            },
            {
              // Examples, the model library, the CRS list and sounds keep their names between
              // versions: fetch fresh when online, and use the last copy offline.
              urlPattern: ({ url, sameOrigin }) =>
                sameOrigin && /^\/app\/(examples|library|swmm-cat|audio|pyodide)\/|^\/app\/crs-epsg\.json$/.test(url.pathname),
              handler: 'NetworkFirst',
              options: { cacheName: 'ss-data', networkTimeoutSeconds: 20, expiration: { maxEntries: 400 } },
            },
            {
              // The in-browser Python (Pyodide) comes from jsDelivr under a versioned path.
              urlPattern: ({ url }) => url.hostname === 'cdn.jsdelivr.net' && url.pathname.includes('/pyodide/'),
              handler: 'CacheFirst',
              options: { cacheName: 'ss-pyodide', expiration: { maxEntries: 120 } },
            },
          ],
        },
      }),
    // The viewer's example data (public/examples) and its in-browser Python
    // backend (public/pyodide) are only for the website.
    mode !== 'viewer' && {
      name: 'drop-viewer-only-files',
      apply: 'build' as const,
      closeBundle() {
        for (const dir of ['examples', 'pyodide'])
          rmSync(fileURLToPath(new URL(`./dist/${dir}`, import.meta.url)), { recursive: true, force: true })
      },
    },
  ],
  define: {
    __APP_VERSION__: JSON.stringify(APP_VERSION),
    __BUILD_INFO__: JSON.stringify(buildInfo()),
  },
  worker: { format: 'es' as const },
  build: {
    outDir: mode === 'viewer' ? 'dist-viewer' : 'dist',
    target: 'es2022',
    chunkSizeWarningLimit: 3000, // main chunk = MapLibre + three.js for the map; other pages are lazy
  },
  optimizeDeps: {
    include: ['maplibre-gl'],
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
  server: {
    port: 5280,
    strictPort: true,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
      },
    },
  },
}))
