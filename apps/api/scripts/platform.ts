import { existsSync } from 'node:fs'
import { delimiter, dirname, join } from 'node:path'

export async function runInherited(command: string, args: string[], cwd: string, quiet = false): Promise<number> {
  try {
    const child = Bun.spawn([command, ...args], {
      cwd,
      stdin: quiet ? 'ignore' : 'inherit',
      stdout: quiet ? 'ignore' : 'inherit',
      stderr: quiet ? 'ignore' : 'inherit',
    })
    return await child.exited
  } catch {
    return 127
  }
}

export async function prepareFfmpeg(apiDirectory: string): Promise<number> {
  const existing = await findUsableFfmpegPair()
  if (existing) {
    exposeFfmpegPaths(existing.ffmpeg, existing.ffprobe)
    return 0
  }

  if (process.env.MEETINGNOTES_FFMPEG_PATH?.trim() || process.env.MEETINGNOTES_FFPROBE_PATH?.trim()) {
    process.stderr.write('Las rutas configuradas de FFmpeg/ffprobe no forman un par utilizable; corrige las variables MEETINGNOTES_FFMPEG_PATH y MEETINGNOTES_FFPROBE_PATH.\n')
    return 1
  }

  if (process.platform === 'darwin') return await prepareFfmpegWithHomebrew(apiDirectory)
  if (process.platform === 'win32') return await prepareFfmpegWithWinget(apiDirectory)

  process.stderr.write('No hay un instalador automático de FFmpeg para este sistema operativo.\n')
  return 1
}

async function prepareFfmpegWithHomebrew(apiDirectory: string) {
  const brew = findExecutable('brew', ['/opt/homebrew/bin', '/usr/local/bin'])
  if (!brew) {
    process.stderr.write('No se encontró Homebrew. Instala Homebrew o configura FFmpeg y ffprobe en PATH.\n')
    return 127
  }

  const installedPrefix = await runCaptured(brew, ['--prefix', 'ffmpeg'], apiDirectory)
  if (installedPrefix.exitCode === 0) {
    const prefix = installedPrefix.stdout.trim()
    const pair = { ffmpeg: join(prefix, 'bin', 'ffmpeg'), ffprobe: join(prefix, 'bin', 'ffprobe') }
    if (await isUsableFfmpegPair(pair.ffmpeg, pair.ffprobe)) {
      exposeFfmpegPaths(pair.ffmpeg, pair.ffprobe)
      return 0
    }
  }

  process.stdout.write('Instalando FFmpeg y ffprobe con Homebrew…\n')
  const installCode = await runInherited(brew, ['install', 'ffmpeg'], apiDirectory)
  if (installCode !== 0) {
    process.stderr.write('No se pudo instalar FFmpeg con Homebrew.\n')
    return installCode
  }

  const prefixResult = await runCaptured(brew, ['--prefix', 'ffmpeg'], apiDirectory)
  const prefix = prefixResult.stdout.trim()
  const pair = { ffmpeg: join(prefix, 'bin', 'ffmpeg'), ffprobe: join(prefix, 'bin', 'ffprobe') }
  if (prefixResult.exitCode !== 0 || !(await isUsableFfmpegPair(pair.ffmpeg, pair.ffprobe))) {
    process.stderr.write('Homebrew terminó, pero no se encontraron FFmpeg, ffprobe y el encoder libmp3lame.\n')
    return 1
  }
  exposeFfmpegPaths(pair.ffmpeg, pair.ffprobe)
  return 0
}

async function prepareFfmpegWithWinget(apiDirectory: string) {
  const winget = findExecutable('winget.exe')
  if (!winget) {
    process.stderr.write('No se encontró WinGet. Instala FFmpeg o configura FFmpeg y ffprobe en PATH.\n')
    return 127
  }

  process.stdout.write('Instalando FFmpeg y ffprobe con WinGet…\n')
  const installCode = await runInherited(winget, [
    'install', '--id', 'Gyan.FFmpeg', '--exact', '--source', 'winget', '--no-upgrade',
  ], apiDirectory)
  if (installCode !== 0) {
    process.stderr.write('No se pudo instalar FFmpeg con WinGet.\n')
    return installCode
  }

  const localAppData = process.env.LOCALAPPDATA?.trim()
  const linksDirectory = localAppData ? join(localAppData, 'Microsoft', 'WinGet', 'Links') : ''
  const pair = {
    ffmpeg: findExecutable('ffmpeg.exe', linksDirectory ? [linksDirectory] : []),
    ffprobe: findExecutable('ffprobe.exe', linksDirectory ? [linksDirectory] : []),
  }
  if (!pair.ffmpeg || !pair.ffprobe || !(await isUsableFfmpegPair(pair.ffmpeg, pair.ffprobe))) {
    process.stderr.write('WinGet terminó, pero no se encontraron FFmpeg, ffprobe y el encoder libmp3lame.\n')
    return 1
  }
  exposeFfmpegPaths(pair.ffmpeg, pair.ffprobe)
  return 0
}

