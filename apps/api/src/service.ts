import { randomUUID } from 'node:crypto'
import { readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { AppConfig } from './config'
import { inspectAudio, removeOrphanAudioSegments } from './captures/audio'
import { NativeCapture } from './captures/native-capture'
import type { CaptureRow, OutputLanguage } from './db/schema'
import { Repository, type ActionItemResult, type Cursor, type MeetingResult, type StagedResult } from './db/repository'
import { AppError } from './http/errors'
import { classifyHelperDiagnostic, diagnostics } from './diagnostics/log'
import { decodeCursor, encodeCursor } from './http/cursor'
import {
  acceptedProcessingSchema,
  captureStateSchema,
  debugDiagnosticsSchema,
  failedCapturesSchema,
  meetingDetailsSchema,
  meetingListSchema,
  meetingListItemSchema,
} from './http/response-schemas'
import { OpenAiClient } from './openai/openai-client'

const failedAudioFilename = /^MeetingNotes-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}-[a-f0-9]{8}\.(?:mp3|wav)$/

function isoTime(timestamp: number | null) {
  return timestamp === null ? null : new Date(timestamp).toISOString()
}

async function fileExists(path: string) {
  return Bun.file(path).exists()
}

function isMissingFile(error: unknown) {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT'
}

function normalizedTitle(value: string | undefined) {
  const title = value?.trim() ?? ''
  return title || null
}

export class MeetingNotesService {
  private readonly repository: Repository
  private readonly nativeCapture = new NativeCapture()
  private readonly openAi: OpenAiClient
  private activeCaptureId: string | null = null
  private readonly processingCaptureIds = new Set<string>()

  constructor(repository: Repository, config: AppConfig) {
    this.repository = repository
    this.openAi = new OpenAiClient(config.openAiApiKey)
    this.config = config
  }

  private readonly config: AppConfig

  async recoverOnStartup() {
    const recoveryStartedAt = Date.now()
    diagnostics.record({ severity: 'info', subsystem: 'startup', event: 'recovery.started', message: 'Se inició la recuperación del estado local.' })
    const now = Date.now()
    const interrupted = this.repository.listCapturesByStatuses(['starting', 'capturing', 'stopping'])
    for (const capture of interrupted) {
      if (capture.status === 'stopping' && capture.cancelRequestedAt !== null) {
        const removed = await this.removeCaptureAudio(capture.audioFilename)
        if (removed) {
          this.repository.deleteCapture(capture.id)
        } else {
          this.repository.updateCapture(capture.id, {
            status: 'failed', cancelRequestedAt: null, failedAt: now, updatedAt: now, failureCode: 'CANCEL_CLEANUP_FAILED',
          })
        }
        continue
      }
      await this.removeCaptureAudio(capture.audioFilename)
      this.repository.updateCapture(capture.id, {
        status: 'failed', audioFilename: null, failedAt: now, updatedAt: now, failureCode: 'CAPTURE_INTERRUPTED',
      })
    }

    const ready = this.repository.listCapturesByStatuses(['ready'])
    for (const capture of ready) {
      if (!capture.audioFilename || !(await fileExists(this.audioPath(capture.audioFilename)))) {
        this.repository.updateCapture(capture.id, {
          status: 'failed', audioFilename: null, failedAt: now, updatedAt: now, failureCode: 'AUDIO_MISSING',
        })
      }
    }

    const processing = this.repository.listCapturesByStatuses(['transcribing', 'summarizing'])
    for (const capture of processing) {
      const staged = this.repository.getStaging(capture.id)
      const audioPresent = capture.audioFilename !== null && await fileExists(this.audioPath(capture.audioFilename))
      if (staged && !audioPresent) {
        try { this.repository.finishStaged(capture, Date.now()) } catch { /* GET can retry finalization while staging remains. */ }
      } else {
        this.repository.discardStaging(capture.id)
        this.repository.updateCapture(capture.id, {
          status: 'failed', failedAt: now, updatedAt: now,
          failureCode: audioPresent ? 'PROCESSING_FAILED' : 'AUDIO_MISSING',
          audioFilename: audioPresent ? capture.audioFilename : null,
        })
      }
    }

    for (const capture of this.repository.listCapturesByStatuses(['failed'])) {
      if (capture.failureCode !== 'CANCEL_CLEANUP_FAILED' && capture.audioFilename && !(await fileExists(this.audioPath(capture.audioFilename)))) {
        this.repository.updateCapture(capture.id, {
          audioFilename: null, failureCode: 'AUDIO_MISSING', updatedAt: now,
        })
      }
    }

    await this.removeOrphanAudio()
    diagnostics.record({ severity: 'info', subsystem: 'startup', event: 'recovery.completed', message: 'Terminó la recuperación del estado local.', durationMs: Date.now() - recoveryStartedAt })
  }

