/**
 * Runs EPANET 2.3 (compiled to WebAssembly, see tools/wasm/build-epanet-wasm.sh)
 * on an in-memory file system. Used by the worker in the browser and by tests in Node.
 */
import { ConsoleStdout, File, OpenFile, PreopenDirectory, WASI } from '@bjorn3/browser_wasi_shim'

export type EpanetRun = { exitCode: number; rptText: string; outBuf: ArrayBuffer | null; console: string; seconds: number }

export async function runEpanetModule(mod: WebAssembly.Module, inpText: string): Promise<EpanetRun> {
  const enc = new TextEncoder()
  const dec = new TextDecoder()
  const root = new Map<string, File>([['model.inp', new File(enc.encode(inpText))]])
  let con = ''
  const stdout = new ConsoleStdout((b: Uint8Array) => {
    con = (con + dec.decode(b, { stream: true })).slice(-4000)
  })
  const fds = [new OpenFile(new File([])), stdout, ConsoleStdout.lineBuffered(() => {}), new PreopenDirectory('.', root)]
  const wasi = new WASI(['epanet', 'model.inp', 'model.rpt', 'model.out'], [], fds, { debug: false })
  const inst = await WebAssembly.instantiate(mod, { wasi_snapshot_preview1: wasi.wasiImport })
  const t0 = performance.now()
  const exitCode = wasi.start(inst as unknown as { exports: { memory: WebAssembly.Memory; _start: () => unknown } })
  const seconds = (performance.now() - t0) / 1000
  const rpt = root.get('model.rpt')
  const out = root.get('model.out')
  return {
    exitCode,
    rptText: rpt ? dec.decode(rpt.data) : '',
    outBuf: out && out.data.byteLength ? out.data.slice().buffer : null,
    console: con.replace(/\r/g, '\n'),
    seconds,
  }
}

export type MsxRun = { exitCode: number; rptText: string; outBuf: ArrayBuffer | null; console: string; seconds: number }

/** EPANET-MSX (tools/wasm/build-epanetmsx-wasm.sh): multi-species quality from a .inp and a .msx. */
export async function runMsxModule(mod: WebAssembly.Module, inpText: string, msxText: string): Promise<MsxRun> {
  const enc = new TextEncoder()
  const dec = new TextDecoder()
  const root = new Map<string, File>([
    ['model.inp', new File(enc.encode(inpText))],
    ['model.msx', new File(enc.encode(msxText))],
  ])
  let con = ''
  const stdout = new ConsoleStdout((b: Uint8Array) => {
    con = (con + dec.decode(b, { stream: true })).slice(-4000)
  })
  const fds = [new OpenFile(new File([])), stdout, ConsoleStdout.lineBuffered(() => {}), new PreopenDirectory('.', root)]
  const wasi = new WASI(['runepanetmsx', 'model.inp', 'model.msx', 'model.rpt', 'model.msxout'], [], fds, { debug: false })
  const inst = await WebAssembly.instantiate(mod, { wasi_snapshot_preview1: wasi.wasiImport })
  const t0 = performance.now()
  const exitCode = wasi.start(inst as unknown as { exports: { memory: WebAssembly.Memory; _start: () => unknown } })
  const rpt = root.get('model.rpt')
  const out = root.get('model.msxout')
  return { exitCode, rptText: rpt ? dec.decode(rpt.data) : '', outBuf: out && out.data.byteLength ? out.data.slice().buffer : null, console: con.replace(/\r/g, '\n'), seconds: (performance.now() - t0) / 1000 }
}

/** The engine's own error line ("... EPANET failed with Error 200: ...", or MSX's "... Cannot read ...") or the report's errors. */
export function runError(r: EpanetRun): string {
  const failed = /EPANET failed with (.+)/.exec(r.console)?.[1] ?? /\.\.\. ((?:Cannot|EPANET-MSX runtime).+)/.exec(r.console)?.[1]
  const rows = r.rptText.split(/\r?\n/).map((l) => l.trim())
  const lines: string[] = []
  rows.forEach((l, i) => {
    if (!/^Error \d+/i.test(l)) return
    // MSX names the line it couldn't read on the next row.
    lines.push(/ at line \d+/.test(l) && rows[i + 1] ? `${l} ${rows[i + 1]}` : l)
  })
  return [...new Set([...(failed ? [failed.trim()] : []), ...lines])].slice(0, 8).join('\n')
}
