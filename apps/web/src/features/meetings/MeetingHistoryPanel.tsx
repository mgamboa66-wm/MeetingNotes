import { useState } from 'react'
import { useInfiniteQuery } from '@tanstack/react-query'
import { describeApiError } from '../../shared/api/client'
import { queryKeys } from '../../shared/api/queryKeys'
import { listMeetings } from './api'
import { MeetingDetailsDialog } from './MeetingDetailsDialog'
import { Button } from '../../shared/ui/Button'
import { Panel } from '../../shared/ui/Panel'

interface MeetingHistoryPanelProps {
  onNotify: (message: string) => void
}

function formatDate(timestamp: string) {
  return new Intl.DateTimeFormat('es-CR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(timestamp))
}

export function MeetingHistoryPanel({ onNotify }: MeetingHistoryPanelProps) {
  const [selectedMeetingId, setSelectedMeetingId] = useState<string | null>(null)
  const meetingsQuery = useInfiniteQuery({
    queryKey: queryKeys.meetings,
    queryFn: ({ pageParam }) => listMeetings(pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    retry: false,
  })
  const meetings = meetingsQuery.data?.pages.flatMap((page) => page.items) ?? []

  return (
    <section aria-labelledby="history-title">
      <div className="mb-2 flex flex-wrap items-end justify-between gap-2">
        <h2 id="history-title" className="text-ink">Historial de reuniones</h2>
      </div>

      <Panel padded={false} className="overflow-hidden">
        {meetingsQuery.isPending ? <p className="p-4 text-sm text-muted">Cargando…</p> : null}
        {meetingsQuery.isError ? (
          <div className="p-4">
            <p className="border-l-2 border-l-negative text-sm text-ink" role="alert">{describeApiError(meetingsQuery.error)}</p>
            <Button variant="quiet" className="mt-4" onClick={() => void meetingsQuery.refetch()}>Reintentar</Button>
          </div>
        ) : null}
        {meetingsQuery.isSuccess && meetings.length === 0 ? (
          <p className="p-4 text-sm leading-6 text-muted">Todavía no hay reuniones. Cuando termine el procesamiento, aparecerán aquí.</p>
        ) : null}

        {meetings.map((meeting) => (
          <article key={meeting.id} className="border-b border-line px-4 py-4 last:border-b-0 sm:px-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0">
                <h3 className="break-words text-ink">{meeting.title || 'Reunión sin título'}</h3>
                <p className="mt-1 text-[11px] text-muted">{formatDate(meeting.createdAt)}</p>
                <span className="mt-2 inline-flex rounded border border-line bg-surface-muted px-2 py-1 text-[11px] font-semibold text-ink">
                  {meeting.outputLanguage === 'es' ? 'Resumen en español' : 'Summary in English'}
                </span>
              </div>
              <Button variant="secondary" className="shrink-0" onClick={() => setSelectedMeetingId(meeting.id)}>
                Ver y editar
              </Button>
            </div>
            <p className="mt-4 line-clamp-3 whitespace-pre-wrap text-sm leading-6 text-muted">{meeting.summary}</p>
          </article>
        ))}

        {meetingsQuery.hasNextPage ? (
          <div className="border-t border-line p-4 text-center">
            <Button variant="quiet" disabled={meetingsQuery.isFetchingNextPage} onClick={() => void meetingsQuery.fetchNextPage()}>
              {meetingsQuery.isFetchingNextPage ? 'Cargando…' : 'Cargar más'}
            </Button>
          </div>
        ) : null}
      </Panel>

      {selectedMeetingId ? (
        <MeetingDetailsDialog
          key={selectedMeetingId}
          meetingId={selectedMeetingId}
          onClose={() => setSelectedMeetingId(null)}
          onDeleted={() => setSelectedMeetingId(null)}
          onNotify={onNotify}
        />
      ) : null}
    </section>
  )
}