  async startCapture() {
    const active = this.repository.listCapturesByStatuses(['starting', 'capturing', 'stopping'])
    if (active.length > 0 || this.activeCaptureId) {
      throw new AppError(409, 'CAPTURE_ACTIVE', 'Ya hay una captura activa en este equipo.')
    }
    const captureId = `cap_${randomUUID()}`
    const now = Date.now()
    diagnostics.record({ severity: 'info', subsystem: 'capture', event: 'capture.start.requested', message: 'Se solicitó iniciar una captura.', captureId })
    this.repository.createCapture(captureId, now)
    this.activeCaptureId = captureId
    try {
      await this.nativeCapture.start(
        this.config.failedAudioDirectory,
        (event) => this.onHelperEvent(captureId, event),
        (session, exitCode) => this.onHelperExit(captureId, session, exitCode),
        captureId,
      )
    } catch {
      this.activeCaptureId = null
      this.repository.updateCapture(captureId, {
        status: 'failed', failedAt: Date.now(), updatedAt: Date.now(), failureCode: 'CAPTURE_UNAVAILABLE',
      })
      diagnostics.record({ severity: 'error', subsystem: 'capture', event: 'capture.helper.spawn_failed', message: 'No se pudo iniciar el proceso auxiliar de captura.', code: 'CAPTURE_UNAVAILABLE', phase: 'helper_spawn', captureId })
    }
    const capture = this.requireCapture(captureId)
    return captureStateSchema.parse(this.captureDto(capture))
  }

  async stopCapture(captureId: string) {
    const capture = this.requireCapture(captureId)
    if (capture.status !== 'starting' && capture.status !== 'capturing') {
      throw new AppError(409, 'CAPTURE_NOT_READY', 'La captura no se puede detener en su estado actual.')
    }
    const claimed = this.repository.compareAndSetCapture(captureId, ['starting', 'capturing'], {
      status: 'stopping', cancelRequestedAt: null, failureCode: null, updatedAt: Date.now(),
    })
    if (!claimed) throw new AppError(409, 'CAPTURE_NOT_READY', 'La captura cambió mientras se detenía.')
    diagnostics.record({ severity: 'info', subsystem: 'capture', event: 'capture.stop.requested', message: 'Se solicitó detener la captura.', captureId })
    if (this.activeCaptureId !== captureId) {
      await this.markCaptureFailure(captureId, 'CAPTURE_INTERRUPTED', true)
    } else {
      try { await this.nativeCapture.stop() } catch { await this.markCaptureFailure(captureId, 'CAPTURE_INTERRUPTED', true) }
    }
    const afterStop = this.requireCapture(captureId)
    if (afterStop.status === 'stopping') await this.markCaptureFailure(captureId, 'CAPTURE_INTERRUPTED', true)
    return this.captureDto(this.requireCapture(captureId))
  }

  async cancelCapture(captureId: string) {
    const capture = this.requireCapture(captureId)
    if (capture.status === 'stopping' && capture.cancelRequestedAt === null) {
      throw new AppError(409, 'CAPTURE_NOT_READY', 'La captura ya se está deteniendo.')
    }
    if (capture.status !== 'starting' && capture.status !== 'capturing' && !(capture.status === 'stopping' && capture.cancelRequestedAt !== null)) {
      throw new AppError(409, 'CAPTURE_NOT_READY', 'La captura no se puede cancelar en su estado actual.')
    }

    if (capture.status !== 'stopping') {
      const claimed = this.repository.compareAndSetCapture(captureId, ['starting', 'capturing'], {
        status: 'stopping', cancelRequestedAt: Date.now(), failureCode: null, updatedAt: Date.now(),
      })
      if (!claimed) throw new AppError(409, 'CAPTURE_NOT_READY', 'La captura cambió mientras se cancelaba.')
    }

    const stopping = this.requireCapture(captureId)
    const accepted = captureStateSchema.parse(this.captureDto(stopping))
    diagnostics.record({ severity: 'info', subsystem: 'capture', event: 'capture.cancel.requested', message: 'Se solicitó cancelar la captura y descartar el audio parcial.', captureId })

    if (this.activeCaptureId === captureId) {
      void this.nativeCapture.cancel()
        .catch(() => undefined)
        .then(async () => {
          const remaining = this.repository.findCapture(captureId)
          if (remaining?.status === 'stopping' && remaining.cancelRequestedAt !== null) {
            await this.finishCancellation(captureId, remaining.audioFilename)
          }
        })
        .catch(() => undefined)
    } else {
      void this.finishCancellation(captureId, stopping.audioFilename).catch(() => undefined)
    }

    return accepted
  }

