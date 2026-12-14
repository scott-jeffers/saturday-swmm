import { describe, expect, it } from 'vitest'
import { readProjectFileLocally } from './router'

const p = {
  inpName: 'model.inp',
  rainFiles: [{ name: 'rain.dat' }],
  projectFiles: { 'saturday-swmm-notes.json': new TextEncoder().encode('{"node:J1":{"text":"hi","updated":"x"}}') },
}
const q = (s = '') => new URLSearchParams(s)

describe('reading project files without starting the editor', () => {
  it('reads a saved project file', () => {
    const r = readProjectFileLocally(p, '/api/projects/files/saturday-swmm-notes.json', q('optional=true'))
    expect(r?.status).toBe(200)
    expect((r?.json as { content: string }).content).toContain('"hi"')
  })
  it('says an absent optional file does not exist, as the editor does', () => {
    const r = readProjectFileLocally({ ...p, projectFiles: {} }, '/api/projects/files/saturday-swmm-notes.json', q('optional=true'))
    expect(r?.json).toEqual({ filename: 'saturday-swmm-notes.json', content: '', exists: false })
  })
  it('leaves the model, rain files, missing required files and sub-paths to the editor', () => {
    expect(readProjectFileLocally(p, '/api/projects/files/model.inp', q())).toBeNull()
    expect(readProjectFileLocally(p, '/api/projects/files/RAIN.dat', q())).toBeNull()
    expect(readProjectFileLocally(p, '/api/projects/files/other.json', q())).toBeNull()
    expect(readProjectFileLocally(p, '/api/projects/files/rain.dat/span', q())).toBeNull()
    expect(readProjectFileLocally(p, '/api/projects/current', q())).toBeNull()
  })
})
