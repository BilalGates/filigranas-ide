# Contraluz IV.2 · Resonancia — candidata experimental

Rama `feat/contraluz-resonancia`. Trama sigue siendo la interfaz predeterminada y no se ha eliminado nada.

## Cómo se elige

Ajustes → Apariencia (Trama: «Movimiento y apariencia»; Contraluz: «General y apariencia») → **Interfaz**, con miniaturas de las dos. La elección se guarda en `localStorage` (`filigranas.apariencia`), es independiente del tema y se aplica sin reiniciar.

## Arquitectura

| Pieza | Dónde | Qué hace |
|---|---|---|
| Selector de interfaz | `src/Root.tsx`, `src/appearance.ts`, `src/appearanceSwitch.ts` | Monta una sola interfaz. Contraluz se carga de forma diferida y, si falla al dibujarse, se vuelve a Trama solo y se avisa. |
| Continuidad | `src/continuity.ts`, `src/terminalHost.ts` | Pestañas de terminal compartidas. Un terminal se aparca mientras su pestaña siga abierta y su PTY no se cierra al cambiar de destino ni de interfaz. |
| Diario de permisos | `src/permissionJournal.ts` | Guarda las peticiones de permiso sin contestar (sesiones directas y Project Manager) para que la conversación que se monta después las recupere. |
| Contraluz | `src/contraluz/` | Marco, riel, Inicio, Workbench (conversación real, Hilos, herramientas, bandeja de terminales), Actividad, Brain y Ajustes. |
| Aislamiento de estilos | `contraluz.css` bajo `.cl-root`, animaciones `cl-*`, clases en conflicto con prefijo `cl-` (`collisions.txt`) | Ninguna interfaz pinta sobre la otra. |

Contraluz no duplica el backend, la base de datos, el motor de agentes ni los procesos de terminal. Usa `ipc.ts` y comparte con Trama la conversación (`Session`, `Coordinator`), el terminal, el editor, el diff, el árbol de archivos, el navegador, el onboarding y los almacenes de cuota y contexto.

## Correcciones de la esquina superior izquierda y del riel

- El indicador de selección (`.rail-plate::after`) se dibujaba a `left: -6px`, justo sobre el canto de la ventana: se recortaba y chocaba con el borde. Ahora queda dentro de la placa, centrado en vertical.
- El velo del riel (`.rail::before`) empezaba debajo de la cabecera y dejaba un escalón bajo el semáforo. Ahora continúa bajo el semáforo con un degradado y sin radio propio.
- La cabecera mide 48 pt y el semáforo es el nativo de macOS (16 pt de margen y 23 pt entre centros), según la norma del proyecto.
- El orillo inferior empieza después del riel y no cruza su indicador.
- Con la ventana inactiva, el indicador y la miga bajan un tono.

## Verificado

- `pnpm build` y `pnpm test`: 142 pruebas en verde, 7 de ellas nuevas (`tests/contraluzCore.test.ts`).
- En el navegador con el núcleo simulado: 10 alternancias Trama ↔ Contraluz conservan los mismos dos terminales (mismo xterm y mismo PTY) y la memoria se mantiene entre 39 y 46 MB sin crecer. Tras el cambio solo existen los lienzos de la interfaz activa.
- Arranque confirmado una sola vez por proceso: volver a Trama no repite el onboarding.

## Pendiente o limitado

- **Flujo y Grafo de Actividad**: Trabajo ofrece Lista y Cronología. La vista de Flujo con carriles por agente aún no está trasladada.
- **Conversación**: se usa el componente real compartido con la materia de Contraluz. Las cabeceras de agente con medallón y la tarjeta de permiso propia de Resonancia aún no están trasladadas.
- **Herramientas**: Observar, Studio y Entorno no están en la lente de Contraluz (siguen en Trama). Las terminales no se dividen en paneles.
- **Paleta ⌘K y panel de Atención**: los botones están, pero no abren nada todavía.
- **Corredera, laboratorio de instrumentos y la mayoría de Easter eggs**: solo está el retejido con doble clic en la cabecera de Inicio y la caja de música entre los sonidos.
- **Artefactos**: Filigranas no tiene ese concepto, así que no se muestran en Inicio ni en Hilos.
- **Tema «Sistema»**: es propio de Contraluz. Trama solo distingue claro y oscuro.

## Recuperación

