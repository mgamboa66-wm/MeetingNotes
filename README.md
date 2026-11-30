# MeetingNotes

MeetingNotes convierte conversaciones de reuniones en un resumen y una lista de pendientes usando el audio de la computadora.

## Estado del proyecto

El alcance de producto de v1 está aprobado y se describe en [docs/decisions/MEETINGNOTES_V1_SCOPE.md](docs/decisions/MEETINGNOTES_V1_SCOPE.md). Las decisiones técnicas adoptadas están en [TECH_DESITIONS_MVP.md](docs/decisions/TECH_DESITIONS_MVP.md). El backend MN-08 está implementado en `apps/api/` y la primera SPA conectada a su API está en `apps/web/`; la verificación del flujo de captura en macOS/Windows sigue pendiente.

El repositorio contiene dos POCs independientes, el backend local y una primera SPA frontend en `apps/web/` integrada con el contrato del backend. No contiene una aplicación de escritorio empaquetada ni un manifiesto raíz de dependencias o workspace; la interfaz y la API se ejecutan como procesos separados.

## Alcance aprobado de v1

- Capturar localmente el audio del sistema y el micrófono y combinarlos en una sola pista.
- Mostrar un diálogo antes de cada captura que recuerda informar a las personas participantes; la confirmación no verifica por sí misma su consentimiento.
- Enviar el audio a OpenAI para transcribirlo y procesar la transcripción con OpenAI para generar el resumen y los pendientes. La persona usuaria elige español o inglés por reunión.
- Guardar localmente el título, idioma, resumen y pendientes. No guardar la transcripción en el historial.
- Si el procesamiento termina correctamente, borrar las copias locales del audio y la transcripción. Si falla, descartar la transcripción y conservar el audio sin vencimiento automático hasta que se reintente o se elimine manualmente.
- Permitir consultar y editar título, resumen y pendientes, y eliminar una reunión junto con todos sus pendientes.
- No ofrecer cuentas, login, nube ni sincronización entre computadoras.

El documento de alcance aprobado contiene las reglas de negocio completas, compatibilidad, costos y límites de v1.

## Estructura

    apps/
      api/                 # backend Bun + Hono MN-08
      web/                 # SPA React + TypeScript con Vite, integrada con la API local
      prototypes/          # dos POCs independientes con configuración propia
    packages/
      contracts/           # reservado para contratos compartidos
    tests/                 # reservado; sin suite consolidada del producto
    docs/
      api/
        API_CONTRACT.md
        FRONTEND_API_GUIDE.md
      decisions/
        MEETINGNOTES_V1_SCOPE.md
        TECH_DESITIONS_MVP.md
      plans/               # planes con estados individuales, incluido MN-08 aprobado

Los directorios reservados no significan que la aplicación, el workspace o la arquitectura estén implementados o aprobados.

POCs con código:

- **apps/prototypes/poc-record-audio/**: experimento de captura local para macOS y Windows.
- **apps/prototypes/poc-openai-macos/**: experimento macOS de transcripción y generación de notas con OpenAI.

Cada POC conserva su propio manifiesto, lockfile e instrucciones en su README. No hay un manifiesto ni lockfile consolidado en la raíz.

## Stack técnico aprobado

- **Frontend:** React + TypeScript estricto en una SPA Vite para el MVP.
- **Backend:** API Bun + Hono como proceso separado en `127.0.0.1:4174`; helpers nativos para macOS y Windows.
- **Datos:** Drizzle + SQL con SQLite local; el MVP adopta `bun:sqlite`, `drizzle-orm/bun-sqlite`, rutas de datos por sistema operativo y migraciones versionadas.
- **IA y validación:** Vercel AI SDK + Zod; OpenAI es el proveedor aprobado y los modelos/configuración adoptados se documentan en `TECH_DESITIONS_MVP.md`.
- **API backend:** proceso en `127.0.0.1:4174`, procesamiento asíncrono consultable por `captureId`, unicidad de reuniones por captura y orígenes SPA locales fijados en la sección 9 del registro técnico.
- **Interfaz y estado remoto:** Tailwind CSS y TanStack Query con fetch nativo. Zustand se usará solo si React Context no resulta suficiente.
- **Autenticación:** v1 no tendrá cuentas ni inicio de sesión. Si se aprueba un despliegue futuro en la nube, se usará el gateway SSO compartido.

El detalle técnico adoptado se registra en [TECH_DESITIONS_MVP.md](docs/decisions/TECH_DESITIONS_MVP.md). Los POCs siguen siendo experimentos separados; MN-08 autoriza la implementación del backend descrito, no la conversión íntegra de un POC en producto.

## Verificación y trabajo pendiente

- Verificación real de captura Windows en un equipo Windows.
- Verificación del helper, permisos y flujo de captura en macOS con el entorno local.
- Revisión pendiente de Ronald sobre objeciones o retiro del consentimiento; no atribuirle aprobación.
- Verificación manual del flujo completo de la SPA con captura real en macOS y Windows.
- CI y publicación siguen fuera del alcance de la configuración actual.

El alcance completo de v1 y las decisiones de negocio no deben volver a marcarse como pendientes. Cualquier ampliación o cambio de ese alcance requiere aprobación.

## Ejecutar en desarrollo

La API y la interfaz se ejecutan en terminales separadas. Configura `OPENAI_API_KEY` en `apps/api/.env` siguiendo [la guía del backend](apps/api/README.md).

En la primera terminal, inicia la API:

```sh
cd apps/api
bun install
bun run dev
```

En una segunda terminal, inicia la interfaz:

```sh
cd apps/web
bun install
bun run dev
```

Abre `http://127.0.0.1:5173` en el navegador.

## Desarrollo y validación

No hay comandos de desarrollo o validación en la raíz ni una suite consolidada de pruebas. Para la interfaz, consulta [apps/web/README.md](apps/web/README.md); para el backend, [apps/api/README.md](apps/api/README.md). Los POCs mantienen instrucciones independientes en sus propios README.
