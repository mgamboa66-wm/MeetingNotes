import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { classifyHelperDiagnostic, diagnostics, extractSafeHelperDetails, redactOpenAiApiKey, type HelperDiagnosticCode, type HelperOutputType, type HelperProtocolErrorCode } from '../diagnostics/log'
import { helperEventSchema, type HelperEvent } from './events'

export interface NativeCaptureSession {
  fileName: string | null
  level: number
  confirmedFileName: string | null
  cancelled: boolean
  protocolError: boolean
  readyReceived: boolean
  lastHelperEvent: HelperEvent['type'] | null
  helperErrorCode: HelperDiagnosticCode | null
  stderrCodes: HelperDiagnosticCode[]
  helperExceptionType?: string
  helperNativeErrorCode?: number
  helperSourceLine?: number
  helperFunction?: string
  protocolErrorCode: HelperProtocolErrorCode | null
  protocolOutputType: HelperOutputType | null
  protocolOutputLineLength?: number
  protocolOutputStartsWithJson?: boolean
  protocolOutputPreview?: string
  protocolOutputPreviewTruncated?: boolean
  helperStderrPreview?: string
  helperStderrPreviewTruncated?: boolean
  protocolSchemaProblems?: string[]
}

const MAX_PROTOCOL_OUTPUT_PREVIEW = 1_000
const MAX_HELPER_STDERR_PREVIEW = 4_000
const MAX_OPENAI_KEY_REDACTION_OVERLAP = 4_096

type OnEvent = (event: HelperEvent) => Promise<void> | void
type OnExit = (session: NativeCaptureSession, exitCode: number) => Promise<void> | void

export class NativeCapture {
  private active: { session: NativeCaptureSession; child: ReturnType<typeof Bun.spawn>; reader: Promise<void>; finished: Promise<void>; command: 'stop' | 'cancel' | null } | null = null

