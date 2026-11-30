import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { describeApiError } from '../../shared/api/client'
import { queryKeys } from '../../shared/api/queryKeys'
import type { ActionItem } from '../../shared/api/schemas'
import { Button } from '../../shared/ui/Button'
import { Dialog } from '../../shared/ui/Dialog'
import { getMeeting, updateMeeting, createActionItem, updateActionItem, deleteMeeting } from './api'
import { ActionItemForm } from './ActionItemForm'

interface MeetingDetailsDialogProps {
  meetingId: string
  onClose: () => void
  onDeleted: () => void
  onNotify: (message: string) => void
}

function formatDate(timestamp: string) {
  return new Intl.DateTimeFormat('es-CR', { dateStyle: 'full', timeStyle: 'short' }).format(new Date(timestamp))
}

function EditableActionItem({
  item,
  saving,
  onSave,
}: {
  item: ActionItem
  saving: boolean
  onSave: (item: ActionItem, value: { task: string; assignee: string | null; dueDateText: string | null }) => Promise<void>
}) {
  const [editing, setEditing] = useState(false)

  async function save(value: { task: string; assignee: string | null; dueDateText: string | null }) {
    try {
      await onSave(item, value)
      setEditing(false)
    } catch {
      // The mutation reports a sanitized error to the user; keep the editor open for correction or retry.
    }
  }

  if (editing) {
    return (
      <ActionItemForm
        key={item.id}
        initialValue={item}
        isSaving={saving}
        onSave={save}
        onCancel={() => setEditing(false)}
      />
    )
  }

  return (
    <article className="border border-line bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <p className="min-w-0 flex-1 whitespace-pre-wrap text-sm font-semibold leading-6 text-ink">{item.task}</p>
        <Button variant="quiet" onClick={() => setEditing(true)}>Editar</Button>
      </div>
      <dl className="mt-4 grid gap-2 text-[11px] sm:grid-cols-2">
        <div>
          <dt className="font-bold text-muted">Persona asignada</dt>
          <dd className="mt-0.5 text-ink">{item.assignee || 'Sin especificar'}</dd>
        </div>
        <div>
          <dt className="font-bold text-muted">Fecha como se dijo</dt>
          <dd className="mt-0.5 text-ink">{item.dueDateText || 'Sin especificar'}</dd>
        </div>
      </dl>
    </article>
  )
}

