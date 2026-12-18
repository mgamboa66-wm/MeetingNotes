# MeetingNotes Web

Interfaz SPA local construida con React, TypeScript estricto, Vite, Tailwind CSS y TanStack Query. Consume la API Bun + Hono como proceso separado y utiliza el proxy local de Vite para las rutas `/api`.

La interfaz separa **Capturar** —incluidas las capturas fallidas— de **Historial** mediante pestañas. La pestaña de captura se abre primero y señala si hay capturas fallidas pendientes. El título y el idioma se eligen antes de grabar; al detener la captura, el procesamiento comienza automáticamente. Si la solicitud falla o se restaura una captura lista, se puede reintentar desde Capturar. Al completar la generación, muestra un toast y abre el historial.

En la rama `debug-version` hay una pestaña adicional **Diagnóstico** con el estado básico del entorno y la secuencia reciente de eventos de la API local. El registro es temporal, limitado a 300 eventos y no incluye audio, transcripciones ni claves.

## Ejecutar en desarrollo

En una terminal, prepara e inicia primero la API siguiendo [apps/api/README.md](../api/README.md). En otra terminal, desde esta carpeta, instala las dependencias —esto generará el `bun.lock` propio de la interfaz— y arranca Vite:

```sh
bun install
bun run dev
```

Vite escucha solo en `127.0.0.1:5173` y su proxy envía a la API el origen local permitido. Abre `http://127.0.0.1:5173` en el navegador. La aplicación necesita el servidor Vite; abrir `index.html` directamente no activa React ni el proxy.

## Compilar

Desde `apps/web/`:

```sh
bun run build
```

La SPA y la API tienen dependencias y procesos separados. No hay workspace ni manifiesto de producto en la raíz.

## Estructura

- `src/app/`: composición de la aplicación y proveedores globales.
- `src/features/capture/`: captura, procesamiento y recuperación de audio fallido.
- `src/features/meetings/`: historial, detalle, edición y eliminación de reuniones y pendientes.
- `src/shared/api/`: esquemas de respuesta, cliente `fetch` y claves TanStack Query.
- `src/shared/ui/`: controles reutilizables de interfaz.

El navegador solo envía `captureId`, idioma, título y cambios permitidos por el contrato. No recibe audio ni transcripciones.