1. Ajustes → Interfaz → Trama. El cambio es inmediato y no detiene agentes ni terminales.
2. Si Contraluz falla al dibujarse, la aplicación vuelve sola a Trama y lo avisa en notificaciones.
3. Si no se puede abrir Ajustes, ejecuta en la consola web de la app `localStorage.setItem('filigranas.apariencia','trama'); location.reload()`. Las preferencias de Contraluz (`contraluz.*`) se pueden borrar sin afectar a Trama.
4. Para descartar la rama: Trama no cambió de diseño. Los cambios compartidos son el terminal persistente, el diario de permisos y la continuidad, y se pueden revertir por commit.


## Auditoría de fidelidad (29/11/2026): estado de las 60 fichas

Corregidas en `feat/contraluz-fidelidad`: CL-02 (guard global de archivos sin guardar), CL-01 (Workbench y sus conversaciones siguen montadas al cambiar de destino; el resto de la continuidad sigue dependiendo del montaje en el cambio de interfaz), CL-05, CL-06 (workflow del PM), CL-10 (fallo y verificación a partir de las ejecuciones registradas), CL-14, CL-15, CL-16, CL-18, CL-19, CL-20, CL-23, CL-27, CL-30, CL-31, CL-33, CL-35, CL-36, CL-37, CL-38, CL-40, CL-41, CL-43.

Decisiones: CL-53 (`sessions.send` envuelto) se mantiene porque no hay un evento de usuario fiable por proveedor; se restaura al desmontar.

Pendientes (no corregidas): CL-03, 04, 07–09, 11–13, 17, 21, 22, 24–26, 28, 29, 32, 34, 39, 42, 44–49, 51, 52, 54–60. Sin validar en la aplicación nativa.

Actualización: también CL-44, CL-45, CL-59 (Acerca de y estado de sonido) y CL-07 en lo que respecta al puente de estilos (el compositor real usa ahora las clases que el DOM compartido emite). CL-42 y CL-08 quedan abiertas: la primera exige capturas nativas y la segunda un renderer propio de mensajes por tipo de `CItem`.

CL-08 (parcial): `ItemSkinContext` permite a Contraluz pintar mensajes de usuario y de agente con su gramática (burbuja, cabecera con medallón, cuerpo de lectura) sobre los mismos datos `CItem`; herramientas, comandos, cambios, planes y permisos siguen con el renderer común y su piel. Pendientes de la ficha: tabla de equivalencia completa por tipo, pliegues de artefacto y recibos.

CL-08 completa en lo que Filigranas tiene: razonamiento (recibo), comandos y herramientas (filas de herramienta con salida), avisos (evento), usuario y agente. Los «artefactos» de Resonancia no existen en Filigranas y no se simulan. CL-29: Brain permite crear, editar y olvidar recuerdos (con confirmación) a través de `brain.save`/`brain.forget`.

Siguen sin hacerse: paneles de terminal divididos (CL-21/22), Git Graph (CL-28), pestañas de la lente (CL-17) y las P2.

Hecho después: CL-28 (Historial con el grafo de Git real: ramas, etiquetas y cabeza), CL-21/22 (panel de terminales dividido: dos pestañas a la vez), CL-17 (pestañas de archivos en la lente, con retorno al árbol). Pendientes: las demás P1 sin listar arriba (CL-03, 04, 09, 11–13, 24–26, 32, 34, 39, 46–49, 51, 52, 54–58, 60) y las P2, y toda la validación nativa.

Además: CL-25 (representación «Plan» con el Flow real de Trama: asignación, aceptación, reintentos, pausa y dependencias), CL-03 (un proyecto archivado o retirado no puede seguir seleccionado), CL-46 (en la app nativa el sistema pinta los controles de ventana; no se dibujan semáforos propios). Pendientes tras esto: CL-04, 09, 11–13, 24, 26, 32, 34, 39, 47–49, 51, 52, 54–58, 60 y las P2 (CL-50, CL-53, CL-59 resto).

CL-24: Contraluz configura el watcher de proyecto o worktree visible (`git.watch`) y refresca revisiones con `project-changed`. CL-47: temas de Monaco `contraluz-dark`/`contraluz-light`, aplicados solo mientras Contraluz está montada, sin cargar Monaco antes de tiempo; Trama conserva el suyo (`filigranas-dark`). CL-12 (artefactos): Filigranas no tiene ese concepto; no se inventa y queda anotado como decisión de producto.