export function MeetingDetailsDialog({ meetingId, onClose, onDeleted, onNotify }: MeetingDetailsDialogProps) {
  const queryClient = useQueryClient()
  const meetingQuery = useQuery({
    queryKey: queryKeys.meeting(meetingId),
    queryFn: () => getMeeting(meetingId),
    retry: false,
  })
  const [title, setTitle] = useState('')
  const [summary, setSummary] = useState('')
  const [editingMeeting, setEditingMeeting] = useState(false)
  const [addingActionItem, setAddingActionItem] = useState(false)
  const meeting = meetingQuery.data

  useEffect(() => {
    if (!meeting) return
    setTitle(meeting.title ?? '')
    setSummary(meeting.summary)
  }, [meeting?.id, meeting?.updatedAt])

  function updateMeetingCache(updated: NonNullable<typeof meeting>) {
    queryClient.setQueryData(queryKeys.meeting(meetingId), updated)
    void queryClient.invalidateQueries({ queryKey: queryKeys.meetings })
  }

  const updateMeetingMutation = useMutation({
    mutationFn: () => updateMeeting(meetingId, { title: title.trim() || null, summary: summary.trim() }),
    onSuccess: (updated) => {
      updateMeetingCache(updated)
      setEditingMeeting(false)
    },
    onError: (error) => onNotify(describeApiError(error)),
  })
  const addActionItemMutation = useMutation({
    mutationFn: (value: { task: string; assignee: string | null; dueDateText: string | null }) => createActionItem(meetingId, value),
    onSuccess: (updated) => {
      updateMeetingCache(updated)
      setAddingActionItem(false)
    },
    onError: (error) => onNotify(describeApiError(error)),
  })
  const updateActionItemMutation = useMutation({
    mutationFn: ({ item, value }: { item: ActionItem; value: { task: string; assignee: string | null; dueDateText: string | null } }) => updateActionItem(meetingId, item.id, value),
    onSuccess: (updated) => {
      updateMeetingCache(updated)
    },
    onError: (error) => onNotify(describeApiError(error)),
  })
  const deleteMeetingMutation = useMutation({
    mutationFn: () => deleteMeeting(meetingId),
    onSuccess: async () => {
      await queryClient.removeQueries({ queryKey: queryKeys.meeting(meetingId) })
      await queryClient.invalidateQueries({ queryKey: queryKeys.meetings })
      onDeleted()
    },
    onError: (error) => onNotify(describeApiError(error)),
  })

  function confirmDeleteMeeting() {
    if (window.confirm('¿Eliminar esta reunión y todos sus pendientes? Esta acción no se puede deshacer.')) {
      deleteMeetingMutation.mutate()
    }
  }

  const isSavingAction = addActionItemMutation.isPending || updateActionItemMutation.isPending

  return (
    <Dialog open labelledBy="meeting-details-title" onClose={onClose} size="large">
      <div className="dialog-content">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-line pb-4">
          <div className="min-w-0">
            <h2 id="meeting-details-title" className="break-words text-ink">{meeting?.title || 'Reunión sin título'}</h2>
            {meeting ? <p className="mt-1 text-[11px] text-muted">{formatDate(meeting.createdAt)}</p> : null}
          </div>
          <Button variant="quiet" onClick={onClose}>Cerrar</Button>
        </header>

        {meetingQuery.isPending ? <p className="py-6 text-sm text-muted">Cargando detalle…</p> : null}
        {meetingQuery.isError ? (
          <div className="py-6">
            <p className="border-l-2 border-l-negative text-sm text-ink" role="alert">{describeApiError(meetingQuery.error)}</p>
            <Button variant="quiet" className="mt-4" onClick={() => void meetingQuery.refetch()}>Reintentar</Button>
          </div>
        ) : null}

        {meeting ? (
          <div className="mt-6 space-y-6">
            <section aria-labelledby="summary-title">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <h3 id="summary-title" className="text-ink">Resumen</h3>
                {!editingMeeting ? <Button variant="secondary" onClick={() => setEditingMeeting(true)}>Editar reunión</Button> : null}
              </div>

              {editingMeeting ? (
                <form
                  className="mt-4 space-y-4 border border-line bg-surface-soft p-4"
                  onSubmit={(event) => {
                    event.preventDefault()
                    updateMeetingMutation.mutate()
                  }}
                >
                  <div>
                    <label htmlFor="edit-meeting-title" className="mb-1.5 block text-sm font-semibold text-muted">Título</label>
                    <input id="edit-meeting-title" className="field-control" maxLength={200} value={title} onChange={(event) => setTitle(event.target.value)} />
                  </div>
                  <div>
                    <label htmlFor="edit-meeting-summary" className="mb-1.5 block text-sm font-semibold text-muted">Resumen</label>
                    <textarea id="edit-meeting-summary" className="field-control min-h-36 py-2.5" maxLength={20_000} required value={summary} onChange={(event) => setSummary(event.target.value)} />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button type="submit" variant="primary" disabled={updateMeetingMutation.isPending || !summary.trim()}>
                      {updateMeetingMutation.isPending ? 'Guardando…' : 'Guardar cambios'}
                    </Button>
                    <Button type="button" variant="quiet" disabled={updateMeetingMutation.isPending} onClick={() => { setTitle(meeting.title ?? ''); setSummary(meeting.summary); setEditingMeeting(false) }}>Cancelar</Button>
                  </div>
                </form>
              ) : (
                <p className="mt-4 whitespace-pre-wrap border border-line bg-surface-soft p-4 text-sm leading-6 text-ink">{meeting.summary}</p>
              )}
            </section>

            <section aria-labelledby="action-items-title">
              <div className="flex flex-wrap items-end justify-between gap-4">
                <h3 id="action-items-title" className="text-ink">Pendientes</h3>
                {!addingActionItem ? <Button variant="secondary" onClick={() => setAddingActionItem(true)}>Agregar pendiente</Button> : null}
              </div>

              {addingActionItem ? (
                <div className="mt-4">
                  <ActionItemForm
                    isSaving={addActionItemMutation.isPending}
                    onSave={(value) => addActionItemMutation.mutate(value)}
                    onCancel={() => setAddingActionItem(false)}
                  />
                </div>
              ) : null}

              {meeting.actionItems.length ? (
                <ul className="mt-4 space-y-4">
                  {meeting.actionItems.map((item) => (
                    <li key={item.id}>
                      <EditableActionItem
                        item={item}
                        saving={isSavingAction}
                        onSave={async (updatedItem, value) => { await updateActionItemMutation.mutateAsync({ item: updatedItem, value }) }}
                      />
                    </li>
                  ))}
                </ul>
              ) : !addingActionItem ? (
                <p className="mt-4 border border-dashed border-line p-4 text-sm text-muted">No hay pendientes guardados para esta reunión.</p>
              ) : null}
            </section>

            <footer className="flex flex-wrap items-center justify-end gap-4 border-t border-line pt-4">
              <Button variant="destructive" disabled={deleteMeetingMutation.isPending} onClick={confirmDeleteMeeting}>
                {deleteMeetingMutation.isPending ? 'Eliminando…' : 'Eliminar reunión'}
              </Button>
            </footer>
          </div>
        ) : null}
      </div>
    </Dialog>
  )
}
