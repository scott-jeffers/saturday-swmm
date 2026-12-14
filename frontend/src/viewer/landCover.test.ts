import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import proj4 from 'proj4'
import { writeArrayBuffer } from 'geotiff'
import { getProject, loadForTest } from './store'
import { applyLandCover, landCoverSummary, undoLandCover } from './siteData'
import { meshFileRef, meshPlace, parseMesh, resolveRef, writeMannings } from './meshFile'

const SAMPLE = readFileSync(new URL('../../../examples/sample.inp', import.meta.url), 'utf8')
const PA_SOUTH = '+proj=lcc +lat_0=39.3333333333333 +lon_0=-77.75 +lat_1=40.9666666666667 +lat_2=39.9333333333333 +x_0=600000 +y_0=0 +datum=NAD83 +units=us-ft +no_defs +type=crs'
const ALB = '+proj=aea +lat_0=23 +lon_0=-96 +lat_1=29.5 +lat_2=45.5 +x_0=0 +y_0=0 +datum=NAD83 +units=m +no_defs'
const dec = new TextDecoder()

/** Two squares side by side (four cells), west at x 2689000-2690000, east 2691000-2692000. */
const MESH = `;; OpenSWMM 2D Mesh File
[2D_VERTICES]
;; X Y Z
2689000 236000 100
2690000 236000 100
2690000 237000 100
2689000 237000 100
2691000 236000 100
2692000 236000 100
2692000 237000 100
2691000 237000 100

[2D_TRIANGLES]
;; V1 V2 V3 MANNINGS_N
0 1 2 0.030
0 2 3 0.030 ; a note
4 5 6 0.030
4 6 7 0.030

[2D_VERTEX_NODE_MAP]
`

/** NLCD land cover in Albers: deciduous forest (41) west of x, high-intensity developed (24) east. */
function landCover(splitX: number) {
  const xs: number[] = [], ys: number[] = []
  for (const [x, y] of [[2688000, 235000], [2693000, 238000]]) {
    const [ax, ay] = proj4(PA_SOUTH, ALB, [x!, y!])
    xs.push(ax!); ys.push(ay!)
  }
  const x0 = Math.floor(Math.min(...xs) / 30) * 30 - 300, y1 = Math.ceil(Math.max(...ys) / 30) * 30 + 300
  const w = Math.ceil((Math.max(...xs) - x0) / 30) + 20, h = Math.ceil((y1 - Math.min(...ys)) / 30) + 20
  const [sx] = proj4(PA_SOUTH, ALB, [splitX, 236500])
  const data = new Uint8Array(w * h)
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) data[r * w + c] = x0 + (c + 0.5) * 30 < sx! ? 41 : 24
  const buf = writeArrayBuffer(data, {
    width: w, height: h, BitsPerSample: [8], SampleFormat: [1],
    ModelPixelScale: [30, 30, 0], ModelTiepoint: [0, 0, 0, x0, y1, 0],
    GTModelTypeGeoKey: 1, GTRasterTypeGeoKey: 1, ProjectedCSTypeGeoKey: 5070,
  })
  return new Uint8Array(buf)
}

function open(inline: boolean) {
  const text = inline ? `${SAMPLE}\n${MESH}` : `${SAMPLE}\n[2D_MESH_FILE]\n;; FILE  <path>\nFILE  "mesh.2dm"\n`
  loadForTest('model.inp', text, [])
  const p = getProject()!
  p.crs = 'EPSG:2272'
  p.proj4 = PA_SOUTH
  p.projectFiles = inline ? {} : { 'mesh.2dm': new TextEncoder().encode(MESH) }
  p.projectFiles['site-data/nlcd_2021_land_cover.tif'] = landCover(2690500)
  return p
}

