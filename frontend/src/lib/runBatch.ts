/** Several runs in one go (scenario × storm cells): start them, follow them, and say once when they finish. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { api } from '../api/client'
import { useToast } from '../components/ui'
import { invalidateProjectQueries } from './projectQueries'

/** Shared by every view following the batch, so only the first to see it finish refreshes and tells the user. */
let wasRunning = false

export function useRunBatch() {
  const qc = useQueryClient()
  const { toast } = useToast()
  const batch = useQuery({ queryKey: ['run-batch'], queryFn: api.batchStatus, retry: false, refetchInterval: (q) => (q.state.data?.running ? 1000 : false) })

  // When a batch finishes, refresh the lists and anything showing results.
  useEffect(() => {
    const running = Boolean(batch.data?.running)
    if (wasRunning && !running) {
      invalidateProjectQueries(qc)
      const failed = batch.data?.items.filter((i) => i.state === 'failed') ?? []
      toast(
        failed.length
          ? { title: `${failed.length} run${failed.length === 1 ? '' : 's'} failed`, description: failed[0]?.note ?? undefined, tone: 'danger' }
          : { title: 'Runs finished', tone: 'success' },
      )
    }
    if (running) void qc.invalidateQueries({ queryKey: ['run-matrix'] })
    wasRunning = running
  }, [batch.data, qc, toast])

  const run = useMutation({
    mutationFn: (cells: { scenario: string; storm: string }[]) => api.startBatch(cells.map(({ scenario, storm }) => ({ scenario, storm }))),
    onSuccess: (d) => qc.setQueryData(['run-batch'], d),
    onError: (e: Error) => toast({ title: 'Couldn’t start the runs', description: e.message, tone: 'danger' }),
  })
  return { batch, run }
}
