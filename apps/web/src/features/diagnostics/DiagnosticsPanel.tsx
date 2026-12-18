import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { clearDebugDiagnostics, getDebugDiagnostics } from './api'
import type { DiagnosticEvent } from './schemas'
import { ApiError, describeApiError } from '../../shared/api/client'
import { queryKeys } from '../../shared/api/queryKeys'
import { Button } from '../../shared/ui/Button'
import { Panel } from '../../shared/ui/Panel'

function helperCodeLabel(code: string) {
  const labels: Record<string, string> = {
    PORTAUDIO_STATUS_FLAGS: 'PortAudio informó alertas del flujo de audio.',
    SYSTEM_STREAM_ERROR: 'El helper encontró un error leyendo el audio del sistema.',
    MICROPHONE_STREAM_ERROR: 'El helper encontró un error leyendo el micrófono.',
    SAMPLE_RATE_FALLBACK: 'El dispositivo usa una frecuencia distinta y el helper intenta convertirla.',
    AUDIO_ENCODER_ERROR: 'El helper detectó un problema con FFmpeg o ffprobe.',
    PYTHON_DEPENDENCY_MISSING: 'Falta PyAudioWPatch en el entorno Python local.',
    HELPER_EXCEPTION: 'El helper reportó una excepción interna.',
    HELPER_REPORTED_ERROR: 'El helper reportó un error adicional.',
  }
  return labels[code] ?? code
}

function runtimeLabel(platform: string) {
  return platform === 'win32' ? 'Windows' : 'macOS'
}

function formatHelperExitCode(value: number) {
  const unsigned = value >>> 0
  return `${value} (0x${unsigned.toString(16).toUpperCase().padStart(8, '0')})`
}

function protocolErrorLabel(code: string) {
  const labels: Record<string, string> = {
    OUTPUT_UNAVAILABLE: 'El proceso no expuso un flujo stdout legible.',
    INVALID_JSON: 'La salida del helper no era JSON válido.',
    INVALID_EVENT_SCHEMA: 'El mensaje era JSON, pero no coincide con el contrato del helper.',
    UNTERMINATED_EVENT: 'El helper cerró stdout con un mensaje incompleto.',
    OUTPUT_READ_FAILED: 'Falló la lectura de stdout del helper.',
  }
  return labels[code] ?? code
}

function eventDetails(event: DiagnosticEvent) {
  return [
    event.code ? ['Código', event.code] as const : null,
    event.phase ? ['Etapa', event.phase] as const : null,
    event.method && event.route ? ['Solicitud', `${event.method} ${event.route}`] as const : null,
    event.status !== undefined ? ['Estado HTTP', String(event.status)] as const : null,
    event.processExitCode !== undefined ? ['Código de salida', String(event.processExitCode)] as const : null,
    event.durationMs !== undefined ? ['Duración', `${event.durationMs} ms`] as const : null,
    event.helperExitCode !== undefined ? ['Salida del helper', formatHelperExitCode(event.helperExitCode)] as const : null,
    event.helperReadyReceived !== undefined ? ['Helper llegó a iniciar', event.helperReadyReceived ? 'Sí' : 'No'] as const : null,
    event.helperEvent ? ['Último evento del helper', event.helperEvent] as const : null,
    event.helperErrorCode ? ['Categoría del error del helper', helperCodeLabel(event.helperErrorCode)] as const : null,
    event.helperExceptionType ? ['Tipo de excepción', event.helperExceptionType] as const : null,
    event.helperNativeErrorCode !== undefined ? ['Código de error nativo', String(event.helperNativeErrorCode)] as const : null,
    event.helperSourceLine !== undefined ? ['Línea del helper', event.helperFunction ? `${event.helperSourceLine} (${event.helperFunction})` : String(event.helperSourceLine)] as const : null,
    event.protocolError !== undefined ? ['Protocolo inválido', event.protocolError ? 'Sí' : 'No'] as const : null,
    event.helperProtocolErrorCode ? ['Motivo del error de protocolo', protocolErrorLabel(event.helperProtocolErrorCode)] as const : null,
    event.helperOutputType ? ['Tipo declarado en la salida inválida', event.helperOutputType] as const : null,
    event.helperOutputLineLength !== undefined ? ['Longitud de salida inválida', `${event.helperOutputLineLength} caracteres`] as const : null,
    event.helperOutputStartsWithJson !== undefined ? ['La salida inválida empezaba con {', event.helperOutputStartsWithJson ? 'Sí' : 'No'] as const : null,
    event.helperProtocolSchemaProblems?.length ? ['Campos que no pasaron esquema', event.helperProtocolSchemaProblems.join(', ')] as const : null,
  ].filter((detail): detail is readonly [string, string] => detail !== null)
}

