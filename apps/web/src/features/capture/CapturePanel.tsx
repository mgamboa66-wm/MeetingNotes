import { useEffect, useState } from 'react'
import type { CaptureState, OutputLanguage } from '../../shared/api/schemas'
import { Button } from '../../shared/ui/Button'
import { Dialog } from '../../shared/ui/Dialog'
import { Panel } from '../../shared/ui/Panel'
import { StatusPill } from '../../shared/ui/StatusPill'

interface CapturePanelProps {
  capture: CaptureState | undefined
  title: string
  language: OutputLanguage
  operationError: string | null
  isStarting: boolean
  isStopping: boolean
  isProcessing: boolean
  onTitleChange: (value: string) => void
  onLanguageChange: (value: OutputLanguage) => void
  onStart: () => void
  onStop: () => void
  onProcess: () => void
}

type ViewStatus = 'idle' | 'starting' | 'capturing' | 'stopping' | 'ready' | 'processing' | 'failed' | 'completed'

const currentStatus = new Set(['starting', 'capturing', 'stopping', 'transcribing', 'summarizing'])

function formatDuration(startedAt: string, now: number) {
  const totalSeconds = Math.max(0, Math.floor((now - new Date(startedAt).getTime()) / 1000))
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  return hours > 0
    ? `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
    : `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

function statusPresentation(capture: CaptureState | undefined): { status: ViewStatus; label: string; title: string; detail: string; tone: 'neutral' | 'live' | 'warning' | 'success' } {
  if (!capture) return { status: 'idle', label: 'Lista', title: 'No hay una captura activa', detail: '', tone: 'neutral' }
  if (capture.status === 'starting') return { status: 'starting', label: 'Preparando', title: 'Preparando captura', detail: '', tone: 'neutral' }
  if (capture.status === 'capturing') return { status: 'capturing', label: 'Grabando', title: 'Captura en curso', detail: '', tone: 'live' }
  if (capture.status === 'stopping') return { status: 'stopping', label: 'Deteniendo', title: 'Guardando captura', detail: '', tone: 'neutral' }
  if (capture.status === 'ready') return { status: 'ready', label: 'Lista para procesar', title: '', detail: '', tone: 'success' }
  if (capture.status === 'transcribing') return { status: 'processing', label: 'Transcribiendo', title: 'Procesando captura', detail: 'El resumen y los pendientes aparecerán en el historial al terminar.', tone: 'neutral' }
  if (capture.status === 'summarizing') return { status: 'processing', label: 'Generando notas', title: 'Procesando captura', detail: 'El resumen y los pendientes aparecerán en el historial al terminar.', tone: 'neutral' }
  if (capture.status === 'completed') return { status: 'completed', label: 'Completada', title: 'Reunión completada', detail: 'Disponible en el historial.', tone: 'success' }
  return { status: 'failed', label: 'Falló', title: 'No se pudo completar', detail: 'Reintenta desde Capturas fallidas o elimina la grabación.', tone: 'warning' }
}

export function CapturePanel({
  capture,
  title,
  language,
  operationError,
  isStarting,
  isStopping,
  isProcessing,
  onTitleChange,
  onLanguageChange,
  onStart,
  onStop,
  onProcess,
}: CapturePanelProps) {
  const [consentDialogOpen, setConsentDialogOpen] = useState(false)
  const [now, setNow] = useState(Date.now())
  const view = statusPresentation(capture)
  const isCapturing = capture?.status === 'capturing'
  const captureStartedAt = capture?.startedAt
  const busyStatus = capture ? currentStatus.has(capture.status) : false
  const canStart = !busyStatus && capture?.status !== 'ready'
  const isBusy = isStarting || isStopping || isProcessing || busyStatus
  const isCaptureActionDisabled = isCapturing ? isStopping : isBusy || !canStart
  const showProcessingProgress = view.status === 'processing'
  const progressLabel = capture?.status === 'summarizing'
    ? 'Generando notas'
    : 'Transcribiendo audio'

  useEffect(() => {
    if (!isCapturing || !captureStartedAt) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [captureStartedAt, isCapturing])

  const actionLabel = isStarting
    ? 'Conectando con captura…'
    : isProcessing
      ? 'Procesando…'
      : isCapturing
        ? 'Detener captura'
        : capture?.status === 'starting'
          ? 'Preparando captura'
          : capture?.status === 'stopping'
            ? 'Deteniendo captura'
            : capture?.status === 'transcribing' || capture?.status === 'summarizing'
              ? 'Procesando'
              : 'Iniciar captura'

  function requestCaptureAction() {
    if (isCapturing) {
      onStop()
      return
    }
    if (canStart) setConsentDialogOpen(true)
  }

  function confirmConsent() {
    setConsentDialogOpen(false)
    onStart()
  }

  return (
    <>
      <Panel>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <h2 className="text-ink">Nueva captura</h2>
          <StatusPill tone={view.tone}>{view.label}</StatusPill>
        </div>

        <div className="mt-6 grid gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-sm font-semibold text-muted" htmlFor="meeting-title">Título (opcional)</label>
            <input
              className="field-control"
              id="meeting-title"
              maxLength={200}
              placeholder="Ej. Planificación semanal"
              value={title}
              onChange={(event) => onTitleChange(event.target.value)}
              disabled={isBusy}
            />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-semibold text-muted" htmlFor="output-language">Idioma del resumen</label>
            <select
              className="field-control"
              id="output-language"
              value={language}
              onChange={(event) => onLanguageChange(event.target.value as OutputLanguage)}
              disabled={isBusy}
            >
              <option value="es">Español</option>
              <option value="en">English</option>
            </select>
          </div>
        </div>

        {capture?.status !== 'ready' ? (
          <div className="mt-4 border border-line bg-surface-soft p-4">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 flex-1">
                <strong className="block text-sm text-ink">{view.title}</strong>
                {view.detail ? <span className="mt-1 block text-sm leading-5 text-muted">{view.detail}</span> : null}
              </div>
              {isCapturing && capture
                ? <span className="font-mono text-sm font-bold tabular-nums text-brand-strong" aria-label="Duración">{formatDuration(capture.startedAt, now)}</span>
                : null}
              <Button
                variant={isCapturing ? 'danger' : 'primary'}
                disabled={isCaptureActionDisabled}
                onClick={requestCaptureAction}
                className="w-full shrink-0 sm:w-auto"
              >
                <span className="h-2.5 w-2.5 rounded-full bg-current" aria-hidden="true" />
                {isCapturing && isStopping ? 'Deteniendo…' : actionLabel}
              </Button>
            </div>

            {showProcessingProgress ? (
              <div
                className="mt-4 h-1.5 overflow-hidden bg-surface-muted"
                role="progressbar"
                aria-label={progressLabel}
                aria-valuetext="En curso"
              >
                <div className="capture-progress-indicator h-full w-1/3 bg-brand" aria-hidden="true" />
              </div>
            ) : null}
          </div>
        ) : null}

        {isCapturing ? (
          <div className="mt-4" aria-live="polite">
            <div className="flex items-center justify-between text-sm text-muted">
              <span>Nivel de entrada</span>
              <span>{capture?.level === undefined ? 'Midiendo…' : `${Math.round(capture.level * 100)}%`}</span>
            </div>
            <div className="mt-1.5 h-2 overflow-hidden bg-surface-muted" role="meter" aria-label="Nivel de audio" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((capture?.level ?? 0) * 100)}>
              <div className="h-full bg-brand transition-[width] duration-300" style={{ width: `${Math.round((capture?.level ?? 0) * 100)}%` }} />
            </div>
          </div>
        ) : null}

        {capture?.status === 'ready' ? (
          <div className="mt-4 flex flex-col gap-4 sm:flex-row sm:items-center">
            <Button variant="secondary" disabled={isProcessing} onClick={onProcess} className="w-full sm:w-auto">
              {isProcessing ? 'Procesando…' : operationError ? 'Reintentar procesamiento' : 'Continuar procesamiento'}
            </Button>
          </div>
        ) : null}

        {operationError ? (
          <p className="mt-4 border-l-2 border-l-negative border-y border-r border-line bg-surface-muted px-4 py-2 text-sm leading-5 text-ink" role="alert">
            {operationError}
          </p>
        ) : null}
      </Panel>

      <Dialog open={consentDialogOpen} labelledBy="consent-title" onClose={() => setConsentDialogOpen(false)}>
        <div className="dialog-content">
          <div className="flex items-start gap-4 border-l-2 border-l-warning border-y border-r border-line bg-surface-muted p-4 text-ink">
            <span className="grid h-6 w-6 shrink-0 place-items-center bg-warning text-sm font-bold text-ink" aria-hidden="true">!</span>
            <div>
              <h2 id="consent-title" className="text-ink">Antes de grabar</h2>
              <p className="mt-1 text-sm leading-6">Se grabarán el audio del sistema y el micrófono, y se enviarán a OpenAI para generar el resumen y los pendientes. Informa a las personas participantes antes de iniciar.</p>
            </div>
          </div>
          <p className="mt-4 text-sm leading-6 text-muted">La aplicación no verifica el consentimiento de las demás personas.</p>
          <div className="mt-6 flex flex-col-reverse justify-end gap-2 sm:flex-row">
            <Button variant="quiet" onClick={() => setConsentDialogOpen(false)}>Cancelar</Button>
            <Button variant="primary" onClick={confirmConsent}>Confirmo que informé</Button>
          </div>
        </div>
      </Dialog>
    </>
  )
}