  async shutdown() {
    const captureId = this.activeCaptureId
    if (!captureId) return
    const capture = this.repository.findCapture(captureId)
    if (capture?.status === 'stopping' && capture.cancelRequestedAt !== null) {
      try { await this.nativeCapture.cancel() } catch { /* Startup recovery completes or retains cancellation cleanup. */ }
      return
    }
    if (!capture || (capture.status !== 'starting' && capture.status !== 'capturing')) return
    this.repository.updateCapture(captureId, { status: 'stopping', updatedAt: Date.now() })
    try { await this.nativeCapture.stop() } catch { await this.markCaptureFailure(captureId, 'CAPTURE_INTERRUPTED', true) }
    const afterStop = this.repository.findCapture(captureId)
    if (afterStop?.status === 'stopping') await this.markCaptureFailure(captureId, 'CAPTURE_INTERRUPTED', true)
  }

  async getCapture(captureId: string) {
    let capture = this.requireCapture(captureId)
    if (capture.status === 'summarizing') {
      const staged = this.repository.getStaging(captureId)
      const present = capture.audioFilename ? await fileExists(this.audioPath(capture.audioFilename)) : false
      if (staged && !present) {
        try {
          this.repository.finishStaged(capture, Date.now())
          diagnostics.record({ severity: 'info', subsystem: 'database', event: 'processing.finalization.recovered', message: 'Se finalizó el resultado estructurado pendiente durante la consulta.', captureId, phase: 'database_commit' })
          capture = this.requireCapture(captureId)
        } catch {
          // Keep staging private; a later poll or process restart can retry the transaction.
          diagnostics.record({ severity: 'warning', subsystem: 'database', event: 'processing.finalization.deferred', message: 'La finalización sigue pendiente para una consulta posterior o un reinicio.', code: 'FINALIZATION_PENDING', captureId, phase: 'database_commit' })
          capture = this.requireCapture(captureId)
        }
      } else if (!staged && !this.processingCaptureIds.has(captureId)) {
        await this.markProcessingFailure(captureId, present ? 'PROCESSING_FAILED' : 'AUDIO_MISSING')
        capture = this.requireCapture(captureId)
      }
    }
    return this.captureDto(capture)
  }

  async listFailedCaptures(limit: number, cursorValue?: string) {
    const cursor = decodeCursor(cursorValue)
    const visible: CaptureRow[] = []
    let scanCursor: Cursor | null = cursor
    let exhausted = false
    const scanSize = 100

    while (visible.length <= limit && !exhausted) {
      const batch = this.repository.listFailedCaptures(scanSize, scanCursor)
      if (batch.length === 0) {
        exhausted = true
        break
      }
      for (const capture of batch) {
        const failedAt = capture.failedAt ?? capture.updatedAt
        scanCursor = { timestamp: failedAt, id: capture.id }
        if (capture.audioFilename && (capture.failureCode === 'CANCEL_CLEANUP_FAILED' || await fileExists(this.audioPath(capture.audioFilename)))) visible.push(capture)
        else if (capture.audioFilename) this.repository.updateCapture(capture.id, { audioFilename: null, failureCode: 'AUDIO_MISSING' })
        if (visible.length > limit) break
      }
      if (batch.length < scanSize) exhausted = true
    }

    const items = visible.slice(0, limit).map((capture) => ({
      captureId: capture.id,
      status: 'failed' as const,
      startedAt: isoTime(capture.startedAt),
      failedAt: isoTime(capture.failedAt ?? capture.updatedAt),
      failureCode: capture.audioFilename?.toLowerCase().endsWith('.wav')
        ? 'AUDIO_INVALID'
        : capture.failureCode ?? 'PROCESSING_FAILED',
    }))
    const last = visible[limit - 1]
    const nextCursor = (!exhausted || visible.length > limit) && last
      ? encodeCursor({ timestamp: last.failedAt ?? last.updatedAt, id: last.id })
      : null
    return failedCapturesSchema.parse({ items, nextCursor })
  }

  async deleteFailedCapture(captureId: string) {
    const capture = this.requireCapture(captureId)
    if (capture.status !== 'failed') throw new AppError(409, 'CONFLICT', 'Solo se pueden eliminar capturas fallidas.')
    if (capture.audioFilename) {
      try { await rm(this.audioPath(capture.audioFilename)) } catch (error) {
        if (!isMissingFile(error)) throw new AppError(500, 'AUDIO_DELETE_FAILED', 'No se pudo eliminar el audio local.')
      }
    }
    this.repository.deleteCapture(captureId)
    diagnostics.record({ severity: 'info', subsystem: 'capture', event: 'capture.failed_audio.deleted', message: 'Se eliminó manualmente una captura fallida.', captureId })
  }