CL-55: Entorno abre la URL elegida en el Navegador de la lente y Studio crea una sesión de diseño y puede abrir el Navegador. CL-32: el Atlas de Brain permite ver también tareas y PR relacionados («Con tareas y PR», `memoryOnly:false`). Siguen pendientes: CL-04, 09, 11–13, 26, 34, 39, 48, 49, 51, 52, 54, 56–58, 60 y P2 restantes.

CL-09: algoritmo de capacidad puro y probado (`layout.ts`) con separador arrastrable y accesible, plegado del explorador y modo objeto con retorno (pendiente de validar en nativo). CL-26: Flujo por sesión con eje de horas, zoom, dependencias y foco por teclado; no inventa tiempos ni enlaces.

CL-34 (parcial): osciloscopio con la señal real de salida en el laboratorio de sonido; los demos no cuentan como hitos. CL-11: «Nuevo hilo» abre el formulario de encargo paralelo con selección de agente; crea la sesión y envía solo el encargo escrito, sin cambiar el hilo activo (validar en nativo).

CL-34 completa: laboratorio con teclas físicas por sonido, lectura LCD, osciloscopio con la señal real y fader de volumen. Los demos no crean tareas ni cuentan como hitos.

CL-60: Contraluz refleja su tema efectivo en `html.is-light` (sin persistirlo) para que menús y diálogos compartidos usen los tokens correctos, y lo restaura al salir. CL-51: Inicio permite crear y archivar proyectos con los servicios de espacio de trabajo existentes (archivar pide confirmación y es recuperable).

CL-39 (parcial): cambio de sesión (barrido de la mesa y sonido de pestaña) y apertura o cierre de la lente (animación y sonido) conectados a las interacciones reales; respetan Calma y movimiento reducido. Pendiente de validar en nativo.

CL-39 completa: los ocho gestos del Telar (pasada, batán, lanzadera, lente, registro, revelado, nudo y rotura) en `gestures.ts`, disparados por eventos reales (navegación, envío, encargo paralelo, lente, interruptores, apertura de un recuerdo, tarea terminada y error), independientes del sonido y apagados con Calma o movimiento reducido. CL-49 (parcial): grupos de radios con tabulador único y flechas; separadores con teclas y `aria-valuenow`. Pendiente de validar en nativo.

CL-53: la «décima pasada» y el gesto de envío escuchan `filigranas:session-sent` (emitido por `sessions.send` al aceptarse el mensaje); ya no se parchea ninguna función de IPC y los temporizadores se cancelan al salir.

Estado final de esta tanda. Sin tratar: CL-04 (identidad de PM de Codex en el catálogo, requiere ampliar el contrato de Rust), CL-13 (detalle de ejecución y relaciones de Hilos), CL-48 (consolidación del CSS), CL-52 (continuidad real de Inicio), CL-54 (matriz de paridad y CI de Windows), CL-56/57 (reconciliación autoritativa y seguridad de alternancia con actualización), CL-58 (virtualización de historiales), CL-50 y resto de CL-59/CL-49. CL-12 (artefactos) no existe en Filigranas: decisión de producto. Todo sigue sin validar en la aplicación nativa.

CL-04: la presencia del PM sale del catálogo (`pmClaude` y `pmCodexProjects`), no de un indicador local, y su estado (trabajando o esperando permiso) viene del almacén de actividad compartido. No hizo falta ampliar el contrato de Rust: el catálogo ya informa de PM Claude y Codex.

CL-50: licencia SIL OFL 1.1 completa con la atribución por familia en `src/assets/fonts/contraluz/OFL.txt`; las fuentes viajan en el bloque diferido de Contraluz (no se cargan con Trama ni desde la red). Los nombres de copyright por familia deben confirmarse contra los repositorios originales antes de publicar una versión estable.

CL-56: nuevo comando de Rust `session_pending_permissions` (solo lectura) con prueba unitaria: lista las peticiones de Claude vivas de una sesión con el formato de `control_request` y el identificador que espera `session_respond`; una petición cuyo proceso murió no se ofrece. `Session` reconcilia con él al montarse, además del diario. Las sesiones ACP y el PM de Codex siguen hidratándose por el diario. CL-57: cambiar de apariencia no toca SQLite, ni reinicia agentes ni terminales (los PTY se aparcan); el cierre de la aplicación y la actualización conservan su `CloseGuard` global.
