import { HOST, PORT, loadConfig } from './config'
import { connectDatabase } from './db/connect'
import { Repository } from './db/repository'
import { diagnostics } from './diagnostics/log'
import { createApp } from './http/app'
import { MeetingNotesService } from './service'

function safeStartupFailureCode(error: unknown) {
  if (error instanceof Error && ['DATABASE_DIRECTORY_SETUP_FAILED', 'DATABASE_OPEN_FAILED', 'DATABASE_CONFIGURATION_FAILED', 'DATABASE_MIGRATION_FAILED'].includes(error.message)) {
    return error.message
  }
  if (typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string' && /^[A-Z][A-Z0-9_]{1,31}$/.test(error.code)) {
    return error.code
  }
  return 'API_STARTUP_FAILED'
}

async function startApi() {
  diagnostics.record({ severity: 'info', subsystem: 'startup', event: 'api.starting', message: 'Se está iniciando la API local.' })
  const ffmpegPreflightCode = Number(Bun.env.MEETINGNOTES_DEBUG_FFMPEG_EXIT_CODE)
  if (Number.isInteger(ffmpegPreflightCode)) {
    diagnostics.record({
      severity: ffmpegPreflightCode === 0 ? 'info' : 'warning', subsystem: 'startup', event: 'preflight.ffmpeg.completed',
      message: ffmpegPreflightCode === 0 ? 'La comprobación de FFmpeg y ffprobe terminó correctamente.' : 'La comprobación de FFmpeg o ffprobe no terminó correctamente.',
      code: ffmpegPreflightCode === 0 ? 'MEDIA_TOOLS_READY' : 'MEDIA_TOOLS_UNAVAILABLE',
      processExitCode: ffmpegPreflightCode,
    })
  }
  const captureHelperPreflightCode = Number(Bun.env.MEETINGNOTES_DEBUG_CAPTURE_HELPER_EXIT_CODE)
  if (Number.isInteger(captureHelperPreflightCode)) {
    diagnostics.record({
      severity: captureHelperPreflightCode === 0 ? 'info' : 'warning', subsystem: 'startup', event: 'preflight.capture_helper.completed',
      message: captureHelperPreflightCode === 0 ? 'La preparación del helper de captura terminó correctamente.' : 'La preparación del helper de captura terminó con un error.',
      code: captureHelperPreflightCode === 0 ? 'CAPTURE_HELPER_READY' : 'CAPTURE_HELPER_UNAVAILABLE',
      processExitCode: captureHelperPreflightCode,
    })
  }

  let closeDatabase: (() => void) | null = null
  let startupPhase = 'configuration'
  try {
    const config = loadConfig()
    diagnostics.record({
      severity: 'info', subsystem: 'startup', event: 'api.configuration.loaded',
      message: 'Se cargó la configuración local sin exponer valores secretos.',
      code: config.openAiApiKey ? 'OPENAI_CONFIGURED' : 'OPENAI_NOT_CONFIGURED',
    })
    startupPhase = 'database_setup'
    const connection = await connectDatabase(config)
    closeDatabase = () => connection.sqlite.close()
    const service = new MeetingNotesService(new Repository(connection.db), config)
    startupPhase = 'startup_recovery'
    await service.recoverOnStartup()

    const app = createApp(service)
    startupPhase = 'http_listener'
    const server = Bun.serve({ hostname: HOST, port: PORT, fetch: app.fetch })
    process.stdout.write(`MeetingNotes API disponible en http://${server.hostname}:${server.port}\n`)
    diagnostics.record({
      severity: 'info', subsystem: 'startup', event: 'api.ready',
      message: 'La API local está escuchando y la base de datos está lista.',
      code: process.platform, phase: `bun_${Bun.version}`,
    })

    let shuttingDown = false
    for (const signal of ['SIGINT', 'SIGTERM'] as const) {
      process.on(signal, () => {
        if (shuttingDown) return
        shuttingDown = true
        diagnostics.record({ severity: 'info', subsystem: 'startup', event: 'api.shutdown.started', message: 'Se inició el cierre de la API local.', code: signal })
        void service.shutdown()
          .catch(() => {
            diagnostics.record({ severity: 'error', subsystem: 'startup', event: 'api.shutdown.failed', message: 'La captura activa no pudo cerrarse limpiamente.', code: 'SHUTDOWN_CAPTURE_FAILED' })
          })
          .finally(() => {
            server.stop(true)
            closeDatabase?.()
            diagnostics.record({ severity: 'info', subsystem: 'startup', event: 'api.shutdown.completed', message: 'Se cerraron la API y la base de datos local.' })
            process.exit(0)
          })
      })
    }
  } catch (error) {
    const failureCode = safeStartupFailureCode(error)
    diagnostics.record({
      severity: 'error', subsystem: 'startup', event: 'api.startup.failed',
      message: 'La API local no pudo completar el arranque. Revisa los eventos anteriores para ubicar la etapa.',
      code: failureCode, phase: startupPhase,
    })
    process.stderr.write(`[MeetingNotes debug] ${failureCode}\n`)
    closeDatabase?.()
    process.exitCode = 1
  }
}

await startApi()