describe('2D mesh text', () => {
  it('finds the mesh file the way the desktop does', () => {
    expect(meshFileRef('[2D_MESH_FILE]\n;; FILE <path>\nFILE  ../../Exton_2D.2dm\n')).toBe('../../Exton_2D.2dm')
    expect(meshFileRef('[2D_MESH_FILE]\nFILE "My Mesh.2dm" ; note\n')).toBe('My Mesh.2dm')
    expect(meshFileRef('[OPTIONS]\nFILE x\n')).toBeNull()
    expect(resolveRef('scenarios/wider/Exton_2D.inp', '../../Exton_2D.2dm')).toBe('Exton_2D.2dm')
    expect(resolveRef('Exton_2D.inp', 'mesh\\Exton.2dm')).toBe('mesh/Exton.2dm')
    expect(resolveRef('Exton_2D.inp', 'C:\\models\\Exton.2dm')).toBeNull()
    expect(resolveRef('Exton_2D.inp', '../Exton.2dm')).toBeNull()
  })

  it('changes only the n of each cell row', () => {
    const m = parseMesh(MESH)!
    expect(m.triangles.length).toBe(12)
    expect(Array.from(m.n)).toEqual([0.03, 0.03, 0.03, 0.03])
    const out = writeMannings(MESH.replace(/\n/g, '\r\n'), [0.12, 0.12, 0.08, 0.08])
    expect(out).toContain('0 1 2 0.1200\r\n')
    // the inline note is dropped with the comment, as the desktop's write_mannings does
    expect(out).toContain('4 6 7 0.0800\r\n')
    expect(out.split('\r\n').length).toBe(MESH.split('\n').length)
    expect(() => writeMannings(MESH, [0.1])).toThrow(/4 cells/)
  })
})

describe('2D roughness from land cover online', () => {
  for (const inline of [false, true]) {
    it(`sets n per cell from NLCD and puts it back (${inline ? 'mesh in the .inp' : 'mesh file'})`, async () => {
      const p = open(inline)
      expect(meshPlace()?.kind).toBe(inline ? 'inline' : 'file')
      const s = await landCoverSummary()
      expect(s.available).toBe(true)
      expect(s.cells).toBe(4)
      const byCode = Object.fromEntries(s.classes.map((c) => [c.code, c]))
      expect(byCode[41]).toMatchObject({ name: 'Deciduous forest', cells: 2, area_pct: 50, current_n: 0.03, suggested_n: 0.12 })
      expect(byCode[24]).toMatchObject({ cells: 2, suggested_n: 0.08 })
      expect(s.can_undo).toBe(false)

      // Only forest: the developed cells keep theirs.
      const r = await applyLandCover({ 41: 0.12 })
      expect(r).toEqual({ changed: 2, cells: 4 })
      const text = () => (inline ? getProject()!.inpText : dec.decode(getProject()!.projectFiles!['mesh.2dm']!))
      expect(Array.from(parseMesh(text())!.n)).toEqual([0.12, 0.12, 0.03, 0.03])
      if (!inline) expect(p.inpText).not.toContain('[2D_TRIANGLES]')
      const s2 = await landCoverSummary()
      expect(s2.can_undo).toBe(true)
      expect(s2.classes.find((c) => c.code === 41)!.current_n).toBe(0.12)
      // The desktop's undo file, so "Put back" works there too.
      expect(JSON.parse(dec.decode(getProject()!.projectFiles!['site-data/roughness_before.json']!))).toEqual({ n: [0.03, 0.03, 0.03, 0.03] })

      await undoLandCover()
      expect(Array.from(parseMesh(text())!.n)).toEqual([0.03, 0.03, 0.03, 0.03])
      expect((await landCoverSummary()).can_undo).toBe(false)
      await expect(applyLandCover({ 41: 2 })).rejects.toThrow(/between 0.001 and 1/)
    })
  }

  it('says when the mesh file is missing, and when there is no mesh', async () => {
    const p = open(false)
    p.projectFiles = { 'site-data/nlcd_2021_land_cover.tif': p.projectFiles!['site-data/nlcd_2021_land_cover.tif']! }
    expect(meshPlace()?.kind).toBe('missing')
    await expect(applyLandCover({ 41: 0.1 })).rejects.toThrow(/mesh\.2dm.*isn’t in this browser/)
    loadForTest('model.inp', SAMPLE, [])
    expect((await landCoverSummary()).has_mesh).toBe(false)
  })
})
