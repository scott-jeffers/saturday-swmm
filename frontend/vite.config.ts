import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { execSync } from 'node:child_process'
import { readFileSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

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
