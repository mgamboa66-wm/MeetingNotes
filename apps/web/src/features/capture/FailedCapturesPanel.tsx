import { useMutation, useQueryClient } from '@tanstack/react-query'
import { deleteFailedCapture } from './api'
import { describeApiError } from '../../shared/api/client'
import { queryKeys } from '../../shared/api/queryKeys'
import type { FailedCapture } from '../../shared/api/schemas'
import { useFailedCaptures } from './useFailedCaptures'
import { Button } from '../../shared/ui/Button'
import { Panel } from '../../shared/ui/Panel'

interface FailedCapturesPanelProps {
  onRetry: (captureId: string) => void
  canRetry: boolean
  retryPending: boolean
  onNotify: (message: string) => void
}

function formatDate(timestamp: string) {
  return new Intl.DateTimeFormat('es-CR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(timestamp))
}

function failureLabel(capture: FailedCapture) {
  const descriptions: Record<FailedCapture['failureCode'], string> = {
    CAPTURE_UNAVAILABLE: 'No se pudo iniciar la captura',
    CAPTURE_FAILED: 'Falló la captura de audio',
    CAPTURE_INTERRUPTED: 'La captura se interrumpió',
    AUDIO_INVALID: 'El audio no pasó la validación',
    AUDIO_MISSING: 'No se encontró el audio local',
    OPENAI_UNAVAILABLE: 'OpenAI no estuvo disponible',
    OPENAI_REJECTED: 'OpenAI rechazó la solicitud',
    TRANSCRIPTION_INVALID: 'No se pudo validar la transcripción',
    SUMMARY_INVALID: 'No se pudo validar el resumen',
    AUDIO_CLEANUP_FAILED: 'No se pudo completar la limpieza local',
    CANCEL_CLEANUP_FAILED: 'No se pudo descartar la grabación',
    PROCESSING_FAILED: 'Falló el procesamiento',
  }
  return descriptions[capture.failureCode]
}

export function FailedCapturesPanel({ onRetry, canRetry, retryPending, onNotify }: FailedCapturesPanelProps) {
  const queryClient = useQueryClient()
  const capturesQuery = useFailedCaptures()
  const deleteMutation = useMutation({
    mutationFn: deleteFailedCapture,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.failedCaptures })
    },
    onError: (error) => onNotify(describeApiError(error)),
  })

  const captures = capturesQuery.data?.pages.flatMap((page) => page.items) ?? []

  function confirmDelete(captureId: string) {
    if (window.confirm('¿Eliminar esta captura fallida y su audio local? Esta acción no se puede deshacer.')) {
      deleteMutation.mutate(captureId)
    }
  }

  return (
    <section className="mt-6" aria-labelledby="failed-captures-title">
      <div className="mb-2 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 id="failed-captures-title" className="text-ink">Capturas fallidas</h2>
          <p className="mt-1 text-sm leading-5 text-muted">El audio se conserva hasta que el procesamiento termine correctamente o lo elimines.</p>
        </div>
      </div>

      <Panel padded={false} className="overflow-hidden">
        {capturesQuery.isPending ? <p className="p-4 text-sm text-muted">Cargando…</p> : null}
        {capturesQuery.isError ? <p className="border-l-2 border-l-negative px-4 py-4 text-sm text-ink" role="alert">{describeApiError(capturesQuery.error)}</p> : null}
        {capturesQuery.isSuccess && captures.length === 0 ? (
          <p className="p-4 text-sm leading-6 text-muted">No hay capturas fallidas.</p>
        ) : null}
        {captures.map((capture) => (
          <article key={capture.captureId} className="flex flex-col gap-4 border-b border-line px-4 py-4 last:border-b-0 sm:flex-row sm:items-center">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold text-ink">{failureLabel(capture)}</p>
              {capture.failureCode === 'CANCEL_CLEANUP_FAILED' ? (
                <p className="mt-1 text-sm leading-5 text-muted">El audio parcial sigue guardado. Elimínalo para completar la cancelación.</p>
              ) : null}
              <p className="mt-1 text-[11px] leading-5 text-muted">Iniciada {formatDate(capture.startedAt)} · Falló {formatDate(capture.failedAt)}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {capture.failureCode !== 'CANCEL_CLEANUP_FAILED' ? (
                <Button
                  variant="secondary"
                  disabled={!canRetry || retryPending || deleteMutation.isPending}
                  onClick={() => onRetry(capture.captureId)}
                >
                  {retryPending ? 'Procesando…' : 'Reintentar'}
                </Button>
              ) : null}
              <Button
                variant="destructive"
                disabled={deleteMutation.isPending || retryPending}
                onClick={() => confirmDelete(capture.captureId)}
              >
                Eliminar
              </Button>
            </div>
          </article>
        ))}
        {capturesQuery.hasNextPage ? (
          <div className="border-t border-line p-4 text-center">
            <Button variant="quiet" disabled={capturesQuery.isFetchingNextPage} onClick={() => void capturesQuery.fetchNextPage()}>
              {capturesQuery.isFetchingNextPage ? 'Cargando…' : 'Cargar más'}
            </Button>
          </div>
        ) : null}
      </Panel>
    </section>
  )
}