  debugDiagnostics() {
    return debugDiagnosticsSchema.parse({
      runtime: {
        platform: process.platform,
        bunVersion: Bun.version,
        openAiConfigured: this.openAi.configured,
        ffmpegPathConfigured: Boolean(Bun.env.MEETINGNOTES_FFMPEG_PATH?.trim()),
        ffprobePathConfigured: Boolean(Bun.env.MEETINGNOTES_FFPROBE_PATH?.trim()),
        capture: this.nativeCapture.runtimeSummary(),
      },
      events: diagnostics.list(),
    })
  }

  clearDebugDiagnostics() {
    diagnostics.clear()
    diagnostics.record({ severity: 'info', subsystem: 'startup', event: 'diagnostics.cleared', message: 'Se limpió el registro temporal de diagnóstico.' })
  }

  async startProcessing(input: { captureId: string; outputLanguage: OutputLanguage; title?: string }) {
    const capture = this.requireCapture(input.captureId)
    const requestedTitle = normalizedTitle(input.title)
    const sameRequest = capture.outputLanguage === input.outputLanguage && capture.requestedTitle === requestedTitle

    if (capture.status === 'completed') {
      if (!sameRequest) throw new AppError(409, 'CONFLICT', 'La captura ya se procesó con otros parámetros.')
      const meeting = this.repository.findMeetingByCapture(capture.id)
      if (!meeting) throw new AppError(500, 'INTERNAL_ERROR', 'No se encontró el resultado local de la captura.')
      return { status: 200 as const, body: await this.meetingDto(meeting) }
    }

    if (capture.status === 'transcribing' || capture.status === 'summarizing') {
      if (!sameRequest) throw new AppError(409, 'CONFLICT', 'La captura ya se está procesando con otros parámetros.')
      return { status: 202 as const, body: acceptedProcessingSchema.parse({ captureId: capture.id, status: capture.status }) }
    }

    if (capture.status === 'starting' || capture.status === 'capturing' || capture.status === 'stopping') {
      throw new AppError(409, 'CAPTURE_NOT_READY', 'La captura todavía no está lista para procesar.')
    }
    if (capture.failureCode === 'CANCEL_CLEANUP_FAILED') {
      throw new AppError(409, 'CAPTURE_NOT_READY', 'El audio parcial no se puede procesar. Elimínalo desde Capturas fallidas.')
    }
    if (capture.status !== 'ready' && capture.status !== 'failed') {
      throw new AppError(409, 'CAPTURE_NOT_READY', 'La captura no está lista para procesar.')
    }
    if (!capture.audioFilename || !(await fileExists(this.audioPath(capture.audioFilename)))) {
      this.repository.updateCapture(capture.id, { status: 'failed', audioFilename: null, failedAt: Date.now(), failureCode: 'AUDIO_MISSING' })
      throw new AppError(409, 'AUDIO_MISSING', 'No se encontró el audio local para procesar.')
    }
    if (capture.audioFilename.toLowerCase().endsWith('.wav')) {
      throw new AppError(409, 'AUDIO_INVALID', 'Las capturas WAV anteriores no se pueden reintentar; elimínalas desde Capturas fallidas.')
    }
    if (!this.openAi.configured) throw new AppError(503, 'OPENAI_NOT_CONFIGURED', 'La API local no tiene configurada la clave de OpenAI.')

    const now = Date.now()
    const claimed = this.repository.compareAndSetCapture(capture.id, ['ready', 'failed'], {
      status: 'transcribing', outputLanguage: input.outputLanguage, requestedTitle,
      failureCode: null, failedAt: null, updatedAt: now,
    })
    if (!claimed) {
      const latest = this.requireCapture(capture.id)
      if (latest.status === 'transcribing' || latest.status === 'summarizing') {
        return { status: 202 as const, body: acceptedProcessingSchema.parse({ captureId: latest.id, status: latest.status }) }
      }
      throw new AppError(409, 'CONFLICT', 'La captura cambió mientras se iniciaba el procesamiento.')
    }
    this.processingCaptureIds.add(capture.id)
    diagnostics.record({ severity: 'info', subsystem: 'processing', event: 'processing.accepted', message: 'Se aceptó el procesamiento de la captura.', code: 'transcribing', captureId: capture.id })
    void (async () => {
      try { await this.processCapture(capture.id) } catch (error) {
        const failureCode = error instanceof AppError ? error.code : 'PROCESSING_FAILED'
        diagnostics.record({ severity: 'error', subsystem: 'processing', event: 'processing.background_failed', message: 'El trabajo asíncrono terminó con un error no recuperado por su etapa interna.', code: failureCode, captureId: capture.id, phase: 'background_workflow' })
        await this.markProcessingFailure(capture.id, 'PROCESSING_FAILED').catch(() => undefined)
      } finally {
        this.processingCaptureIds.delete(capture.id)
      }
    })()
    return { status: 202 as const, body: acceptedProcessingSchema.parse({ captureId: capture.id, status: 'transcribing' }) }
  }

