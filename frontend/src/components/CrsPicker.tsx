import { IS_VIEWER } from '../lib/mode'
import { DesktopOnly } from './DesktopOnly'
import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from '../api/client'
import { Button, Switch } from './ui'
import { CrsSearch, type CrsOption } from './ui/CrsSearch'
import { cn } from '../lib/cn'
import { epsgNumber } from '../lib/crsCatalog'

type CrsPickerProps = {
  value: string
  onChange: (crs: string) => void
  /** When set, shows an Apply button that calls this with the current value. */
  onApply?: (crs: string) => void
  applyDisabled?: boolean
  applyPending?: boolean
  applyLabel?: string
  className?: string
  placeholder?: string
  /** Compact layout for dialogs */
  compact?: boolean
}

function normalizeAuthCode(raw: string): string {
  const n = epsgNumber(raw)
  return n != null ? `EPSG:${n}` : raw.trim()
}

/**
 * SWMM's coordinate system box: the shared type-ahead over the offline EPSG list, plus (Desktop)
 * the online EPSG registry and an Apply button.
 */
export function CrsPicker({
  value,
  onChange,
  onApply,
  applyDisabled,
  applyPending,
  applyLabel = 'Apply',
  className,
  placeholder,
}: CrsPickerProps) {
  const [online, setOnline] = useState(false)
  const [debouncedQ, setDebouncedQ] = useState(value)
  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedQ(value.trim()), 350)
    return () => window.clearTimeout(t)
  }, [value])

  // The online registry is searched only when asked for (Desktop); the offline list covers every EPSG code PROJ knows.
  const search = useQuery({
    queryKey: ['crs-search', debouncedQ, true],
    queryFn: () => api.searchCrs(debouncedQ, { online: true, limit: 20 }),
    enabled: online && !IS_VIEWER && debouncedQ.length >= 2 && epsgNumber(debouncedQ) == null,
    staleTime: 30_000,
  })
  const more: CrsOption[] = (search.data?.hits ?? [])
    .filter((h) => h.source !== 'local')
    .map((h) => ({ code: h.auth_code, name: h.name, area: h.area_of_use ?? undefined, tag: 'online' }))

  return (
    <div className={cn('space-y-2', className)}>
      <div className="flex gap-2">
        <CrsSearch
          className="min-w-0 flex-1"
          value={value}
          onChange={onChange}
          onPick={(c) => onChange(normalizeAuthCode(c))}
          placeholder={placeholder}
          more={more}
          describe
          footer={
            online && search.isFetching ? (
              <p className="m-0 px-2.5 py-1.5 text-[11px] text-muted">Searching the online EPSG registry…</p>
            ) : search.data?.warning ? (
              <p className="m-0 px-2.5 py-1.5 text-[11px] text-warning">{search.data.warning}</p>
            ) : null
          }
        />
        {onApply && (
          <Button
            size="sm"
            variant="outline"
            disabled={applyDisabled || applyPending || !value.trim()}
            onClick={() => onApply(normalizeAuthCode(value))}
          >
            {applyPending ? '…' : applyLabel}
          </Button>
        )}
      </div>

      <DesktopOnly what="Searching the online EPSG registry (here the built-in list of every EPSG code is searched)" className="w-full">
        <label className="flex w-full items-center justify-between gap-2 text-[11px] text-muted">
          <span>Include online (EPSG registry)</span>
          <Switch checked={IS_VIEWER ? false : online} onCheckedChange={setOnline} />
        </label>
      </DesktopOnly>
    </div>
  )
}
