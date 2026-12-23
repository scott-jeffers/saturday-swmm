/** Switch the storm the scenarios are shown under, keeping a comparison between two scenarios on that storm. */
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api, type RunMatrix } from '../../api/client'
import { useCompare } from '../../lib/compare'
import { invalidateProjectQueries } from '../../lib/projectQueries'
import { useToast } from '../ui'

/**
 * What to compare with after the storm changes. Two scenarios under one storm stay
 * two scenarios under one storm: the other one's run of the new storm, or nothing if
 * it hasn't run. Any other comparison (another storm, a file) stays as picked.
 */
export function compareAfterStorm(m: RunMatrix, target: string, storm: string): string | null {
  const c = m.cells.find((x) => x.id === target)
  if (!c || c.storm !== m.active.storm || c.scenario === m.active.scenario) return target
  const next = m.cells.find((x) => x.scenario === c.scenario && x.storm === storm)
  return next?.has_results ? next.id : null
}

export function useSwitchStorm() {
  const qc = useQueryClient()
  const { toast } = useToast()
  const cmp = useCompare()
  const m = useMutation({
    mutationFn: (id: string) => api.setActiveStorm(id),
    onMutate: (id) => {
      const matrix = qc.getQueryData<RunMatrix>(['run-matrix'])
      return { next: matrix && cmp.target ? compareAfterStorm(matrix, cmp.target.id, id) : undefined }
    },
    onSuccess: (_d, _id, ctx) => {
      if (ctx.next !== undefined) cmp.setTarget(ctx.next)
      invalidateProjectQueries(qc)
    },
    onError: (e: Error) => toast({ title: 'Couldn’t switch storm', description: e.message, tone: 'danger' }),
  })
  return { switchStorm: (id: string) => m.mutate(id), switching: m.isPending }
}
