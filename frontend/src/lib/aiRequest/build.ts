/**
 * What an AI hands back with a project it built from a request: ai-build.json
 * (ai-kit/PROJECT-FORMAT.md), and the person's review of it, kept beside it as
 * ai-review.json and copied back to the AI as text.
 */
export const BUILD_FILE = 'ai-build.json'
export const REVIEW_FILE = 'ai-review.json'

export type BuildStatus = 'found' | 'estimated' | 'missing' | 'skipped'
export type BuildLayer = { id: string; label: string; status: BuildStatus; count?: number; estimated?: number; source?: string; url?: string; note?: string; gisLayer?: string }
export type AiBuild = { stage: 'layers' | 'model'; name: string; layers: BuildLayer[]; questions: { id: string; text: string }[]; assumptions: string[]; notes: string }

export type Verdict = 'ok' | 'fix'
export type AiReview = { layers: Record<string, { verdict?: Verdict; note?: string }>; answers: Record<string, string>; comments: string }

const str = (v: unknown, max = 2000) => (typeof v === 'string' ? v.slice(0, max) : undefined)
const count = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : undefined)
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v.slice(0, 200) : [])
const STATUSES: BuildStatus[] = ['found', 'estimated', 'missing', 'skipped']

/** Written by an AI, so every field is checked. Null when it isn't a build file at all. */
export function readBuild(text: string): AiBuild | null {
  let j: Record<string, unknown>
  try {
    j = JSON.parse(text) as Record<string, unknown>
  } catch {
    return null
  }
  if (!j || typeof j !== 'object' || !Array.isArray(j.layers)) return null
  const seen = new Set<string>()
  const layers: BuildLayer[] = []
  for (const raw of list(j.layers)) {
    const l = raw as Record<string, unknown> | null
    const id = str(l?.id, 60)
    if (!l || !id || seen.has(id)) continue
    seen.add(id)
    const url = str(l.url)
    layers.push({
      id,
      label: str(l.label, 80) || id,
      // A status we don't know is shown as missing, never as found.
      status: STATUSES.find((s) => s === l.status) ?? 'missing',
      count: count(l.count),
      estimated: count(l.estimated),
      source: str(l.source),
      url: url && /^https?:\/\//i.test(url) ? url : undefined,
      note: str(l.note),
      gisLayer: str(l.gis_layer, 120),
    })
  }
  return {
    stage: j.stage === 'model' ? 'model' : 'layers',
    name: str(j.name, 120) ?? '',
    layers,
    questions: list(j.questions).flatMap((q, i) => {
      const o = q as Record<string, unknown> | string | null
      const t = typeof o === 'string' ? o : str(o?.text)
      return t ? [{ id: (typeof o === 'object' && str(o?.id, 60)) || `q${i + 1}`, text: t }] : []
    }),
    assumptions: list(j.assumptions).flatMap((a) => str(a) ?? []),
    notes: str(j.notes) ?? '',
  }
}

export const emptyReview = (): AiReview => ({ layers: {}, answers: {}, comments: '' })

export function readReview(text: string | null): AiReview {
  const out = emptyReview()
  if (!text) return out
  try {
    const j = JSON.parse(text) as Partial<AiReview>
    for (const [k, v] of Object.entries(j.layers ?? {})) out.layers[k] = { verdict: v?.verdict === 'ok' || v?.verdict === 'fix' ? v.verdict : undefined, note: str(v?.note) }
    for (const [k, v] of Object.entries(j.answers ?? {})) if (typeof v === 'string') out.answers[k] = v
    out.comments = str(j.comments) ?? ''
  } catch {
    /* a damaged review starts again */
  }
  return out
}

/** Layers the person is asked to look at. */
export const reviewable = (b: AiBuild) => b.layers.filter((l) => l.status !== 'skipped')

export function reviewProgress(b: AiBuild, r: AiReview): { done: number; total: number; fixes: number } {
  const ls = reviewable(b)
  return { done: ls.filter((l) => r.layers[l.id]?.verdict).length, total: ls.length, fixes: ls.filter((l) => r.layers[l.id]?.verdict === 'fix').length }
}

/** The review as text to paste back to the AI. */
export function reviewText(b: AiBuild, r: AiReview): string {
  const { done, total, fixes } = reviewProgress(b, r)
  const what = b.stage === 'layers' ? 'layers' : 'model'
  const L = [`Here is my review of the ${what}${b.name ? ` for ${b.name}` : ''}.`, '']
  for (const l of reviewable(b)) {
    const v = r.layers[l.id]
    const note = v?.note?.trim()
    L.push(`- ${l.label} (\`${l.id}\`): ${v?.verdict === 'ok' ? (l.status === 'missing' ? 'go without it' : 'looks right') : v?.verdict === 'fix' ? 'needs a fix' : 'not checked yet'}${note ? `. ${note}` : ''}`)
  }
  if (b.questions.length) {
    L.push('', 'Your questions:')
    for (const q of b.questions) L.push(`- ${q.text} ${r.answers[q.id]?.trim() ? `Answer: ${r.answers[q.id]!.trim()}` : 'Answer: I don’t know yet.'}`)
  }
  if (r.comments.trim()) L.push('', r.comments.trim())
  L.push('')
  if (done < total) L.push('I haven’t checked every layer yet, so please don’t go further than the fixes above.')
  else if (fixes) L.push(b.stage === 'layers' ? 'Please fix those and send me the layers again before building the model.' : 'Please fix those and send me the model again.')
  else L.push(b.stage === 'layers' ? 'Everything looks right. Go ahead and build the model.' : 'Everything looks right. No changes needed.')
  return L.join('\n') + '\n'
}