  async listMeetings(limit: number, cursorValue?: string) {
    const rows = this.repository.listMeetings(limit + 1, decodeCursor(cursorValue))
    const page = rows.slice(0, limit)
    const last = page.at(-1)
    const nextCursor = rows.length > limit && last
      ? encodeCursor({ timestamp: last.createdAt, id: last.id })
      : null
    return meetingListSchema.parse({
      items: page.map((meeting) => this.meetingListDto(meeting)),
      nextCursor,
    })
  }

  async getMeeting(meetingId: string) {
    const meeting = this.repository.findMeeting(meetingId)
    if (!meeting) throw new AppError(404, 'NOT_FOUND', 'La reunión no existe.')
    return this.meetingDto(meeting)
  }

  async updateMeeting(meetingId: string, patch: { title?: string | null; summary?: string }) {
    if (!this.repository.findMeeting(meetingId)) throw new AppError(404, 'NOT_FOUND', 'La reunión no existe.')
    const update: { title?: string | null; summary?: string } = {}
    if ('title' in patch) update.title = patch.title?.trim() || null
    if (patch.summary !== undefined) update.summary = patch.summary.trim()
    this.repository.updateMeeting(meetingId, update, Date.now())
    return this.getMeeting(meetingId)
  }

  async addActionItem(meetingId: string, input: Omit<ActionItemResult, 'id' | 'meetingId'>) {
    if (!this.repository.findMeeting(meetingId)) throw new AppError(404, 'NOT_FOUND', 'La reunión no existe.')
    this.repository.addActionItem({ id: `action_${randomUUID()}`, meetingId, ...input })
    return this.getMeeting(meetingId)
  }

  async updateActionItem(meetingId: string, actionItemId: string, patch: Partial<Omit<ActionItemResult, 'id' | 'meetingId'>>) {
    const item = this.repository.findActionItem(actionItemId)
    if (!item || item.meetingId !== meetingId) throw new AppError(404, 'NOT_FOUND', 'El pendiente no existe.')
    this.repository.updateActionItem(actionItemId, patch)
    return this.getMeeting(meetingId)
  }

  async deleteMeeting(meetingId: string) {
    if (!this.repository.findMeeting(meetingId)) throw new AppError(404, 'NOT_FOUND', 'La reunión no existe.')
    this.repository.deleteMeeting(meetingId)
  }

