/**
 * Settings → 2D meshing → River channels: channels drawn on the map (a centerline and a
 * width, or two banks) or found from USGS streams, each meshed with quads that follow the
 * banks, with its own Manning's n, a bed cut below the DEM and water to start with.
 */
import { useState, useSyncExternalStore } from 'react'
import { useNavigate } from 'react-router-dom'
import { Trash2, Waves } from 'lucide-react'
import { Button, useToast } from './ui'
import { getMeshSettings, patchChannel, patchMeshSettings, removeChannel, subscribeMeshSettings } from '../lib/meshSettingsStore'
import { CHANNEL_SHAPES, DEFAULT_CHANNEL_N, type ChannelShape } from '../lib/riverChannels'
import { findStreams } from '../lib/streamFinder'

export function RiverChannelsPanel({ crs, lengthUnit, mPerUnit }: { crs: string; lengthUnit: string; mPerUnit: number }) {
  const mesh = useSyncExternalStore(subscribeMeshSettings, getMeshSettings, getMeshSettings)
  const { toast } = useToast()
  const navigate = useNavigate()
  const [finding, setFinding] = useState(false)
  const minSize = mesh.minCellSize ?? mesh.cellSize / 2
  const u = lengthUnit

  const draw = () => {
    navigate('/map')
    window.setTimeout(() => window.dispatchEvent(new CustomEvent('saturday-swmm-map-tool', { detail: 'draw:draw-channel' })), 50)
  }

  const find = async () => {
    if (!mesh.aoiPolygon) return
    setFinding(true)
    try {
      const r = await findStreams({
        aoi: mesh.aoiPolygon,
        crs,
        width: mesh.channelWidth,
        minSize,
        mPerUnit,
        vMPerUnit: u === 'ft' ? 0.3048 : 1,
        demLayerId: mesh.demId || null,
      })
      if (r.channels.length) patchMeshSettings({ channels: [...mesh.channels, ...r.channels], preview: null })
      toast({
        title: r.channels.length ? `Added ${r.channels.length} stream${r.channels.length === 1 ? '' : 's'} from USGS` : 'No streams added',
        description: r.notes.join(' '),
        tone: r.channels.length ? 'success' : 'default',
      })
    } catch (e) {
      toast({ title: 'Finding streams failed', description: (e as Error).message, tone: 'danger' })
    } finally {
      setFinding(false)
    }
  }

  const num = (v: string, d: number) => (v === '' || !Number.isFinite(Number(v)) ? d : Number(v))

  return (
    <fieldset className="space-y-2 rounded-md border border-border p-2 text-[11px] text-muted" data-testid="river-channels">
      <legend className="px-1 text-[12px] font-medium text-fg">
        <Waves className="mr-1 inline h-3 w-3" />
        River channels
      </legend>
      <p className="text-[10px]">
        Cells in a channel are quadrilaterals that follow its banks, with their own Manning&apos;s n. Lidar sees the water surface, not the bed (the DEM is flat
        over rivers), so give each channel a depth to cut its bed below the DEM, and start it full to the water surface.
      </p>
      <div className="grid grid-cols-2 gap-2">
        <label className="block">
          Draw as
          <select
            className="field mt-1 h-7 text-[12px]"
            value={mesh.channelDrawKind}
            onChange={(e) => patchMeshSettings({ channelDrawKind: e.target.value as 'centerline' | 'banks', pendingBank: null })}
          >
            <option value="centerline">Centerline and width</option>
            <option value="banks">Two banks</option>
          </select>
        </label>
        <label className="block">
          Width ({u})
          <input
            type="number"
            min={0.1}
            step={1}
            className="field mt-1 h-7 text-[12px]"
            value={mesh.channelWidth}
            onChange={(e) => patchMeshSettings({ channelWidth: Math.max(0.1, num(e.target.value, 10)) })}
          />
        </label>
      </div>
      <div className="flex flex-wrap gap-1">
        <Button size="sm" variant="outline" className="flex-1" onClick={draw}>
          Draw on the map
        </Button>
        <Button size="sm" variant="outline" className="flex-1" disabled={!mesh.aoiPolygon || finding} onClick={() => void find()} title="Streams from the USGS National Hydrography Dataset inside the 2D area">
          {finding ? 'Finding…' : 'Find USGS streams'}
        </Button>
      </div>
      {!mesh.aoiPolygon && <p className="text-[10px]">Draw the 2D area first to find streams in it.</p>}
      {mesh.channels.map((c, i) => (
        <div key={i} className="space-y-1.5 rounded border border-border/70 p-2" data-testid="river-channel">
          <div className="flex items-center gap-2">
            <input
              className="field h-7 flex-1 text-[12px] text-fg"
              value={c.name ?? ''}
              aria-label="Channel name"
              onChange={(e) => patchChannel(i, { name: e.target.value })}
            />
            <span className="shrink-0 text-[10px]">{c.centerline ? 'centerline' : 'banks'}</span>
            <button type="button" className="rounded p-1 hover:bg-fg/[0.06]" aria-label={`Remove ${c.name || 'channel'}`} onClick={() => removeChannel(i)}>
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {c.centerline && (
              <label className="block">
                Width ({u})
                <input type="number" min={0.1} step={0.5} className="field mt-1 h-7 text-[12px]" value={c.width ?? ''} onChange={(e) => patchChannel(i, { width: Math.max(0.1, num(e.target.value, 10)) })} />
              </label>
            )}
            <label className="block">
              Manning&apos;s n
              <input type="number" min={0.001} step={0.001} className="field mt-1 h-7 text-[12px]" value={c.mannings_n ?? DEFAULT_CHANNEL_N} onChange={(e) => patchChannel(i, { mannings_n: num(e.target.value, DEFAULT_CHANNEL_N) })} />
            </label>
            <label className="block">
              Bed depth ({u})
              <input type="number" min={0} step={0.1} className="field mt-1 h-7 text-[12px]" value={c.depth ?? 0} onChange={(e) => patchChannel(i, { depth: Math.max(0, num(e.target.value, 0)) })} />
            </label>
            <label className="block">
              Shape
              <select className="field mt-1 h-7 text-[12px]" value={c.shape ?? 'parabolic'} onChange={(e) => patchChannel(i, { shape: e.target.value as ChannelShape })}>
                {CHANNEL_SHAPES.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              Cells across
              <input type="number" min={0} max={40} step={1} className="field mt-1 h-7 text-[12px]" placeholder="auto" value={c.across || ''} onChange={(e) => patchChannel(i, { across: Math.max(0, Math.round(num(e.target.value, 0))) })} />
            </label>
            <label className="flex items-end gap-1.5 pb-1 text-fg">
              <input type="checkbox" checked={c.start_full !== false} onChange={(e) => patchChannel(i, { start_full: e.target.checked })} />
              Start full
            </label>
            {mesh.channels.length > 1 &&
              ([['join_start', 'Join at start'], ['join_end', 'Join at end']] as const).map(([k, text]) => (
                <label key={k} className="flex items-end gap-1.5 pb-1 text-fg" title="Where this end meets another channel, run its cells into the other's. Turn off where a levee, gate or culvert keeps them apart.">
                  <input type="checkbox" checked={c[k] !== false} onChange={(e) => patchChannel(i, { [k]: e.target.checked })} />
                  {text}
                </label>
              ))}
          </div>
        </div>
      ))}
      {mesh.channels.length > 0 && (
        <p className="text-[10px]">
          Bed depth is the cut below the DEM at the middle of the channel. Start full fills the channel to the DEM&apos;s water surface ([2D_INITIAL_HGL]).
          {mesh.channels.length > 1 && ' Where a channel ends at another, its cells run into the other channel’s; the start is the first point you drew. Turn a join off where a levee, gate or culvert keeps the two apart.'}
        </p>
      )}
    </fieldset>
  )
}
