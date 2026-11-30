import { z } from 'zod'

const timestampSchema = z.string().datetime()

export const outputLanguageSchema = z.enum(['es', 'en'])
export type OutputLanguage = z.infer<typeof outputLanguageSchema>

export const actionItemSchema = z.object({
  id: z.string(),
  meetingId: z.string(),
  task: z.string().min(1).max(500),
  assignee: z.string().max(120).nullable(),
  dueDateText: z.string().max(80).nullable(),
}).strict()

export const meetingListItemSchema = z.object({
  id: z.string(),
  title: z.string().max(200).nullable(),
  outputLanguage: outputLanguageSchema,
  summary: z.string().min(1).max(20_000),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
}).strict()

export const meetingDetailsSchema = meetingListItemSchema.extend({
  actionItems: z.array(actionItemSchema),
}).strict()

export const meetingListSchema = z.object({
  items: z.array(meetingListItemSchema),
  nextCursor: z.string().nullable(),
}).strict()

export const failureCodeSchema = z.enum([
  'CAPTURE_UNAVAILABLE',
  'CAPTURE_FAILED',
  'CAPTURE_INTERRUPTED',
  'AUDIO_INVALID',
  'AUDIO_MISSING',
  'OPENAI_UNAVAILABLE',
  'OPENAI_REJECTED',
  'TRANSCRIPTION_INVALID',
  'SUMMARY_INVALID',
  'AUDIO_CLEANUP_FAILED',
  'CANCEL_CLEANUP_FAILED',
  'PROCESSING_FAILED',
])

export const failedCaptureSchema = z.object({
  captureId: z.string(),
  status: z.literal('failed'),
  startedAt: timestampSchema,
  failedAt: timestampSchema,
  failureCode: failureCodeSchema,
}).strict()

export const failedCapturesSchema = z.object({
  items: z.array(failedCaptureSchema),
  nextCursor: z.string().nullable(),
}).strict()

export const captureStateSchema = z.object({
  captureId: z.string(),
  status: z.enum([
    'starting',
    'capturing',
    'stopping',
    'ready',
    'transcribing',
    'summarizing',
    'completed',
    'failed',
  ]),
  startedAt: timestampSchema,
  updatedAt: timestampSchema,
  level: z.number().min(0).max(1).optional(),
  cancelRequested: z.literal(true).optional(),
  meetingId: z.string().optional(),
  completedAt: timestampSchema.optional(),
  failedAt: timestampSchema.optional(),
  failureCode: failureCodeSchema.optional(),
}).strict().superRefine((capture, context) => {
  if (capture.cancelRequested && capture.status !== 'stopping') {
    context.addIssue({ code: 'custom', message: 'cancelRequested requiere stopping' })
  }
  if (capture.status === 'completed' && !capture.meetingId) {
    context.addIssue({ code: 'custom', message: 'completed requiere meetingId' })
  }
  if (capture.status === 'failed' && (!capture.failedAt || !capture.failureCode)) {
    context.addIssue({ code: 'custom', message: 'failed requiere metadatos de error' })
  }
  if (capture.status === 'ready' && !capture.completedAt) {
    context.addIssue({ code: 'custom', message: 'ready requiere completedAt' })
  }
})

export const processAcceptedSchema = z.object({
  captureId: z.string(),
  status: z.enum(['transcribing', 'summarizing']),
}).strict()

export const processResultSchema = z.union([processAcceptedSchema, meetingDetailsSchema])

export const healthSchema = z.object({
  ok: z.literal(true),
  service: z.literal('meetingnotes-api'),
}).strict()

export const apiErrorEnvelopeSchema = z.object({
  error: z.object({ code: z.string(), message: z.string() }).strict(),
}).strict()

export type ActionItem = z.infer<typeof actionItemSchema>
export type MeetingListItem = z.infer<typeof meetingListItemSchema>
export type MeetingListResponse = z.infer<typeof meetingListSchema>
export type MeetingDetails = z.infer<typeof meetingDetailsSchema>
export type FailedCapture = z.infer<typeof failedCaptureSchema>
export type FailedCapturesResponse = z.infer<typeof failedCapturesSchema>
export type CaptureState = z.infer<typeof captureStateSchema>
export type ProcessResult = z.infer<typeof processResultSchema>
