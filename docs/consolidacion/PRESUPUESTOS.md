# NF-01 · Línea base y presupuestos de trabajo

2026-12-03 · base `f6abf6d` · macOS arm64 · Chrome · núcleo simulado.

Estos son presupuestos técnicos provisionales propuestos para orientar desarrollo y detectar regresiones; no sustituyen los criterios T00–T123 ausentes. Una muestra no acredita percentiles entre ejecuciones ni cumplimiento nativo. Reconciliar con el original completo antes de certificar NF-01 o gates.

| Dimensión | Línea base observada | Presupuesto provisional / siguiente medición |
|---|---|---|
| Streaming UI | 6 sesiones, 20 mensajes por sesión, 300 eventos/s, 6 s; p95 retraso 9 ms, máximo 21 ms, 0 tareas largas | Conservar 6/6 clics y 0 errores; umbral existente del ensayo `--max-bloqueo 0.35` es un detector grueso, no objetivo de fluidez final. Repetir 3 veces en reposo y cargar historial mayor antes de fijar p95 nativo. |
| Navegación con trabajo activo | 6/6 cambios de destino mientras emiten fixtures | Cero cancelaciones/pérdidas por navegación; medir latencia clic→vista y conservar selección bajo respuestas tardías. Pruebas sobre bridge real no acreditan proveedor real. |
| Integridad | 291 tests Rust del corte C0 / 20 externas ignoradas; rollback tardío y restore de backup WAL correctos | Cero pérdida de registros ni avance de versión al fallar; 0 escrituras al abrir esquema futuro. Mantener pruebas de apertura nueva y previa por cada nueva migración. |
| Búfer de stream | Antes, hasta 4000 eventos por sesión solo mientras desmontada; corte S1 propone fragmento continuo con gap explícito | Falta presupuesto por bytes y límite agregado por perfil. No declarar estable a 1/8 h hasta medir RSS/heap, sesiones archivadas y liberación de listeners. |
| Memoria / procesos / PTY | Desconocido en aplicación nativa para este HEAD | Medir reposo y 1/6 sesiones, terminales, navegación y cierre; no inventar MB ni tolerancia. Registrar versión OS, CPU/RAM, perfil sintético y procesos reales. |
| Apertura / restauración | Sin medición nativa actual | Medir perfil pequeño/grande, con/sin migración; separar backup/integrity_check del arranque habitual. No repetir copia en esquema actual. |
| Runtime aislado / Remote / QA | No ensayados realmente | Medir RAM/disco, framing, reconexión y latencia antes de habilitar capacidades. `docker` presente no acredita Docker Sandboxes. |
| Tokens / coste | Sin fixture A/B actual | TK-02 propone ≥20% menos entrada redundante, conservando aceptación y originales. Conservar desconocido distinto de 0; no inventar coste de modelos. |

Reproducción y datos crudos de esta muestra: [registro maestro §6](IMPLEMENTACION_Y_EVIDENCIAS.md#6-evidencias-activas-de-c0), [streaming.json](evidencias/2026-12-03-macos/streaming.json). No se ha ejecutado soak nativo ni benchmark comparativo Orca/VS Code. Las medidas del semáforo macOS permanecen en su norma vigente; este corte no cambia ventana, Tauri ni CSS.
