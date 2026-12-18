import type { ZodType } from 'zod'
import { apiErrorEnvelopeSchema } from './schemas'

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly detail: string | null

  constructor(status: number, code: string, detail: string | null = null) {
    super(code)
    this.status = status
    this.code = code
    this.detail = detail
    this.name = 'ApiError'
  }
}

function logApiFailure(method: string, status: number, code: string, detail?: string) {
  console.error('[MeetingNotes debug]', { subsystem: 'ui-api', event: 'request.failed', method, status, code, detail })
}

async function readResponse(response: Response): Promise<unknown> {
  try {
    return await response.json()
  } catch {
    console.error('La API respondió con un cuerpo que no es JSON.', { status: response.status })
    throw new ApiError(response.status, 'INVALID_RESPONSE')
  }
}

export async function requestJson<T>(
  path: string,
  schema: ZodType<T>,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers)
  if (init.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }

  let response: Response
  try {
    response = await fetch(`/api${path}`, {
      ...init,
      headers,
      cache: 'no-store',
      credentials: 'omit',
    })
  } catch {
    logApiFailure(init.method ?? 'GET', 0, 'NETWORK_ERROR')
    throw new ApiError(0, 'NETWORK_ERROR')
  }

  const body = await readResponse(response)
  if (!response.ok) {
    const error = apiErrorEnvelopeSchema.safeParse(body)
    const code = error.success ? error.data.error.code : 'REQUEST_FAILED'
    const detail = error.success ? error.data.error.message : undefined
    logApiFailure(init.method ?? 'GET', response.status, code, detail)
    throw new ApiError(response.status, code, detail ?? null)
  }

  const parsed = schema.safeParse(body)
  if (!parsed.success) {
    console.error('La respuesta de la API no coincide con el contrato esperado.', {
      status: response.status,
      issues: parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), code: issue.code })),
    })
    throw new ApiError(response.status, 'INVALID_RESPONSE')
  }
  return parsed.data
}

export async function requestNoContent(path: string, init: RequestInit = {}): Promise<void> {
  const headers = new Headers(init.headers)
  if (init.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }

  let response: Response
  try {
    response = await fetch(`/api${path}`, {
      ...init,
      headers,
      cache: 'no-store',
      credentials: 'omit',
    })
  } catch {
    logApiFailure(init.method ?? 'GET', 0, 'NETWORK_ERROR')
    throw new ApiError(0, 'NETWORK_ERROR')
  }

  if (response.ok) return
  const body = await readResponse(response)
  const error = apiErrorEnvelopeSchema.safeParse(body)
  const code = error.success ? error.data.error.code : 'REQUEST_FAILED'
  const detail = error.success ? error.data.error.message : undefined
  logApiFailure(init.method ?? 'GET', response.status, code, detail)
  throw new ApiError(response.status, code, detail ?? null)
}

export function describeApiError(error: unknown): string {
  const code = error instanceof ApiError ? error.code : 'REQUEST_FAILED'
  const messages: Record<string, string> = {
    NETWORK_ERROR: 'No se pudo conectar con la API local. Comprueba que esté iniciada.',
    ORIGIN_NOT_ALLOWED: 'La aplicación se abrió desde un origen no permitido. Usa la dirección local de Vite.',
    INVALID_REQUEST: 'La solicitud no coincide con los datos esperados. Revisa los campos e inténtalo de nuevo.',
    NOT_FOUND: 'El elemento solicitado ya no está disponible. Actualiza la vista.',
    CONFLICT: 'El estado cambió en otra operación. Actualiza la vista antes de continuar.',
    CAPTURE_ACTIVE: 'Ya hay una captura activa en este equipo.',
    CAPTURE_NOT_READY: 'La captura todavía no está lista para esa acción.',
    CAPTURE_FAILED: 'La captura falló. Consulta las capturas fallidas para reintentar.',
    CAPTURE_INTERRUPTED: 'La captura se interrumpió. Consulta las capturas fallidas para reintentar.',
    CAPTURE_UNAVAILABLE: 'No se pudo iniciar la captura. Revisa los permisos de audio del sistema.',
    AUDIO_MISSING: 'No se encontró el audio local para procesar.',
    AUDIO_INVALID: 'El audio capturado no se pudo validar.',
    AUDIO_DELETE_FAILED: 'No se pudo eliminar el audio local. Puedes volver a intentarlo.',
    AUDIO_CLEANUP_FAILED: 'No se pudo completar el procesamiento. El audio queda disponible para reintentar.',
    CANCEL_CLEANUP_FAILED: 'No se pudo descartar el audio parcial. La captura quedó disponible en Capturas fallidas para eliminarla.',
    OPENAI_NOT_CONFIGURED: 'Falta configurar OpenAI en la API local.',
    OPENAI_UNAVAILABLE: 'OpenAI no está disponible. El audio fallido queda para reintentar.',
    OPENAI_REJECTED: 'OpenAI no pudo procesar esta captura. El audio fallido queda para reintentar.',
    TRANSCRIPTION_INVALID: 'No se pudo validar el resultado del procesamiento.',
    SUMMARY_INVALID: 'No se pudo validar el resumen generado.',
    PROCESSING_FAILED: 'Falló el procesamiento. El audio queda disponible para reintentar.',
    INTERNAL_ERROR: 'Ocurrió un error local inesperado. Actualiza la vista e inténtalo de nuevo.',
    INVALID_RESPONSE: 'La API no devolvió una respuesta válida. Comprueba que siga activa y vuelve a consultar el estado antes de continuar.',
    REQUEST_FAILED: 'La solicitud no se pudo completar. Actualiza la vista e inténtalo de nuevo.',
  }
  return messages[code] ?? messages.REQUEST_FAILED
}
