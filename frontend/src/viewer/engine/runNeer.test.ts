import { describe, expect, it, vi } from 'vitest'

vi.mock('../store', () => ({ addRunResult: vi.fn(), getProject: vi.fn() }))
vi.mock('../py/backend', () => ({ backendStarted: () => false, callBackend: vi.fn() }))
vi.mock('../projectZip', () => ({ projectFolderFiles: () => [] }))
vi.mock('../meshFile', () => ({ ensureMesh: vi.fn(), meshPlace: () => null }))
vi.mock('./run', () => ({ browserRunState: () => ({ status: 'idle' }), runInput: vi.fn(), set: vi.fn() }))

const { neerPackage } = await import('./runNeer')

const INP = `[TITLE]
x
[RAINGAGES]
RG1 INTENSITY 0:05 1.0 FILE "storms/100yr.dat" RG1 IN
RG2 INTENSITY 0:05 1.0 FILE ..\\shared\\rain.dat RG2 IN
[TIMESERIES]
TS1 FILE C:\\data\\inflow.dat
[2D_MESH_FILE]
FILE mesh.2dm
`

describe('neerPackage', () => {
  it('puts the model at the top as model.inp with every file it reads', () => {
    const folder = new Map<string, Uint8Array | string>([
      ['scenarios/a/storms/100yr.dat', 'rain'],
      ['scenarios/shared/rain.dat', 'r2'],
      ['scenarios/a/mesh.2dm', 'mesh'],
    ])
    const { files, missing } = neerPackage(INP, 'scenarios/a/model.inp', folder, [{ name: 'inflow.dat', text: 'q' }])
    const by = Object.fromEntries(files.map((f) => [f.path, f.data]))
    expect(missing).toEqual([])
    expect(by['storms/100yr.dat']).toBe('rain')
    expect(by['mesh.2dm']).toBe('mesh')
    // Climbing out of the folder or absolute: moved to the top and the model points there.
    expect(by['rain.dat']).toBe('r2')
    expect(by['inflow.dat']).toBe('q')
    const inp = by['model.inp'] as string
    expect(inp).toContain('FILE "rain.dat" RG2')
    expect(inp).toContain('TS1 FILE "inflow.dat"')
    expect(inp).toContain('FILE "storms/100yr.dat"')
  })

  it('lists what the model reads but this browser lacks', () => {
    const { missing } = neerPackage(INP, 'model.inp', new Map())
    expect(missing).toEqual(['storms/100yr.dat', '..\\shared\\rain.dat', 'C:\\data\\inflow.dat', 'mesh.2dm'])
  })
})
