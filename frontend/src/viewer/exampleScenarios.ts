/** The online examples' scenarios, rebuilt from the base model and small edit lists. */

export type ScenarioIndex = { version: number; scenarios: { id: string; name: string; parent: string | null; inp: string }[] }
/** A model rebuilt from its parent and edits [start, end, lines] (scripts/build_viewer_scenarios.py). */
export function applyEdits(parent: string, edits: [number, number, string[]][]): string {
  const lines = parent.match(/[^\n]*\n|[^\n]+$/g) ?? []
  for (const [a, b, add] of [...edits].reverse()) lines.splice(a, b - a, ...add)
  return lines.join('')
}

/** An example's scenarios, as the project's scenario files: the tree, each model and the parent it was made from. */
export async function loadExampleScenarios(dir: string, baseText: string): Promise<{ files: Record<string, Uint8Array>; index: ScenarioIndex; texts: Map<string, string> } | null> {
  const base = `${import.meta.env.BASE_URL}examples/${dir}/`
  const [idx, patches] = await Promise.all([
    fetch(`${base}scenarios.json`).then((r) => (r.ok ? (r.json() as Promise<ScenarioIndex>) : null)),
    fetch(`${base}scenarios.patch.json`).then((r) => (r.ok ? (r.json() as Promise<Record<string, [number, number, string[]][]>>) : null)),
  ])
  if (!idx || !patches) return null
  const enc = new TextEncoder()
  const texts = new Map<string, string>([['base', baseText]])
  const files: Record<string, Uint8Array> = { 'scenarios.json': enc.encode(JSON.stringify({ version: idx.version, scenarios: idx.scenarios }, null, 2) + '\n') }
  for (const s of idx.scenarios) {
    if (!s.parent) continue
    const parent = texts.get(s.parent)
    if (parent === undefined || !patches[s.id]) return null
    const text = applyEdits(parent, patches[s.id]!)
    texts.set(s.id, text)
    const folder = s.inp.slice(0, s.inp.lastIndexOf('/') + 1)
    files[s.inp] = enc.encode(text)
    files[`${folder}.parent.inp`] = enc.encode(parent)
  }
  return { files, index: idx, texts }
}

