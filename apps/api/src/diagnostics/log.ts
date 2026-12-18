export type DiagnosticSeverity = 'info' | 'warning' | 'error'
export type DiagnosticSubsystem = 'startup' | 'http' | 'database' | 'capture' | 'processing' | 'provider' | 'filesystem'
export type HelperDiagnosticCode =
  | 'PORTAUDIO_STATUS_FLAGS'
  | 'SYSTEM_STREAM_ERROR'
  | 'MICROPHONE_STREAM_ERROR'
  | 'SAMPLE_RATE_FALLBACK'
  | 'AUDIO_ENCODER_ERROR'
  | 'PYTHON_DEPENDENCY_MISSING'
  | 'HELPER_EXCEPTION'
  | 'HELPER_REPORTED_ERROR'
export type HelperProtocolErrorCode =
  | 'OUTPUT_UNAVAILABLE'
  | 'INVALID_JSON'
  | 'INVALID_EVENT_SCHEMA'
  | 'UNTERMINATED_EVENT'
  | 'OUTPUT_READ_FAILED'
export type HelperOutputType = 'ready' | 'meter' | 'error' | 'stopped' | 'cancelled' | 'unknown'

export interface DiagnosticEvent {
  id: number
  timestamp: string
  severity: DiagnosticSeverity
  subsystem: DiagnosticSubsystem
  event: string
  message: string
  code?: string
  captureId?: string
  method?: string
  route?: string
  status?: number
  processExitCode?: number
  durationMs?: number
  phase?: string
  helperExitCode?: number
  helperReadyReceived?: boolean
  helperEvent?: string
  helperErrorCode?: HelperDiagnosticCode
  helperExceptionType?: string
  helperNativeErrorCode?: number
  helperSourceLine?: number
  helperFunction?: string
  protocolError?: boolean
  helperProtocolErrorCode?: HelperProtocolErrorCode
  helperOutputType?: HelperOutputType
  helperOutputLineLength?: number
  helperOutputStartsWithJson?: boolean
  helperOutputPreview?: string
  helperOutputPreviewTruncated?: boolean
  helperStderrPreview?: string
  helperStderrPreviewTruncated?: boolean
  helperProtocolSchemaProblems?: string[]
  stderrCodes?: HelperDiagnosticCode[]
}

type DiagnosticInput = Omit<DiagnosticEvent, 'id' | 'timestamp'>
const MAX_EVENTS = 300

class DiagnosticLog {
  private nextId = 1
  private readonly events: DiagnosticEvent[] = []

  record(input: DiagnosticInput) {
    const event: DiagnosticEvent = { id: this.nextId++, timestamp: new Date().toISOString(), ...input }
    this.events.push(event)
    if (this.events.length > MAX_EVENTS) this.events.splice(0, this.events.length - MAX_EVENTS)

    try {
      process.stdout.write(`[MeetingNotes debug] ${JSON.stringify(event)}\n`)
    } catch {
      // Diagnostics must never interrupt the application flow.
    }
    return event
  }

  list() {
    return this.events.slice().reverse()
  }

  clear() {
    this.events.length = 0
  }
}

export const diagnostics = new DiagnosticLog()

export function redactOpenAiApiKey(value: string) {
  const configuredKey = Bun.env.OPENAI_API_KEY?.trim()
  const configuredKeyRedacted = configuredKey ? value.split(configuredKey).join('[REDACTED_OPENAI_API_KEY]') : value
  return configuredKeyRedacted.replace(/\bsk-[A-Za-z0-9_-]{12,}\b/g, '[REDACTED_OPENAI_API_KEY]')
}

export function classifyHelperDiagnostic(value: string): HelperDiagnosticCode | null {
  const message = value.toLowerCase()
  if (message.includes('portaudio status_flags')) return 'PORTAUDIO_STATUS_FLAGS'
  if (message.includes('pyaudiowpatch') && (message.includes('no está instalado') || message.includes('falta'))) return 'PYTHON_DEPENDENCY_MISSING'
  if (message.includes('error de captura (system)') || message.includes('audio de system') || message.includes('loopback') || message.includes('salida wasapi') || message.includes('salida del sistema')) return 'SYSTEM_STREAM_ERROR'
  if (message.includes('error de captura (microphone)') || message.includes('audio de microphone') || message.includes('micrófono') || message.includes('microphone')) return 'MICROPHONE_STREAM_ERROR'
  if (message.includes('no se pudo confirmar captura') || message.includes('no admite 48000')) return 'SAMPLE_RATE_FALLBACK'
  if (message.includes('ffmpeg') || message.includes('ffprobe') || message.includes('codificador')) return 'AUDIO_ENCODER_ERROR'
  if (message.includes('traceback') || message.includes('exception') || message.includes('unhandled')) return 'HELPER_EXCEPTION'
  if (message.includes('error') || message.includes('fall')) return 'HELPER_REPORTED_ERROR'
  return null
}

export function extractSafeHelperDetails(value: string) {
  const details: {
    exceptionType?: string
    nativeErrorCode?: number
    sourceLine?: number
    helperFunction?: string
  } = {}
  const exceptionMatch = value.match(/\b([A-Za-z_][A-Za-z0-9_.]*(?:Error|Exception))\b/)
  if (exceptionMatch?.[1]) {
    const exceptionName = exceptionMatch[1].split('.').at(-1)
    if (exceptionName && /^[A-Za-z_][A-Za-z0-9_]{1,39}$/.test(exceptionName)) details.exceptionType = exceptionName
  }
  const nativeErrorMatch = value.match(/(?:Errno|PaErrorCode)\s*[:= ]\s*(-?\d+)/i) ?? value.match(/\[Errno\s+(-?\d+)\]/i)
  if (nativeErrorMatch?.[1]) {
    const nativeErrorCode = Number(nativeErrorMatch[1])
    if (Number.isSafeInteger(nativeErrorCode)) details.nativeErrorCode = nativeErrorCode
  }
  const sourceMatch = value.match(/File\s+['"][^'"]+['"],\s*line\s+(\d+),\s*in\s+([A-Za-z_]\w*)/)
  if (sourceMatch?.[1] && sourceMatch[2]) {
    const sourceLine = Number(sourceMatch[1])
    if (Number.isSafeInteger(sourceLine) && sourceLine > 0) details.sourceLine = sourceLine
    if (sourceMatch[2].length <= 60) details.helperFunction = sourceMatch[2]
  }
  return details
}

export function safeRoute(path: string) {
  const route = path.split('?', 1)[0]
  if (route === '/api/health' || route === '/api/captures' || route === '/api/meetings') return route
  if (route === '/api/debug/diagnostics' || route === '/api/debug/diagnostics/clear') return route
  if (/^\/api\/captures\/[^/]+\/(stop|cancel)$/.test(route)) return route.replace(/^\/api\/captures\/[^/]+/, '/api/captures/:captureId')
  if (/^\/api\/captures\/[^/]+$/.test(route)) return '/api/captures/:captureId'
  if (/^\/api\/meetings\/[^/]+\/action-items\/[^/]+$/.test(route)) return '/api/meetings/:meetingId/action-items/:actionItemId'
  if (/^\/api\/meetings\/[^/]+\/action-items$/.test(route)) return '/api/meetings/:meetingId/action-items'
  if (/^\/api\/meetings\/[^/]+$/.test(route)) return '/api/meetings/:meetingId'
  return route.startsWith('/api/') ? '/api/:unmatched' : '/:unmatched'
}

export function safeMethod(method: string) {
  return ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'].includes(method) ? method : 'OTHER'
}
