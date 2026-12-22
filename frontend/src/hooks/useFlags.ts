/** The open model's OpenSWMM user flags, and changing them (each change is one undo step). */
import { useMemo } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../api/client'
import { refreshAfterEdit } from '../components/UndoRedo'
import { useToast } from '../components/ui'
import { parseFlags } from '../lib/flags'

export function useFlags() {
  const qc = useQueryClient()
  const { toast } = useToast()
  const defs = useQuery({ queryKey: ['section', 'USER_FLAGS'], queryFn: () => api.getSection('USER_FLAGS'), retry: false })
  const values = useQuery({ queryKey: ['section', 'USER_FLAG_VALUES'], queryFn: () => api.getSection('USER_FLAG_VALUES'), retry: false })
  const flags = useMemo(() => parseFlags(defs.data?.rows ?? [], values.data?.rows ?? []), [defs.data, values.data])
  const save = useMutation({
    mutationFn: api.updateFlags,
    onSuccess: () => refreshAfterEdit(qc),
    onError: (e: Error) => toast({ title: 'Couldn’t save the flag', description: e.message, tone: 'danger' }),
  })
  return { flags, loading: defs.isLoading || values.isLoading, error: (defs.error ?? values.error) as Error | null, save }
}
