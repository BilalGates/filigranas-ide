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
