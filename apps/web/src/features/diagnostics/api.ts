import { debugDiagnosticsSchema } from './schemas'
import { requestJson, requestNoContent } from '../../shared/api/client'

export function getDebugDiagnostics() {
  return requestJson('/debug/diagnostics', debugDiagnosticsSchema)
}

export function clearDebugDiagnostics() {
  return requestNoContent('/debug/diagnostics/clear', { method: 'POST' })
}
