import {
  captureStateSchema,
  failedCapturesSchema,
  healthSchema,
  processResultSchema,
  type CaptureState,
  type FailedCapturesResponse,
  type OutputLanguage,
  type ProcessResult,
} from '../../shared/api/schemas'
import { requestJson, requestNoContent } from '../../shared/api/client'

export function getApiHealth() {
  return requestJson('/health', healthSchema)
}

export function startCapture() {
  return requestJson('/captures', captureStateSchema, { method: 'POST' })
}

export function getCapture(captureId: string) {
  return requestJson(`/captures/${encodeURIComponent(captureId)}`, captureStateSchema)
}

export function stopCapture(captureId: string) {
  return requestJson(`/captures/${encodeURIComponent(captureId)}/stop`, captureStateSchema, { method: 'POST' })
}

export function cancelCapture(captureId: string): Promise<CaptureState> {
  return requestJson(`/captures/${encodeURIComponent(captureId)}/cancel`, captureStateSchema, { method: 'POST' })
}

export function listFailedCaptures(cursor: string | null): Promise<FailedCapturesResponse> {
  const query = new URLSearchParams({ status: 'failed', limit: '20' })
  if (cursor) query.set('cursor', cursor)
  return requestJson(`/captures?${query.toString()}`, failedCapturesSchema)
}

export function deleteFailedCapture(captureId: string) {
  return requestNoContent(`/captures/${encodeURIComponent(captureId)}`, { method: 'DELETE' })
}

export function processCapture(input: {
  captureId: string
  outputLanguage: OutputLanguage
  title?: string
}): Promise<ProcessResult> {
  return requestJson('/meetings', processResultSchema, {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

export type { CaptureState }