async function findUsableFfmpegPair() {
  const ffmpeg = findConfiguredExecutable('ffmpeg')
  const ffprobe = findConfiguredExecutable('ffprobe')
  if (!ffmpeg || !ffprobe || !(await isUsableFfmpegPair(ffmpeg, ffprobe))) return null
  return { ffmpeg, ffprobe }
}

function findConfiguredExecutable(name: 'ffmpeg' | 'ffprobe') {
  const envName = name === 'ffmpeg' ? 'MEETINGNOTES_FFMPEG_PATH' : 'MEETINGNOTES_FFPROBE_PATH'
  const configured = process.env[envName]?.trim()
  const ffmpegConfigured = process.env.MEETINGNOTES_FFMPEG_PATH?.trim()
  const executable = process.platform === 'win32' ? `${name}.exe` : name
  const sibling = name === 'ffprobe' && ffmpegConfigured
    ? join(dirname(ffmpegConfigured), executable)
    : undefined
  const winGetLinks = process.platform === 'win32' && process.env.LOCALAPPDATA
    ? join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links', executable)
    : undefined
  const candidates = [configured, sibling, winGetLinks, ...pathCandidates(executable)]
  return candidates.find((candidate): candidate is string => Boolean(candidate && existsSync(candidate)))
}

function findExecutable(name: string, extraDirectories: string[] = []) {
  const candidates = [
    ...extraDirectories.map((directory) => join(directory, name)),
    ...pathCandidates(name),
  ]
  return candidates.find((candidate) => existsSync(candidate))
}

function pathCandidates(name: string) {
  return (process.env.PATH ?? '').split(delimiter).filter(Boolean).map((directory) => join(directory, name))
}

function exposeFfmpegPaths(ffmpeg: string, ffprobe: string) {
  process.env.MEETINGNOTES_FFMPEG_PATH = ffmpeg
  process.env.MEETINGNOTES_FFPROBE_PATH = ffprobe
  process.stdout.write('FFmpeg y ffprobe están disponibles para la captura MP3.\n')
}

async function isUsableFfmpegPair(ffmpeg: string, ffprobe: string) {
  const encoderCheck = await runCaptured(ffmpeg, ['-hide_banner', '-encoders'], process.cwd())
  const probeCheck = await runCaptured(ffprobe, ['-version'], process.cwd())
  return encoderCheck.exitCode === 0 && encoderCheck.stdout.includes('libmp3lame') && probeCheck.exitCode === 0
}

async function runCaptured(command: string, args: string[], cwd: string) {
  try {
    const child = Bun.spawn([command, ...args], {
      cwd,
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'ignore',
    })
    const stdout = child.stdout && typeof child.stdout !== 'number'
      ? await new Response(child.stdout).text()
      : ''
    return { exitCode: await child.exited, stdout }
  } catch {
    return { exitCode: 127, stdout: '' }
  }
}

export async function prepareWindowsCapture(apiDirectory: string): Promise<number> {
  const nativeDirectory = join(apiDirectory, 'native', 'windows')
  const virtualEnv = join(nativeDirectory, '.venv')
  const python = join(virtualEnv, 'Scripts', 'python.exe')
  const requirements = join(nativeDirectory, 'requirements.txt')

  if (!existsSync(python)) {
    process.stdout.write('Preparando el entorno local de captura para Windows…\n')
    const createEnv = await runInherited('py', ['-3.11', '-m', 'venv', virtualEnv], apiDirectory)
    if (createEnv !== 0) {
      process.stderr.write('Se requiere Python 3.11 de 64 bits y el lanzador py para preparar la captura Windows.\n')
      return createEnv
    }
  }

  const versionCheck = await runInherited(python, [
    '-c',
    "import importlib.metadata as metadata; assert metadata.version('PyAudioWPatch') == '0.2.12.9'",
  ], apiDirectory, true)
  if (versionCheck === 0) return 0

  process.stdout.write('Instalando PyAudioWPatch en el entorno local de MeetingNotes…\n')
  const install = await runInherited(python, [
    '-m', 'pip', 'install', '--disable-pip-version-check', '--only-binary=:all:', '-r', requirements,
  ], apiDirectory)
  if (install !== 0) {
    process.stderr.write('No se pudo preparar PyAudioWPatch. Revisa la conexión y vuelve a ejecutar bun run dev.\n')
  }
  return install
}
