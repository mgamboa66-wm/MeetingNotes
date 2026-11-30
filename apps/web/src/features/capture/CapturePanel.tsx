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
  isCancelling: boolean
  isCancelRequested: boolean
  isProcessing: boolean
  onTitleChange: (value: string) => void
  onLanguageChange: (value: OutputLanguage) => void
  onStart: () => void
  onStop: () => void
  onCancel: () => void
  onProcess: () => void
}

type ViewStatus = 'idle' | 'starting' | 'capturing' | 'stopping' | 'ready' | 'processing' | 'failed' | 'completed'

const currentStatus = new Set(['starting', 'capturing', 'stopping', 'transcribing', 'summarizing'])
const meterFloorDbfs = -72
const meterCeilingDbfs = -6

function getMeterReading(level: number | undefined) {
  if (level === undefined) {
    return { position: 0, value: 'Midiendo…', valueText: 'Midiendo el nivel de audio combinado' }
  }

  const amplitude = Math.min(1, Math.max(0, level))
  if (amplitude === 0) {
    return { position: 0, value: '0%', valueText: '0% de la escala del medidor' }
  }

  const dbfs = 20 * Math.log10(amplitude)
  const normalizedPosition = (dbfs - meterFloorDbfs) / (meterCeilingDbfs - meterFloorDbfs)
  const position = Math.round(Math.min(1, Math.max(0, normalizedPosition)) * 100)

  return {
    position,
    value: `${position}%`,
    valueText: `${position}% de la escala logarítmica del medidor`,
  }
}

function formatDuration(startedAt: string, now: number) {
  const totalSeconds = Math.max(0, Math.floor((now - new Date(startedAt).getTime()) / 1000))
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  return hours > 0
    ? `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
    : `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

function statusPresentation(capture: CaptureState | undefined, isCancelling: boolean): { status: ViewStatus; label: string; title: string; detail: string; tone: 'neutral' | 'live' | 'warning' | 'success' } {
  if (isCancelling) return { status: 'stopping', label: 'Cancelando', title: 'Cancelando captura', detail: 'Se descartará el audio grabado.', tone: 'neutral' }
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
  isCancelling,
  isCancelRequested,
  isProcessing,
  onTitleChange,
  onLanguageChange,
  onStart,
  onStop,
  onCancel,
  onProcess,
}: CapturePanelProps) {
  const [consentDialogOpen, setConsentDialogOpen] = useState(false)
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false)
  const [now, setNow] = useState(Date.now())
  const cancelInProgress = isCancelling || isCancelRequested
  const view = statusPresentation(capture, cancelInProgress)
  const isCapturing = capture?.status === 'capturing'
  const isStoppingCapture = isStopping || capture?.status === 'stopping'
  const captureStartedAt = capture?.startedAt
  const busyStatus = capture ? currentStatus.has(capture.status) : false
  const canStart = !busyStatus && capture?.status !== 'ready'
  const isBusy = isStarting || isStopping || cancelInProgress || isProcessing || busyStatus
  const isCaptureActionDisabled = isCapturing ? isStopping || cancelInProgress : isBusy || !canStart
  const showProcessingProgress = view.status === 'processing'
  const progressLabel = capture?.status === 'summarizing'
    ? 'Generando notas'
    : 'Transcribiendo audio'
  const meterReading = getMeterReading(capture?.level)

  useEffect(() => {
    if (!isCapturing || !captureStartedAt) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [captureStartedAt, isCapturing])

  const actionLabel = isStarting
    ? 'Conectando con captura…'
    : cancelInProgress
      ? 'Cancelando captura…'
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
              <div className="flex w-full shrink-0 flex-col gap-2 sm:w-auto sm:flex-row">
                {isCapturing && !isCancelRequested ? (
                  <Button
                    variant="quiet"
                    disabled={isStopping || isCancelling}
                    onClick={() => setCancelDialogOpen(true)}
                    className="w-full sm:w-auto"
                  >
                    Cancelar grabación
                  </Button>
                ) : null}
                {isCapturing && isCancelRequested ? (
                  <Button
                    variant="quiet"
                    disabled={isCancelling}
                    onClick={onCancel}
                    className="w-full sm:w-auto"
                  >
                    {isCancelling ? 'Cancelando…' : 'Reintentar cancelación'}
                  </Button>
                ) : null}
                {capture?.status === 'stopping' && isCancelRequested ? (
                  <Button
                    variant="quiet"
                    disabled={isCancelling}
                    onClick={onCancel}
                    className="w-full sm:w-auto"
                  >
                    {isCancelling ? 'Cancelando…' : 'Reintentar cancelación'}
                  </Button>
                ) : null}
                <Button
                  variant={isCapturing ? 'danger' : 'primary'}
                  disabled={isCaptureActionDisabled}
                  onClick={requestCaptureAction}
                  className="w-full sm:w-auto"
                >
                  <span className={`h-2.5 w-2.5 bg-current ${isCapturing || isStoppingCapture ? 'rounded-none' : 'rounded-full'}`} aria-hidden="true" />
                  {isCapturing && isStopping ? 'Deteniendo…' : actionLabel}
                </Button>
              </div>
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
          <div className="mt-4">
            <div className="flex items-center justify-between text-sm text-muted">
              <span>Nivel de audio combinado</span>
              <span>{meterReading.value}</span>
            </div>
            <div className="mt-2 h-2 overflow-hidden bg-surface-muted" role="meter" aria-label="Nivel de audio combinado" aria-valuemin={0} aria-valuemax={100} aria-valuenow={meterReading.position} aria-valuetext={meterReading.valueText}>
              <div className="h-full bg-brand transition-[width] duration-300" style={{ width: `${meterReading.position}%` }} />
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

      <Dialog open={cancelDialogOpen} labelledBy="cancel-capture-title" onClose={() => setCancelDialogOpen(false)}>
        <div className="dialog-content">
          <h2 id="cancel-capture-title" className="text-ink">¿Cancelar grabación?</h2>
          <p className="mt-3 text-sm leading-6 text-muted">Se descartará el audio grabado hasta ahora y no se generarán notas.</p>
          <div className="mt-6 flex flex-col-reverse justify-end gap-2 sm:flex-row">
            <Button variant="quiet" disabled={cancelInProgress} onClick={() => setCancelDialogOpen(false)}>Volver</Button>
            <Button
              variant="destructive"
              disabled={cancelInProgress}
              onClick={() => {
                setCancelDialogOpen(false)
                onCancel()
              }}
            >
              {cancelInProgress ? 'Cancelando…' : 'Descartar grabación'}
            </Button>
          </div>
        </div>
      </Dialog>
    </>
  )
}
