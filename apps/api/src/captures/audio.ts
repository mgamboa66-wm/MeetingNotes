import { existsSync } from 'node:fs'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { delimiter, dirname, join } from 'node:path'
import { errors } from '../http/errors'

const MAX_SEGMENT_BYTES = 20 * 1024 * 1024
const MP3_SEGMENT_SECONDS = 18 * 60
const MP3_OVERLAP_SECONDS = 1
const MP3_BITRATE = '128k'

export interface AudioInfo {
  size: number
  durationSeconds: number
  sampleRate: number
}

export interface AudioUploadSegment {
  blob: Blob
  fileName: string
  contentType: string
}

export async function inspectAudio(path: string): Promise<AudioInfo> {
  if (!path.toLowerCase().endsWith('.mp3')) {
    throw errors.conflict('AUDIO_INVALID', 'Las capturas WAV anteriores ya no se pueden reintentar; elimínalas desde Capturas fallidas.')
  }

  const size = Bun.file(path).size
  if (size === 0) throw errors.conflict('AUDIO_INVALID', 'El audio capturado está vacío o incompleto.')
  const ffprobe = findBinary('ffprobe')
  if (!ffprobe) throw errors.conflict('AUDIO_INVALID', 'No se encontró ffprobe para validar el audio MP3.')

  const child = Bun.spawn([
    ffprobe,
    '-v', 'error',
    '-select_streams', 'a:0',
    '-show_entries', 'stream=codec_name,sample_rate,channels:format=duration,format_name',
    '-of', 'json',
    path,
  ], { stdin: 'ignore', stdout: 'pipe', stderr: 'ignore' })
  const output = child.stdout && typeof child.stdout !== 'number'
    ? await new Response(child.stdout).text()
    : ''
  const exitCode = await child.exited
  if (exitCode !== 0) throw errors.conflict('AUDIO_INVALID', 'El archivo MP3 está incompleto o no se puede leer.')

  try {
    const payload = JSON.parse(output) as {
      streams?: Array<{ codec_name?: unknown; sample_rate?: unknown; channels?: unknown }>
      format?: { duration?: unknown; format_name?: unknown }
    }
    const stream = payload.streams?.[0]
    const durationSeconds = Number(payload.format?.duration)
    const sampleRate = Number(stream?.sample_rate)
    const channels = Number(stream?.channels)
    const formatNames = typeof payload.format?.format_name === 'string' ? payload.format.format_name.split(',') : []
    if (
      stream?.codec_name !== 'mp3' ||
      !formatNames.includes('mp3') ||
      !Number.isFinite(durationSeconds) || durationSeconds <= 0 ||
      !Number.isInteger(sampleRate) || sampleRate < 8_000 || sampleRate > 192_000 ||
      channels !== 1
    ) {
      throw new Error('MP3_METADATA_INVALID')
    }
    return { size, durationSeconds, sampleRate }
  } catch {
    throw errors.conflict('AUDIO_INVALID', 'El archivo MP3 está incompleto o no se puede leer.')
  }
}

export async function* createAudioSegments(path: string, info: AudioInfo): AsyncGenerator<AudioUploadSegment> {
  if (info.size <= MAX_SEGMENT_BYTES) {
    yield { blob: Bun.file(path), fileName: 'meeting-audio.mp3', contentType: 'audio/mpeg' }
    return
  }

  const ffmpeg = findBinary('ffmpeg')
  if (!ffmpeg) throw errors.conflict('AUDIO_INVALID', 'No se encontró FFmpeg para segmentar el audio MP3.')
  const directory = await mkdtemp(join(dirname(path), '.meetingnotes-segments-'))
  try {
    let index = 0
    for (let start = 0; start < info.durationSeconds;) {
      index += 1
      const duration = Math.min(
        MP3_SEGMENT_SECONDS + MP3_OVERLAP_SECONDS,
        info.durationSeconds - start,
      )
      const segmentPath = join(directory, `segment-${String(index).padStart(3, '0')}.mp3`)
      const child = Bun.spawn([
        ffmpeg,
        '-hide_banner', '-loglevel', 'error', '-y',
        '-ss', String(start),
        '-i', path,
        '-t', String(duration),
        '-map', '0:a:0', '-vn', '-ac', '1', '-ar', String(info.sampleRate),
        '-codec:a', 'libmp3lame', '-b:a', MP3_BITRATE,
        '-map_metadata', '-1', '-f', 'mp3', segmentPath,
      ], { stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' })
      const exitCode = await child.exited
      const segment = Bun.file(segmentPath)
      if (exitCode !== 0 || segment.size === 0 || segment.size > MAX_SEGMENT_BYTES) {
        throw errors.conflict('AUDIO_INVALID', 'No se pudo preparar un segmento MP3 para transcripción.')
      }
      yield { blob: segment, fileName: `meeting-segment-${index}.mp3`, contentType: 'audio/mpeg' }
      if (start + duration >= info.durationSeconds) break
      start += MP3_SEGMENT_SECONDS
    }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

export async function removeOrphanAudioSegments(directory: string) {
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    if (!entry.isDirectory() || !/^\.meetingnotes-segments-[A-Za-z0-9-]+$/.test(entry.name)) continue
    try { await rm(join(directory, entry.name), { recursive: true, force: true }) } catch { /* Retry on the next process start. */ }
  }
}

function findBinary(name: 'ffmpeg' | 'ffprobe') {
  const envName = name === 'ffmpeg' ? 'MEETINGNOTES_FFMPEG_PATH' : 'MEETINGNOTES_FFPROBE_PATH'
  const configured = Bun.env[envName]?.trim()
  const executable = process.platform === 'win32' ? `${name}.exe` : name
  const configuredFfmpeg = Bun.env.MEETINGNOTES_FFMPEG_PATH?.trim()
  const sibling = name === 'ffprobe' && configuredFfmpeg
    ? join(dirname(configuredFfmpeg), executable)
    : undefined
  const candidates = [configured, sibling, ...(Bun.env.PATH ?? '').split(delimiter).map((directory) => join(directory, executable))]
  return candidates.find((candidate): candidate is string => Boolean(candidate && existsSync(candidate)))
}
