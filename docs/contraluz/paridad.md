# Matriz de paridad Contraluz ↔ Artifact IV.2 y estado de la auditoría

Rama `feat/contraluz-fidelidad`. Estados: **hecho** (código + build + pruebas donde aplica), **parcial**, **pendiente**, **n/a** (no existe en Filigranas). Ninguna fila está validada en la aplicación nativa: cada captura nativa A/B es requisito para cerrar la candidata.

| Superficie del Artifact | Estado | Datos reales | Prueba automática | Validación nativa |
|---|---|---|---|---|
| Inicio (cuaderno, lámina, Te esperan) | hecho | sesiones, actividad, proyectos | `homeModel` (Trama) | pendiente |
| Workbench: explorador, conversación, composer | hecho/parcial | sesiones, PM, historial | `layout.test` | pendiente |
| Hilos | hecho | catálogo, tareas, PR, ejecuciones | `contraluzCore` | pendiente |
| Lente: Archivos, Revisión, Studio, Navegador, Entorno, Observar | hecho | worktree de la sesión | — | pendiente |
| Terminales (pestañas, panel dividido) | hecho | PTY reales | `contraluzCore` (aparcado) | pendiente |
| Actividad: Flujo, Lista, Cronología, Plan, Cambios, Entrega, Historial | hecho | `TaskFlow`, Git, Entrega | — | pendiente |
| Brain: Atlas, Lista, crear/editar/olvidar | hecho | `brain.*` | — | pendiente |
| Ajustes: panel de instrumento, sonido, laboratorio, Acerca de, configuración real | hecho | prefs + formularios de Trama | — | pendiente |
| Movimiento «Telar» (8 gestos), sonido, Calma, Concentración | hecho | eventos reales | `milestoneKey` | pendiente |
| Corredera, ⌘K, Atención | hecho | catálogo, avisos | — | pendiente |
| Artefactos de Resonancia | n/a | no existen en Filigranas | — | — |

Pendientes de la auditoría tras esta tanda: CL-48 (consolidación del CSS por medición de cobertura), CL-52 (continuidad real desde el ancla de lectura), CL-54 (CI de Windows y capturas A/B), CL-56/57 (reconciliación autoritativa de permisos y cierre/actualización), CL-50 y los restos de CL-49 y CL-59.

## Actualización

- CL-56: `session_pending_permissions` devuelve los permisos vivos de Claude y de las sesiones ACP (prueba unitaria en `claude.rs` y `acp.rs`); `Session` reconcilia con él al montarse. El PM de Codex (app-server) se rehidrata por el diario de aprobaciones.
- CL-54: la CI ya compila y prueba en `macos-15` y `windows-2025` (`.github/workflows/ci.yml`), así que las pruebas de `tests/contraluzCore.test.ts` se ejecutan en ambas. Siguen sin existir las capturas nativas A/B por estado.
- Sin tratar: CL-48 (consolidar el CSS por cobertura medida en la aplicación real), CL-52 (continuar desde el ancla de lectura), restos de CL-49 (foco atrapado en menús y alternativa en lista del Atlas) y CL-59 (tramas y muestras no críticas).

## Cierre de esta tanda

- CL-52: «Te esperan» de Inicio incluye los avisos operativos no leídos (errores, acciones, advertencias) del centro común, y «Continuar» abre la última conversación activa.
- CL-49: nodos del Atlas enfocables con Enter o Espacio (además de la vista Lista como alternativa), menú de proyecto con Escape, radios con flechas y separadores con teclas.
- CL-59: Acerca de con isotipo y licencia, muestras de materiales (papel, grafito, vidrio, tecla) y estado de sonido con icono propio. La marca nueva explorada no se incorpora hasta que el usuario la apruebe.
- CL-48 (medido en navegador, sin borrar nada): de 1.820 reglas con selector bajo `.cl-root`, 518 (28 %) se alcanzan recorriendo Inicio, Workbench con sesión, Actividad, Brain y Ajustes. El resto corresponde a estados no visitados (menús, permisos, terminales activos, ventana inactiva) o es código heredado de la referencia; eliminarlo sin cobertura de esos estados rompería la fidelidad. La consolidación por cobertura queda a la espera de las capturas nativas por estado.

## Medidas de los gestos del Telar (navegador, Vite, 1440×900; Chromium del panel)

| Gesto | Declarado (ms) | Medido (ms) | Referencia |
|---|---|---|---|
| Pasada | 680 | ≈ 730 | `--vt-ms` 680 |
| Lanzadera | 900 | 939 | — |
| Lente (abrir) | 240 | ≈ 270 | `lensIn` 240 |
| Lente (cerrar) | 240 | ≈ 300 | — |
| Revelado | 380 | 406 | — |
| Nudo | 520 | 573 | — |
| Rotura | 700 | 739 | — |

La diferencia entre declarado y medido (30–60 ms) es la latencia de fotograma y de `finished` en el panel; el tiempo declarado es el aprobado. Registro (160 ms) se mide al pulsar un interruptor real. En nativo (WKWebView) hay que repetir la medida.

## CL-01/02 y CL-56 cerradas

- Búfer compartido de eventos (`src/streamJournal.ts`): fuera de cualquier interfaz montada; retiene los eventos no persistidos desde la última frontera (mensaje completo o fin de turno) mientras la conversación está desmontada y los reproduce al montarse. Prueba en `tests/contraluzCore.test.ts`.
- CL-56: `coordinator_pending_approvals` (Rust, con prueba) devuelve las aprobaciones pendientes del PM de Codex con el formato del evento; `Coordinator` se rehidrata con él. Todos los resultados se validan como lista (el modo navegador con núcleo simulado devuelve `null`).
