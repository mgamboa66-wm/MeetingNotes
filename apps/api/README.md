# MeetingNotes API local

Backend de MN-08 implementado como proceso local Bun + Hono. Se enlaza solo a `127.0.0.1:4174`; no requiere ni configura un workspace en la raíz.

## Preparación

Desde esta carpeta:

1. Instala las dependencias de este backend con `bun install`.
2. Copia `.env.example` a `.env` y agrega `OPENAI_API_KEY` para probar el procesamiento con OpenAI. La clave solo se lee en el servidor.
3. Ejecuta `bun run dev` (o `bun run start`). Antes de iniciar la API, MeetingNotes busca FFmpeg con `libmp3lame` y ffprobe. Si no están disponibles, intenta instalarlos con Homebrew en macOS o WinGet en Windows; la primera instalación requiere conexión a internet y WinGet puede pedir aceptar sus acuerdos. Puedes indicar ejecutables propios con `MEETINGNOTES_FFMPEG_PATH` y `MEETINGNOTES_FFPROBE_PATH`. Si falta el gestor de paquetes, la API inicia sin captura y muestra cómo resolverlo. Después prepara el helper correspondiente:
   - macOS: compila el helper Swift en cada inicio (requiere macOS 14.2 o posterior y las herramientas de desarrollo de Apple).
   - Windows: crea `native/windows/.venv` e instala la dependencia fijada si hace falta. Se requiere Python 3.11 de 64 bits, el lanzador `py` y conexión a internet la primera vez.

Si la preparación de FFmpeg o del helper falla, el servidor API aun así inicia para permitir probar endpoints que no requieren captura; la captura devolverá su estado `failed` con un código de error. En Windows, la preparación automática también crea el entorno Python e instala PyAudioWPatch. Para preparar el helper manualmente siguen disponibles `bun run native:build:macos` y `bun run native:install:windows`.

Las migraciones SQL versionadas de Drizzle se aplican automáticamente antes de escuchar solicitudes. Una migración fallida impide el arranque. La base y el audio reintentable se guardan bajo `~/Library/Application Support/MeetingNotes/` en macOS y `%LOCALAPPDATA%/MeetingNotes/` en Windows.

## Captura y procesamiento

La API exige `Origin` exactamente igual a `http://127.0.0.1:5173` o `http://localhost:5173`, también en health. El cliente frontend debe usar el proxy local de Vite para `/api`. El host de escucha no es configurable y no expone la API a la red.

Los helpers envían PCM mono a FFmpeg durante la captura y guardan directamente una pista MP3 mono a 48 kHz y 128 kbps; no crean WAV local para capturas nuevas. El procesamiento se inicia con `POST /api/meetings`, responde 202 y se consulta por `GET /api/captures/{captureId}`. El resumen y los pendientes se guardan primero en staging interno; después se borra el audio y una transacción SQLite publica la reunión. La transcripción permanece en memoria y nunca se guarda. Si falla el procesamiento, se conserva el MP3 para reintento manual o eliminación. Los WAV fallidos de desarrollo que ya existan se pueden eliminar, pero no reintentar.

No se escriben claves, audio, transcripciones, prompts ni errores crudos del proveedor en logs o respuestas. En `debug-version`, los eventos del helper incluyen fragmentos locales limitados de `stdout` inválido y `stderr`; se redacta la clave de OpenAI configurada y patrones comunes de claves antes de mostrarlos.

## Diagnóstico de la rama `debug-version`

Esta rama escribe eventos estructurados `[MeetingNotes debug]` en la consola y los mantiene en memoria para la pestaña **Diagnóstico** de la SPA. El registro conserva como máximo 300 eventos y se vacía al reiniciar la API o al usar **Limpiar registro**. Incluye etapas, códigos de error, tiempos, resultado de preparación, código de salida del helper y fragmentos limitados de `stdout` inválido y del `stderr` cuando el helper termina con error. Los fragmentos se limitan a 1.000 caracteres para `stdout` y 4.000 para `stderr`; se redactan la clave de OpenAI configurada y patrones comunes de claves. Si falla el protocolo del helper, distingue JSON inválido, esquema inesperado, salida incompleta y fallo de lectura, y permite ver la salida que causó el rechazo. El endpoint y la pestaña son herramientas de depuración de esta rama; no se agregan al contrato v1.

## Alcance de verificación

El helper macOS se debe compilar y verificar en un equipo macOS con permisos de captura. El helper WASAPI requiere instalación y verificación real en Windows; no se declara validado desde macOS. No usar audio de reuniones reales para las verificaciones.

En el entorno donde se preparó esta implementación, `bun run check` pasó. La compilación Swift no terminó por una incompatibilidad entre el toolchain y el SDK instalados, por lo que el helper no se ejecutó. La captura Windows tampoco se ha verificado.
