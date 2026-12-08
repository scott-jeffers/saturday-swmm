/// <reference types="vite/client" />

declare module '*?raw' {
  const content: string
  export default content
}

/** App version from the repo VERSION file (injected by vite.config.ts). */
declare const __APP_VERSION__: string

/** Build details shown by the website viewer (injected by vite.config.ts). */
declare const __BUILD_INFO__: { commit: string | null; date: string; epaSwmm: string | null; pyodide: string | null }