  private async processCapture(captureId: string) {
    let capture = this.repository.findCapture(captureId)
    if (!capture || !capture.audioFilename || !capture.outputLanguage) return
    const outputLanguage = capture.outputLanguage
    const audioPath = this.audioPath(capture.audioFilename)
    let phase = 'audio_validation'
    const startedAt = Date.now()
    let phaseStartedAt = startedAt
    diagnostics.record({ severity: 'info', subsystem: 'processing', event: 'processing.started', message: 'Se inició la validación y el procesamiento del audio local.', captureId, phase })
    try {
      const audioInfo = await inspectAudio(audioPath)
      diagnostics.record({ severity: 'info', subsystem: 'processing', event: 'processing.audio_validated', message: 'El archivo de audio pasó la validación.', captureId, phase, durationMs: Date.now() - phaseStartedAt })
      phase = 'transcription'
      phaseStartedAt = Date.now()
      diagnostics.record({ severity: 'info', subsystem: 'provider', event: 'processing.transcription.started', message: 'Se inició la transcripción con OpenAI.', captureId, phase })
      const transcript = await this.openAi.transcribe(audioPath, audioInfo)
      diagnostics.record({ severity: 'info', subsystem: 'provider', event: 'processing.transcription.completed', message: 'Terminó la transcripción; el texto permanece en memoria.', captureId, phase, durationMs: Date.now() - phaseStartedAt })
      phase = 'state_transition_to_summary'
      phaseStartedAt = Date.now()
      this.repository.updateCapture(captureId, { status: 'summarizing', updatedAt: Date.now() })
      capture = this.requireCapture(captureId)
      phase = 'summary_generation'
      phaseStartedAt = Date.now()
      diagnostics.record({ severity: 'info', subsystem: 'provider', event: 'processing.summary.started', message: 'Se inició la generación estructurada de notas con OpenAI.', captureId, phase })
      const notes = await this.openAi.generateNotes(transcript, outputLanguage)
      diagnostics.record({ severity: 'info', subsystem: 'provider', event: 'processing.summary.completed', message: 'OpenAI devolvió notas que pasaron la validación estructurada.', captureId, phase, durationMs: Date.now() - phaseStartedAt })
      const staged: StagedResult = {
        summary: notes.summary,
        actionItems: notes.actionItems.map((item) => ({
          task: item.task,
          assignee: item.assignee,
          dueDateText: item.dueDateText,
        })),
      }
      phase = 'database_staging'
      phaseStartedAt = Date.now()
      diagnostics.record({ severity: 'info', subsystem: 'database', event: 'processing.staging.started', message: 'Se están guardando temporalmente el resumen y los pendientes validados.', captureId, phase })
      this.repository.putStaging(captureId, staged, Date.now())

      phase = 'audio_cleanup'
      diagnostics.record({ severity: 'info', subsystem: 'filesystem', event: 'processing.staging.saved', message: 'Se guardó temporalmente el resultado estructurado antes de limpiar el audio.', captureId, phase: 'database_staging', durationMs: Date.now() - phaseStartedAt })
      phaseStartedAt = Date.now()
      try { await rm(audioPath) } catch (error) {
        if (!isMissingFile(error)) {
          if (await fileExists(audioPath)) {
            this.repository.discardStaging(captureId)
            await this.markProcessingFailure(captureId, 'AUDIO_CLEANUP_FAILED')
            diagnostics.record({ severity: 'error', subsystem: 'filesystem', event: 'processing.audio_cleanup.failed', message: 'No se pudo borrar el audio local después de generar las notas.', code: 'AUDIO_CLEANUP_FAILED', captureId, phase })
            return
          }
        }
      }
      diagnostics.record({ severity: 'info', subsystem: 'filesystem', event: 'processing.audio_cleanup.completed', message: 'Se confirmó la ausencia del audio local antes de publicar las notas.', captureId, phase, durationMs: Date.now() - phaseStartedAt })

      try {
        this.repository.finishStaged(this.requireCapture(captureId), Date.now())
      } catch {
        // Keep the private staging row so the next status poll or restart can finish atomically.
        diagnostics.record({ severity: 'warning', subsystem: 'database', event: 'processing.finalization.deferred', message: 'La finalización quedó pendiente para la siguiente consulta o reinicio.', code: 'FINALIZATION_PENDING', captureId, phase: 'database_commit' })
        return
      }
      diagnostics.record({ severity: 'info', subsystem: 'processing', event: 'processing.completed', message: 'Terminó el procesamiento y se publicaron las notas.', captureId, durationMs: Date.now() - startedAt })
    } catch (error) {
      const staged = this.repository.getStaging(captureId)
      if (staged) {
        const current = this.repository.findCapture(captureId)
        const audioPresent = current?.audioFilename ? await fileExists(this.audioPath(current.audioFilename)) : false
        if (!audioPresent && current) {
          try {
            this.repository.finishStaged(current, Date.now())
            diagnostics.record({ severity: 'info', subsystem: 'database', event: 'processing.finalization.recovered', message: 'Se publicó el resultado desde el staging después de confirmar que el audio ya no existe.', captureId, phase: 'database_commit' })
            return
          } catch {
            diagnostics.record({ severity: 'warning', subsystem: 'database', event: 'processing.finalization.deferred', message: 'La finalización del resultado desde staging quedó pendiente.', code: 'FINALIZATION_PENDING', captureId, phase: 'database_commit' })
            return
          }
        }
        this.repository.discardStaging(captureId)
      }
      const current = this.repository.findCapture(captureId)
      if (current?.audioFilename && !(await fileExists(this.audioPath(current.audioFilename)))) {
        diagnostics.record({ severity: 'error', subsystem: 'filesystem', event: 'processing.audio_missing', message: 'El archivo de audio ya no está disponible durante el procesamiento.', code: 'AUDIO_MISSING', captureId, phase })
        await this.markProcessingFailure(captureId, 'AUDIO_MISSING')
        return
      }
      const failureCode = error instanceof AppError ? error.code : 'PROCESSING_FAILED'
      await this.markProcessingFailure(captureId, failureCode)
      diagnostics.record({
        severity: 'error',
        subsystem: phase === 'transcription' || phase === 'summary_generation' ? 'provider' : 'processing',
        event: 'processing.failed', message: 'Falló una etapa del procesamiento de la captura.',
        code: failureCode, captureId, phase, durationMs: Date.now() - startedAt,
      })
    }
  }

  private async markProcessingFailure(captureId: string, code: string) {
    const current = this.repository.findCapture(captureId)
    if (!current || current.status === 'completed') return
    const now = Date.now()
    this.repository.updateCapture(captureId, { status: 'failed', failedAt: now, updatedAt: now, failureCode: code })
  }

