# ADR-001 · Propietario del runtime y extracción incremental

2026-12-03 · base `f6abf6d` · decisión limitada al núcleo local; ensayo global snapshot/replay pendiente.

El runtime Tauri actual sigue siendo el propietario único de SQLite, agentes, PTY, servicios y despacho por perfil. `AppState` conserva esos recursos, `filigranas.lock` evita abrir el mismo perfil simultáneamente y navegar entre superficies no debe terminar procesos. La interfaz proyecta el estado. Los journals del renderer son cachés recuperables y no acreditan durabilidad del host.

Se elige corregir primero el núcleo existente y extraer servicios de dominio incrementalmente. No se crea un segundo scheduler ni otro dueño de SQLite. La identidad de ejecución se persiste en el perfil y viaja en el contrato de Workspace. Es una decisión reversible para E1; no habilita conexiones entrantes ni certifica RM-04.

Alternativas consideradas:

- Un daemon dedicado separaría la vida del host de sus ventanas, pero añade transporte, autenticación, actualización y cleanup sin ensayos actuales. Su adopción depende de GF Remote y de demostrar que el runtime existente no cubre el ciclo de vida requerido.
- Mantener todos los chats históricos montados evita algunos problemas de listeners, pero no cumple el presupuesto de recursos ni rehidratación. Se conserva ejecución en backend y se corrigen las proyecciones desmontables.
- Exponer directamente los comandos Tauri por red comparte funciones pero elude la frontera de autenticación y alcance; no se adopta. Los servicios comunes podrán reutilizarse tras contratos probados.

Pruebas que sustentan el alcance actual: lock por perfil y recuperación de runs en suite Rust; fixture ACP de identidad/transcript/permisos; servicio local efímero con logs y parada; fixture de streaming/navegación en Chrome. Los nuevos ensayos S1 reproducen dos pérdidas de texto y corrigen retención/rehidratación sin cambiar el propietario de ejecución. [Informe Sol](sesiones/SOL_RUNTIME.md), cuando se integre la revisión.

Contrato que falta ensayar antes de congelar el dominio: snapshot autoritativo con cursor, replay/deltas deduplicados y detección de huecos; journal de permisos por turno/generación; resolución de ámbito host/proyecto/objetivo/checkout en backend; reattach a recurso vivo frente a proceso terminado. Persistir intención antes de efectos externos y reconciliar incertidumbre; no prometer exactly-once con proveedores.

La prueba de snapshot/replay disponible no es atómica ni versionada: GF núcleo permanece parcial. Tampoco se ha probado actividad del host con todos sus clientes cerrados. Salir de Tauri termina recursos actuales; cerrar una vista, una ventana, suspender y apagar el host son casos distintos. No prometer continuidad Remote a partir de este ADR.