  async start(directory: string, onEvent: OnEvent, onExit: OnExit, captureId?: string): Promise<NativeCaptureSession> {
    if (this.active) throw new Error('CAPTURE_ALREADY_ACTIVE')
    const command = this.command(directory)
    const child = Bun.spawn(command, { stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' })
    const runtime = this.runtimeSummary()
    diagnostics.record({
      severity: 'info', subsystem: 'capture', event: 'capture.helper.spawned',
      message: 'Se inició el proceso auxiliar de captura.',
      code: process.platform === 'win32' ? runtime.pythonEnvironment : process.platform,
      captureId,
    })
    const session: NativeCaptureSession = {
      fileName: null,
      level: 0,
      confirmedFileName: null,
      cancelled: false,
      protocolError: false,
      readyReceived: false,
      lastHelperEvent: null,
      helperErrorCode: null,
      stderrCodes: [],
      protocolErrorCode: null,
      protocolOutputType: null,
    }

    const reader = this.readEvents(child, session, onEvent)
    const stderrReader = this.readStderr(child, session)
    const finished = child.exited.then(async (exitCode) => {
      try {
        await reader
      } catch {
        session.protocolError = true
        session.protocolErrorCode ??= 'OUTPUT_READ_FAILED'
      }
      await stderrReader.catch(() => undefined)
      try {
        await onExit(session, exitCode)
      } finally {
        if (this.active?.session === session) this.active = null
      }
    })
    void reader.catch(() => child.kill())
    this.active = { session, child, reader, finished, command: null }
    void finished.catch(() => undefined)
    return session
  }

  level(): number | null {
    return this.active?.session.level ?? null
  }

  runtimeSummary() {
    if (process.platform === 'win32') {
      const localPython = join(import.meta.dir, '../../native/windows/.venv/Scripts/python.exe')
      const helperPath = join(import.meta.dir, '../../native/windows/AudioCapture.py')
      return {
        helperAvailable: existsSync(helperPath),
        pythonEnvironment: existsSync(localPython) ? 'local-venv-present' as const : 'py-launcher-fallback' as const,
      }
    }
    if (process.platform === 'darwin') {
      const helperPath = join(import.meta.dir, '../../native/macos/build/MeetingNotesAudioCapture.app/Contents/MacOS/MeetingNotesAudioCapture')
      return { helperAvailable: existsSync(helperPath), pythonEnvironment: 'not-applicable' as const }
    }
    return { helperAvailable: false, pythonEnvironment: 'not-applicable' as const }
  }

  async stop(): Promise<void> {
    await this.sendCommand('stop')
  }

  async cancel(): Promise<void> {
    await this.sendCommand('cancel')
  }

  private async sendCommand(command: 'stop' | 'cancel'): Promise<void> {
    const active = this.active
    if (!active) return
    const input = active.child.stdin
    if (active.command === null && input && typeof input !== 'number' && active.child.exitCode === null) {
      active.command = command
      try {
        input.write(`${command}\n`)
        input.flush()
      } catch (error) {
        active.child.kill()
        await active.finished
        throw error
      }
    }
    await active.finished
  }

  private command(directory: string): string[] {
    if (process.platform === 'darwin') {
      return [join(import.meta.dir, '../../native/macos/build/MeetingNotesAudioCapture.app/Contents/MacOS/MeetingNotesAudioCapture'), directory]
    }
    if (process.platform === 'win32') {
      const helperPath = join(import.meta.dir, '../../native/windows/AudioCapture.py')
      const localPython = join(import.meta.dir, '../../native/windows/.venv/Scripts/python.exe')
      const python = existsSync(localPython) ? localPython : 'py'
      return python === 'py'
        ? [python, '-3.11', '-u', helperPath, directory]
        : [python, '-u', helperPath, directory]
    }
    throw new Error('CAPTURE_PLATFORM_UNSUPPORTED')
  }

  private async readEvents(child: ReturnType<typeof Bun.spawn>, session: NativeCaptureSession, onEvent: OnEvent) {
    const stream = child.stdout
    if (!stream || typeof stream === 'number') {
      session.protocolError = true
      session.protocolErrorCode = 'OUTPUT_UNAVAILABLE'
      throw new Error('CAPTURE_HELPER_OUTPUT_UNAVAILABLE')
    }
    const reader = stream.getReader()
    const decoder = new TextDecoder()
    let buffered = ''
    const recordInvalidLine = (line: string, code: HelperProtocolErrorCode, raw?: unknown) => {
      session.protocolError = true
      session.protocolErrorCode ??= code
      session.protocolOutputLineLength = line.length
      session.protocolOutputStartsWithJson = line.trimStart().startsWith('{')
      const redactedLine = redactOpenAiApiKey(line)
      session.protocolOutputPreview = redactedLine.slice(0, MAX_PROTOCOL_OUTPUT_PREVIEW)
      session.protocolOutputPreviewTruncated = redactedLine.length > MAX_PROTOCOL_OUTPUT_PREVIEW
      const type = raw && typeof raw === 'object' && 'type' in raw ? raw.type : undefined
      session.protocolOutputType = type === 'ready' || type === 'meter' || type === 'error' || type === 'stopped' || type === 'cancelled'
        ? type
        : 'unknown'
    }
    try {
      while (true) {
        const part = await reader.read()
        if (part.done) break
        buffered += decoder.decode(part.value, { stream: true })
        while (true) {
          const newline = buffered.indexOf('\n')
          if (newline < 0) break
          const line = buffered.slice(0, newline).trim()
          buffered = buffered.slice(newline + 1)
          if (!line) continue
          let raw: unknown
          try { raw = JSON.parse(line) } catch {
            recordInvalidLine(line, 'INVALID_JSON')
            throw new Error('CAPTURE_HELPER_OUTPUT_INVALID')
          }
          const event = helperEventSchema.safeParse(raw)
          if (!event.success) {
            recordInvalidLine(line, 'INVALID_EVENT_SCHEMA', raw)
            session.protocolSchemaProblems = event.error.issues.slice(0, 8).map((issue) => {
              const firstPath = issue.path[0]
              const path = typeof firstPath === 'string' && ['type', 'fileName', 'message', 'rms', 'bytes'].includes(firstPath)
                ? firstPath
                : 'unknown'
              const code = issue.code === 'unrecognized_keys'
                ? 'unrecognized_keys'
                : issue.code === 'invalid_type'
                  ? 'invalid_type'
                  : issue.code === 'too_small' || issue.code === 'too_big'
                    ? 'constraint'
                    : 'invalid_value'
              return `${path}:${code}`
            })
            throw new Error('CAPTURE_HELPER_OUTPUT_INVALID')
          }
          session.lastHelperEvent = event.data.type
          if (event.data.type === 'ready') {
            session.readyReceived = true
            session.fileName = event.data.fileName
          }
          if (event.data.type === 'meter') session.level = event.data.rms
          if (event.data.type === 'stopped') session.confirmedFileName = event.data.fileName
          if (event.data.type === 'cancelled') session.cancelled = true
          if (event.data.type === 'error') {
            session.helperErrorCode = classifyHelperDiagnostic(event.data.message) ?? 'HELPER_REPORTED_ERROR'
            Object.assign(session, extractSafeHelperDetails(event.data.message))
          }
          await onEvent(event.data)
        }
      }
      if (buffered.trim()) {
        recordInvalidLine(buffered, 'UNTERMINATED_EVENT')
        throw new Error('CAPTURE_HELPER_OUTPUT_INVALID')
      }
    } catch (error) {
      session.protocolError = true
      session.protocolErrorCode ??= 'OUTPUT_READ_FAILED'
      throw error
    } finally {
      reader.releaseLock()
    }
  }

  private async readStderr(child: ReturnType<typeof Bun.spawn>, session: NativeCaptureSession) {
    const stream = child.stderr
    if (!stream || typeof stream === 'number') return
    const reader = stream.getReader()
    const decoder = new TextDecoder()
    let buffered = ''
    let stderrPreview = ''
    let stderrPreviewTruncated = false
    const configuredKeyLength = Bun.env.OPENAI_API_KEY?.trim().length ?? 0
    const stderrCaptureLimit = MAX_HELPER_STDERR_PREVIEW + Math.min(configuredKeyLength, MAX_OPENAI_KEY_REDACTION_OVERLAP)
    const appendStderrPreview = (value: string) => {
      if (!value) return
      const remaining = stderrCaptureLimit - stderrPreview.length
      if (remaining <= 0) {
        stderrPreviewTruncated = true
        return
      }
      stderrPreview += value.slice(0, remaining)
      if (value.length > remaining) stderrPreviewTruncated = true
    }
    const recordLine = (line: string) => {
      const code = classifyHelperDiagnostic(line)
      if (code && !session.stderrCodes.includes(code)) session.stderrCodes.push(code)
      Object.assign(session, extractSafeHelperDetails(line))
    }
    try {
      while (true) {
        const part = await reader.read()
        if (part.done) break
        const decoded = decoder.decode(part.value, { stream: true })
        buffered += decoded
        appendStderrPreview(decoded)
        let newline = buffered.indexOf('\n')
        while (newline >= 0) {
          recordLine(buffered.slice(0, newline))
          buffered = buffered.slice(newline + 1)
          newline = buffered.indexOf('\n')
        }
        if (buffered.length > 2048) buffered = buffered.slice(-512)
      }
      const finalDecoded = decoder.decode()
      buffered += finalDecoded
      appendStderrPreview(finalDecoded)
      if (buffered.trim()) recordLine(buffered)
      if (stderrPreview.trim()) {
        const redactedPreview = redactOpenAiApiKey(stderrPreview)
        session.helperStderrPreview = redactedPreview.slice(0, MAX_HELPER_STDERR_PREVIEW)
        session.helperStderrPreviewTruncated = stderrPreviewTruncated || redactedPreview.length > MAX_HELPER_STDERR_PREVIEW
      }
    } finally {
      reader.releaseLock()
    }
  }
}