  private async onHelperEvent(captureId: string, event: import('./captures/events').HelperEvent) {
    const capture = this.repository.findCapture(captureId)
    if (!capture || capture.status === 'failed') return
    if (capture.status === 'stopping' && capture.cancelRequestedAt !== null && event.type !== 'ready') return
    const now = Date.now()
    if (event.type === 'ready') {
      this.repository.updateCapture(captureId, {
        status: capture.status === 'stopping' ? 'stopping' : 'capturing',
        audioFilename: event.fileName,
        updatedAt: now,
      })
      diagnostics.record({ severity: 'info', subsystem: 'capture', event: 'capture.helper.ready', message: 'El helper inició los flujos de audio y está listo.', captureId })
    } else if (event.type === 'error') {
      diagnostics.record({
        severity: 'error', subsystem: 'capture', event: 'capture.helper.reported_error',
        message: 'El helper reportó un fallo durante la captura.', code: 'CAPTURE_FAILED',
        captureId, helperErrorCode: classifyHelperDiagnostic(event.message) ?? 'HELPER_REPORTED_ERROR',
      })
      await this.markCaptureFailure(captureId, 'CAPTURE_FAILED', true)
    }
  }

  private async onHelperExit(captureId: string, session: import('./captures/native-capture').NativeCaptureSession, exitCode: number) {
    const capture = this.repository.findCapture(captureId)
    const expectedExit = exitCode === 0 && !session.protocolError && (session.cancelled || Boolean(session.confirmedFileName && session.confirmedFileName === session.fileName))
    diagnostics.record({
      severity: expectedExit ? 'info' : 'error',
      subsystem: 'capture',
      event: 'capture.helper.exited',
      message: session.protocolError
        ? 'El helper terminó después de una salida que no coincide con el protocolo esperado.'
        : expectedExit
          ? 'El helper terminó después de confirmar la operación solicitada.'
          : 'El helper terminó sin confirmar correctamente la captura.',
      code: session.protocolError ? 'HELPER_PROTOCOL_ERROR' : exitCode === 0 ? 'HELPER_EXITED_EARLY' : 'HELPER_EXIT_NONZERO',
      captureId,
      helperExitCode: exitCode,
      helperReadyReceived: session.readyReceived,
      helperEvent: session.lastHelperEvent ?? 'none',
      helperErrorCode: session.helperErrorCode ?? undefined,
      helperExceptionType: session.helperExceptionType,
      helperNativeErrorCode: session.helperNativeErrorCode,
      helperSourceLine: session.helperSourceLine,
      helperFunction: session.helperFunction,
      protocolError: session.protocolError,
      helperProtocolErrorCode: session.protocolErrorCode ?? undefined,
      helperOutputType: session.protocolOutputType ?? undefined,
      helperOutputLineLength: session.protocolOutputLineLength,
      helperOutputStartsWithJson: session.protocolOutputStartsWithJson,
      helperOutputPreview: session.protocolOutputPreview,
      helperOutputPreviewTruncated: session.protocolOutputPreviewTruncated,
      helperStderrPreview: expectedExit ? undefined : session.helperStderrPreview,
      helperStderrPreviewTruncated: expectedExit ? undefined : session.helperStderrPreviewTruncated,
      helperProtocolSchemaProblems: session.protocolSchemaProblems,
      stderrCodes: session.stderrCodes,
    })
    if (!capture || capture.status === 'failed') {
      if (session.fileName) await this.removeCaptureAudio(session.fileName)
      if (this.activeCaptureId === captureId) this.activeCaptureId = null
      return
    }
    if (capture.status === 'stopping' && capture.cancelRequestedAt !== null) {
      if (exitCode === 0 && !session.protocolError && session.cancelled) {
        this.repository.deleteCapture(captureId)
      } else {
        await this.finishCancellation(captureId, session.fileName ?? capture.audioFilename)
      }
      if (this.activeCaptureId === captureId) this.activeCaptureId = null
      return
    }
    const fileName = session.confirmedFileName
    if (exitCode === 0 && !session.protocolError && fileName && fileName === session.fileName && capture.status === 'stopping') {
      try {
        await inspectAudio(this.audioPath(fileName))
        this.repository.updateCapture(captureId, { status: 'ready', audioFilename: fileName, updatedAt: Date.now() })
      } catch {
        await this.markCaptureFailure(captureId, 'AUDIO_INVALID', true)
      }
    } else {
      await this.markCaptureFailure(captureId, 'CAPTURE_INTERRUPTED', true)
    }
    if (this.activeCaptureId === captureId) this.activeCaptureId = null
  }

