# Retomar el front Contraluz IV.2

Rama `feat/front-contraluz`. Sin merge y sin PR: abrirlos necesita la autorización del usuario.
Commits a nombre de BilalGates <169471003+BilalGates@users.noreply.github.com>, sin trailers Co-Authored-By. Todo en español.

## Objetivo y regla número uno

La app tiene que ser IDÉNTICA al Artifact «Contraluz IV.2 Resonancia» (https://claude.ai/artifact/TjAEvnzL1bs5r5xANFDUVN).
Plan por fases: https://claude.ai/artifact/X2bZ9kLJoGHKMdiiGXQwjZ. Trama se eliminó por completo. Sin React, en TypeScript.
Las pantallas o funciones que no salen en el Artifact se crean con el mismo estilo (marcado y clases del Artifact, sin CSS nuevo salvo `src/puente/nativo.css`).

## Arquitectura (léelo antes de tocar nada)

- `public/contraluz/especimen.js` es el guion del Artifact, **sin editar**, y se carga como script clásico. Es la vista.
  - Sus `const` de nivel superior (S, ACT, PROJECTS, PROVIDERS, FILES, ARTIFACTS, TIMELINE, BRAIN_OTHER, ATLAS_EDGES, ATLAS_SECT, ISO_SMALL, `task`, `reduceMotion`…) **no** son propiedades de `window`. Se declaran en `src/puente/globales.d.ts` y se mutan en el sitio (`splice`, nunca reasignar).
  - Sus `function` sí son propiedades de `window`: el puente las sustituye (`Object.assign(window, {...})`) y el guion las llama por nombre.
  - Ojo con las reasignaciones internas (por ejemplo, `renderBrain = function…` guarda la original en una `const`): hay que sustituir la función entera.
- `src/contraluz/contraluz.css` es el CSS del Artifact y **no se edita**.
- `src/puente/*.ts` conecta cada zona con el núcleo (Tauri). `src/main.ts › arrancar()` monta los módulos en orden.
- `src/puente/ciclo.ts`:
  - `alPintar` se ejecuta antes de cada `render()`.
  - `trasPintar` se ejecuta después.
  - `pintarPronto` agrupa los pintados.
- IDs:
  - Proyectos: `p1…`.
  - Sesiones reales: `c{n}`.
  - Project Manager: `pm-{pid}`.
  - Borradores: `n…`.
  - Permisos: `q{requestId}`.
  - Tareas: `T-{n}`.
  - Recuerdos: `m{id}`; inferencias: `i{id}`.
- Modos de ejecución:
  - En Tauri corre el puente.
  - En un navegador sin Tauri se ve el Artifact puro.
  - `?nucleo=simulado` en dev (puerto 1420) usa el núcleo simulado de `src/mock.ts`.

## Cómo verificar

1. `pnpm exec tsc --noEmit -p .` comprueba los tipos.
2. `pnpm test` ejecuta las pruebas unitarias (39 en verde).
3. Fidelidad: `pnpm build`, luego `pnpm exec vite preview --port 4173`, luego `node tests/fidelidad/comparar.mjs` (20 estados, todos idénticos).
   - Antes, mata las previsualizaciones viejas: `ps aux | grep "vite.js preview"`. `pkill -f "vite preview"` no las encuentra.
4. `cd src-tauri && cargo check`.
5. Comprobación visual: scripts de Playwright contra `http://localhost:1420/?nucleo=simulado`, con capturas que se revisan a mano.

## Hecho (por commits)

- **Fases 0–3:**
  - Marco nativo.
  - Inicio.
  - Workbench: conversación Claude y Codex, proveedores y cuotas, modos de permiso, Hilos, menú de proyecto, Archivos, Observar, Revisión, terminales PTY, Entorno, Navegador nativo, Studio y bobina de contexto con tokens reales.
- **Fase 4 · Actividad:**
  - `src/puente/actividad.ts` vuelca `task_flow` en `S.tasks`.
  - Flujo con el eje de hora real: filas por agente, lo pendiente a lápiz por huecos, commits y PR de las sesiones.
  - Lista, Cronología y ficha de tarea: aceptar con evidencia, iniciar, detener y pedir corrección.
  - `src/puente/cambios.ts`:
    - Línea de entrega real: estado de Git, log, `pr_list_repo`, `pr_detail` y comprobaciones de CI.
    - Historial con carriles.
    - Diff por commit (`git_diff_ref`).
    - Integración con la revisión con código del núcleo (`pr_review_merge_number` y luego `pr_merge`).
- **Fase 5 · Brain:**
  - `src/puente/brain.ts` lee recuerdos (`brain_search` más la validez de `brain_graph`), relaciones (`brain_links`) e inferencias.
  - Biblioteca y Atlas con contexto: tareas, conversaciones y agentes.
  - Notas nuevas y edición con versión.
  - «Archivar» pone `validUntil` a ahora.
  - Aprobar o descartar propuestas.
  - Brain de otro proyecto en solo lectura (D05).

## Pendiente, en este orden

1. **Fase 5, remates:**
   - En el menú contextual de Brain del guion (línea ~4307 de `especimen.js`), «Copiar referencia» usa `brain://filigranas-ide/…`. Hay que sustituir ese caso.
   - La paleta (línea ~1483) busca en `S.brainItems` con `scope='filigranas'`. Debe usar `'propio'`.
   - Brain conserva un `setInterval` provisional para volver al ámbito propio al cambiar de proyecto. Conviene cambiarlo por un `alPintar`.
2. **Fase 6 · Ajustes:**
   - Sustituir `renderSettings` y sus `set*` (apariencia, proveedores y Jev, roles y permisos, extensiones, atajos, datos, acerca de) por datos reales. Hay IPC para cada uno: `jev`, `providers`, `extensions`, `skills`, `capabilities`, `instructions`, `health`, `updates`.
   - Quitar los restos del «espécimen» (por ejemplo, «Simulación del espécimen»).
3. **Fase 7 · lo que falta en el Artifact, con su estilo:**
   - Onboarding con el espacio de trabajo vacío.
   - Conflictos.
   - Salud del código (`health`).
   - Publicar PR (`pr_draft`, `pr_review_publish`, `pr_publish`).
   - Conectar GitHub (`github_login_*`).
   - Instrucciones y capacidades.
   - Guarda de cierre (`close_guard`).
   - Controles de ventana en Windows (en macOS se sigue la norma de los semáforos).
   - Clonar repositorio (`ACT.clone` muestra ahora un aviso provisional).
   - Borrar historial.
   - Estado «run» de los terminales.
   - Artifacts u Objeto del Workbench: el núcleo aún no tiene ese concepto.
4. **Fase 8:**
   - Adaptaciones del back.
   - Pruebas.
   - Validación nativa en el Mac del usuario.
   - No sustituir el `.app` instalado sin autorización.
   - No tocar `/Users/bilalwriach/repositorios/filigranas-ide`.

## Restaurar la rama si el contenedor se perdió

En `/mnt/project-files/contraluz/` hay un bundle (`feat-front-contraluz.bundle`):

```
git fetch /ruta/feat-front-contraluz.bundle feat/front-contraluz:feat/front-contraluz
```
