import { z } from 'zod'

const timestampSchema = z.string().datetime()
const helperCodeSchema = z.enum([
  'PORTAUDIO_STATUS_FLAGS',
  'SYSTEM_STREAM_ERROR',
  'MICROPHONE_STREAM_ERROR',
  'SAMPLE_RATE_FALLBACK',
  'AUDIO_ENCODER_ERROR',
  'PYTHON_DEPENDENCY_MISSING',
  'HELPER_EXCEPTION',
  'HELPER_REPORTED_ERROR',
])

export const diagnosticEventSchema = z.object({
  id: z.number().int().positive(),
  timestamp: timestampSchema,
  severity: z.enum(['info', 'warning', 'error']),
  subsystem: z.enum(['startup', 'http', 'database', 'capture', 'processing', 'provider', 'filesystem']),
  event: z.string().min(1).max(80),
  message: z.string().min(1).max(240),
  code: z.string().max(80).optional(),
  captureId: z.string().regex(/^cap_[0-9a-f-]{36}$/i).optional(),
  method: z.string().max(8).optional(),
  route: z.string().max(120).optional(),
  status: z.number().int().min(100).max(599).optional(),
  processExitCode: z.number().int().optional(),
  durationMs: z.number().int().min(0).optional(),
  phase: z.string().max(80).optional(),
  helperExitCode: z.number().int().optional(),
  helperReadyReceived: z.boolean().optional(),
  helperEvent: z.enum(['ready', 'meter', 'error', 'stopped', 'cancelled', 'none']).optional(),
  helperErrorCode: helperCodeSchema.optional(),
  helperExceptionType: z.string().max(40).optional(),
  helperNativeErrorCode: z.number().int().optional(),
  helperSourceLine: z.number().int().positive().optional(),
  helperFunction: z.string().max(60).optional(),
  protocolError: z.boolean().optional(),
  helperProtocolErrorCode: z.enum(['OUTPUT_UNAVAILABLE', 'INVALID_JSON', 'INVALID_EVENT_SCHEMA', 'UNTERMINATED_EVENT', 'OUTPUT_READ_FAILED']).optional(),
  helperOutputType: z.enum(['ready', 'meter', 'error', 'stopped', 'cancelled', 'unknown']).optional(),
  helperOutputLineLength: z.number().int().min(0).optional(),
  helperOutputStartsWithJson: z.boolean().optional(),
  helperOutputPreview: z.string().max(1_000).optional(),
  helperOutputPreviewTruncated: z.boolean().optional(),
  helperStderrPreview: z.string().max(4_000).optional(),
  helperStderrPreviewTruncated: z.boolean().optional(),
  helperProtocolSchemaProblems: z.array(z.string().max(80)).max(8).optional(),
  stderrCodes: z.array(helperCodeSchema).optional(),
}).strict()

export const debugDiagnosticsSchema = z.object({
  runtime: z.object({
    platform: z.enum(['darwin', 'win32']),
    bunVersion: z.string().min(1).max(40),
    openAiConfigured: z.boolean(),
    ffmpegPathConfigured: z.boolean(),
    ffprobePathConfigured: z.boolean(),
    capture: z.object({
      helperAvailable: z.boolean(),
      pythonEnvironment: z.enum(['local-venv-present', 'py-launcher-fallback', 'not-applicable']),
    }).strict(),
  }).strict(),
  events: z.array(diagnosticEventSchema).max(300),
}).strict()

export type DiagnosticEvent = z.infer<typeof diagnosticEventSchema>
export type DebugDiagnostics = z.infer<typeof debugDiagnosticsSchema>