  private async markCaptureFailure(captureId: string, code: string, removeAudio: boolean) {
    const capture = this.repository.findCapture(captureId)
    if (!capture || capture.status === 'completed') return
    if (removeAudio) await this.removeCaptureAudio(capture.audioFilename)
    const now = Date.now()
    this.repository.updateCapture(captureId, {
      status: 'failed', audioFilename: null, cancelRequestedAt: null, failedAt: now, updatedAt: now, failureCode: code,
    })
    diagnostics.record({
      severity: 'error', subsystem: 'capture', event: 'capture.failed',
      message: 'La captura quedó en estado fallido y se limpió el audio parcial.', code, captureId,
    })
  }

  private async removeCaptureAudio(fileName: string | null) {
    if (!fileName || !failedAudioFilename.test(fileName)) return true
    try {
      await rm(this.audioPath(fileName))
      return true
    } catch (error) {
      return isMissingFile(error)
    }
  }

  private async finishCancellation(captureId: string, fileName: string | null) {
    const removed = await this.removeCaptureAudio(fileName)
    if (removed) {
      this.repository.deleteCapture(captureId)
      diagnostics.record({ severity: 'info', subsystem: 'capture', event: 'capture.cancel.completed', message: 'Se descartó el audio parcial y se completó la cancelación.', captureId })
      return
    }
    const current = this.repository.findCapture(captureId)
    if (!current) return
    this.repository.updateCapture(captureId, {
      status: 'failed', audioFilename: fileName, cancelRequestedAt: null, failedAt: Date.now(), updatedAt: Date.now(), failureCode: 'CANCEL_CLEANUP_FAILED',
    })
    diagnostics.record({ severity: 'error', subsystem: 'filesystem', event: 'capture.cancel_cleanup.failed', message: 'No se pudo eliminar el audio parcial durante la cancelación.', code: 'CANCEL_CLEANUP_FAILED', captureId })
  }

  private async removeOrphanAudio() {
    await removeOrphanAudioSegments(this.config.failedAudioDirectory)
    let names: string[]
    try { names = await readdir(this.config.failedAudioDirectory) } catch { return }
    const captures = this.repository.listAllCaptures()
    const retained = new Set(captures.map((capture) => capture.audioFilename).filter((name): name is string => Boolean(name)))
    for (const name of names) {
      if (!failedAudioFilename.test(name) || retained.has(name)) continue
      try { await rm(this.audioPath(name), { force: true }) } catch { /* Retry on the next process start. */ }
    }
  }

  private audioPath(fileName: string) {
    if (!failedAudioFilename.test(fileName)) throw new AppError(500, 'INTERNAL_ERROR', 'La referencia local de audio no es válida.')
    return join(this.config.failedAudioDirectory, fileName)
  }

  private requireCapture(captureId: string) {
    const capture = this.repository.findCapture(captureId)
    if (!capture) throw new AppError(404, 'NOT_FOUND', 'La captura no existe.')
    return capture
  }

  private captureDto(capture: CaptureRow) {
    const meeting = capture.status === 'completed' ? this.repository.findMeetingByCapture(capture.id) : null
    const response: Record<string, unknown> = {
      captureId: capture.id,
      status: capture.status,
      startedAt: isoTime(capture.startedAt),
      updatedAt: isoTime(capture.updatedAt),
    }
    if (capture.status === 'starting' || capture.status === 'capturing' || capture.status === 'stopping') {
      if (capture.status === 'capturing' && this.activeCaptureId === capture.id) response.level = this.nativeCapture.level() ?? 0
    }
    if (capture.status === 'stopping' && capture.cancelRequestedAt !== null) response.cancelRequested = true
    if (capture.status === 'ready') response.completedAt = isoTime(capture.updatedAt)
    if (capture.status === 'completed' && meeting) response.meetingId = meeting.id
    if (capture.status === 'failed') {
      response.failedAt = isoTime(capture.failedAt ?? capture.updatedAt)
      response.failureCode = capture.failureCode ?? 'PROCESSING_FAILED'
    }
    return captureStateSchema.parse(response)
  }

  private meetingListDto(meeting: MeetingResult) {
    return meetingListItemSchema.parse({
      id: meeting.id,
      title: meeting.title,
      outputLanguage: meeting.outputLanguage,
      summary: meeting.summary,
      createdAt: isoTime(meeting.createdAt),
      updatedAt: isoTime(meeting.updatedAt),
    })
  }

  private async meetingDto(meeting: MeetingResult) {
    return meetingDetailsSchema.parse({
      ...this.meetingListDto(meeting),
      actionItems: this.repository.listActionItems(meeting.id),
    })
  }
}
