import { z } from 'zod'

const isoTimestamp = z.string().datetime()
const actionItemSchema = z.object({
  id: z.string(),
  meetingId: z.string(),
  task: z.string().min(1).max(500),
  assignee: z.string().max(120).nullable(),
  dueDateText: z.string().max(80).nullable(),
}).strict()

export const meetingListItemSchema = z.object({
  id: z.string(),
  title: z.string().max(200).nullable(),
  outputLanguage: z.enum(['es', 'en']),
  summary: z.string().min(1).max(20_000),
  createdAt: isoTimestamp,
  updatedAt: isoTimestamp,
}).strict()

export const meetingDetailsSchema = meetingListItemSchema.extend({ actionItems: z.array(actionItemSchema) }).strict()

export const failedCaptureSchema = z.object({
  captureId: z.string(),
  status: z.literal('failed'),
  startedAt: isoTimestamp,
  failedAt: isoTimestamp,
  failureCode: z.enum([
    'CAPTURE_UNAVAILABLE', 'CAPTURE_FAILED', 'CAPTURE_INTERRUPTED', 'AUDIO_INVALID', 'AUDIO_MISSING',
    'OPENAI_UNAVAILABLE', 'OPENAI_REJECTED', 'TRANSCRIPTION_INVALID', 'SUMMARY_INVALID',
    'AUDIO_CLEANUP_FAILED', 'CANCEL_CLEANUP_FAILED', 'PROCESSING_FAILED',
  ]),
}).strict()

export const captureStateSchema = z.object({
  captureId: z.string(),
  status: z.enum(['starting', 'capturing', 'stopping', 'ready', 'transcribing', 'summarizing', 'completed', 'failed']),
  startedAt: isoTimestamp,
  updatedAt: isoTimestamp,
  level: z.number().min(0).max(1).optional(),
  cancelRequested: z.literal(true).optional(),
  meetingId: z.string().optional(),
  completedAt: isoTimestamp.optional(),
  failedAt: isoTimestamp.optional(),
  failureCode: failedCaptureSchema.shape.failureCode.optional(),
}).strict().superRefine((value, context) => {
  if (value.cancelRequested && value.status !== 'stopping') context.addIssue({ code: 'custom', message: 'cancelRequested requiere stopping' })
  if (value.status === 'completed' && !value.meetingId) context.addIssue({ code: 'custom', message: 'completed capture requires meetingId' })
  if (value.status === 'failed' && (!value.failedAt || !value.failureCode)) context.addIssue({ code: 'custom', message: 'failed capture requires failure metadata' })
  if (value.status === 'ready' && !value.completedAt) context.addIssue({ code: 'custom', message: 'ready capture requires completedAt' })
})

export const acceptedProcessingSchema = z.object({
  captureId: z.string(),
  status: z.enum(['transcribing', 'summarizing']),
}).strict()

export const diagnosticsEventSchema = z.object({
  id: z.number().int().positive(),
  timestamp: isoTimestamp,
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
  helperErrorCode: z.enum([
    'PORTAUDIO_STATUS_FLAGS', 'SYSTEM_STREAM_ERROR', 'MICROPHONE_STREAM_ERROR',
    'SAMPLE_RATE_FALLBACK', 'AUDIO_ENCODER_ERROR', 'PYTHON_DEPENDENCY_MISSING', 'HELPER_EXCEPTION', 'HELPER_REPORTED_ERROR',
  ]).optional(),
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
  stderrCodes: z.array(z.enum([
    'PORTAUDIO_STATUS_FLAGS', 'SYSTEM_STREAM_ERROR', 'MICROPHONE_STREAM_ERROR',
    'SAMPLE_RATE_FALLBACK', 'AUDIO_ENCODER_ERROR', 'PYTHON_DEPENDENCY_MISSING', 'HELPER_EXCEPTION', 'HELPER_REPORTED_ERROR',
  ])).optional(),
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
  events: z.array(diagnosticsEventSchema).max(300),
}).strict()

export const meetingListSchema = z.object({
  items: z.array(meetingListItemSchema),
  nextCursor: z.string().nullable(),
}).strict()

export const failedCapturesSchema = z.object({
  items: z.array(failedCaptureSchema),
  nextCursor: z.string().nullable(),
}).strict()