export function DiagnosticsPanel({ active }: { active: boolean }) {
  const queryClient = useQueryClient()
  const diagnosticsQuery = useQuery({
    queryKey: queryKeys.diagnostics,
    queryFn: getDebugDiagnostics,
    enabled: active,
    retry: false,
    refetchInterval: (query) => active && query.state.status !== 'error' ? 3000 : false,
  })
  const clearMutation = useMutation({
    mutationFn: clearDebugDiagnostics,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.diagnostics }),
  })
  const diagnostics = diagnosticsQuery.data

  return (
    <section className="mt-6 max-w-5xl" aria-labelledby="diagnostics-title">
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 id="diagnostics-title" className="m-0 text-ink">Diagnóstico local</h2>
          <p className="mt-2 text-sm leading-6 text-muted">Eventos recientes del proceso y estado básico del entorno. El registro vive solo en memoria y se limita a 300 eventos.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="quiet" onClick={() => void diagnosticsQuery.refetch()} disabled={diagnosticsQuery.isFetching}>
            {diagnosticsQuery.isFetching ? 'Actualizando…' : 'Actualizar'}
          </Button>
          <Button variant="danger" onClick={() => clearMutation.mutate()} disabled={clearMutation.isPending || !diagnostics}>
            {clearMutation.isPending ? 'Limpiando…' : 'Limpiar registro'}
          </Button>
        </div>
      </div>

      {diagnosticsQuery.isError ? (
        <div className="mb-4 border-l-2 border-l-negative border-y border-r border-line bg-surface-muted px-4 py-4 text-sm leading-6 text-ink" role="alert">
          No se pudo cargar el diagnóstico: {diagnosticsQuery.error instanceof ApiError ? `${describeApiError(diagnosticsQuery.error)} (${diagnosticsQuery.error.code})` : describeApiError(diagnosticsQuery.error)}
        </div>
      ) : null}
      {clearMutation.isError ? (
        <div className="mb-4 border-l-2 border-l-negative border-y border-r border-line bg-surface-muted px-4 py-4 text-sm leading-6 text-ink" role="alert">
          No se pudo limpiar el registro: {clearMutation.error instanceof ApiError ? `${describeApiError(clearMutation.error)} (${clearMutation.error.code})` : describeApiError(clearMutation.error)}
        </div>
      ) : null}
      {diagnosticsQuery.isPending ? <p className="py-4 text-sm text-muted" role="status">Cargando eventos de diagnóstico…</p> : null}

      {diagnostics ? (
        <>
          <Panel className="mb-5" padded>
            <h3 className="m-0 text-ink">Entorno</h3>
            <dl className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <div><dt className="text-xs font-semibold uppercase tracking-wide text-muted">Sistema</dt><dd className="mt-1 text-sm">{runtimeLabel(diagnostics.runtime.platform)}</dd></div>
              <div><dt className="text-xs font-semibold uppercase tracking-wide text-muted">Bun</dt><dd className="mt-1 font-mono text-sm">{diagnostics.runtime.bunVersion}</dd></div>
              <div><dt className="text-xs font-semibold uppercase tracking-wide text-muted">Helper de captura</dt><dd className="mt-1 text-sm">{diagnostics.runtime.capture.helperAvailable ? 'Archivo disponible' : 'No encontrado'}</dd></div>
              <div><dt className="text-xs font-semibold uppercase tracking-wide text-muted">Entorno Python</dt><dd className="mt-1 text-sm">{diagnostics.runtime.capture.pythonEnvironment === 'local-venv-present' ? 'Entorno local presente' : diagnostics.runtime.capture.pythonEnvironment === 'py-launcher-fallback' ? 'Usará el lanzador py' : 'No aplica'}</dd></div>
              <div><dt className="text-xs font-semibold uppercase tracking-wide text-muted">OpenAI</dt><dd className="mt-1 text-sm">{diagnostics.runtime.openAiConfigured ? 'Clave configurada' : 'Falta configurar la clave'}</dd></div>
              <div><dt className="text-xs font-semibold uppercase tracking-wide text-muted">FFmpeg / ffprobe</dt><dd className="mt-1 text-sm">{diagnostics.runtime.ffmpegPathConfigured && diagnostics.runtime.ffprobePathConfigured ? 'Rutas configuradas en el proceso' : 'Al menos una ruta no está definida explícitamente'}</dd></div>
            </dl>
          </Panel>

          <div className="mb-3 flex items-baseline justify-between gap-3">
            <h3 className="m-0 text-ink">Secuencia de eventos</h3>
            <span className="text-xs text-muted">{diagnostics.events.length} de hasta 300</span>
          </div>
          {diagnostics.events.length === 0 ? (
            <Panel><p className="m-0 text-sm text-muted">Aún no hay eventos. Las nuevas acciones aparecerán aquí.</p></Panel>
          ) : (
            <ol className="diagnostics-event-list" aria-label="Eventos recientes de diagnóstico">
              {diagnostics.events.map((event) => (
                <li key={event.id} className={`diagnostics-event diagnostics-event-${event.severity}`}>
                  <article>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                      <time dateTime={event.timestamp}>{new Date(event.timestamp).toLocaleString()}</time>
                      <span className="font-semibold uppercase">{event.severity}</span>
                      <span>{event.subsystem}</span>
                      <code>{event.event}</code>
                    </div>
                    <p className="mb-0 mt-2 text-sm font-semibold leading-5 text-ink">{event.message}</p>
                    {eventDetails(event).length > 0 || event.stderrCodes?.length || event.helperOutputPreview || event.helperStderrPreview || event.captureId ? (
                      <dl className="mt-3 grid gap-x-4 gap-y-2 text-xs sm:grid-cols-2">
                        {eventDetails(event).map(([label, value]) => (
                          <div key={label} className="min-w-0"><dt className="font-semibold text-muted">{label}</dt><dd className="mt-0.5 break-all font-mono text-ink">{value}</dd></div>
                        ))}
                        {event.stderrCodes?.length ? (
                          <div className="sm:col-span-2"><dt className="font-semibold text-muted">Resumen seguro de stderr del helper</dt><dd className="mt-0.5 space-y-1 text-ink">{event.stderrCodes.map((code) => <p key={code} className="m-0">{helperCodeLabel(code)}</p>)}</dd></div>
                        ) : null}
                        {event.helperOutputPreview ? (
                          <div className="sm:col-span-2"><dt className="font-semibold text-muted">Salida stdout inválida del helper{event.helperOutputPreviewTruncated ? ' (fragmento truncado)' : ''}</dt><dd><pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-all rounded bg-surface-muted p-2 font-mono text-xs text-ink">{event.helperOutputPreview}</pre></dd></div>
                        ) : null}
                        {event.helperStderrPreview ? (
                          <div className="sm:col-span-2"><dt className="font-semibold text-muted">Fragmento de stderr del helper{event.helperStderrPreviewTruncated ? ' (fragmento truncado)' : ''}</dt><dd><pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap break-all rounded bg-surface-muted p-2 font-mono text-xs text-ink">{event.helperStderrPreview}</pre></dd></div>
                        ) : null}
                        {event.captureId ? <div className="min-w-0"><dt className="font-semibold text-muted">Capture ID</dt><dd className="mt-0.5 break-all font-mono text-ink">{event.captureId}</dd></div> : null}
                      </dl>
                    ) : null}
                  </article>
                </li>
              ))}
            </ol>
          )}
        </>
      ) : null}
    </section>
  )
}
