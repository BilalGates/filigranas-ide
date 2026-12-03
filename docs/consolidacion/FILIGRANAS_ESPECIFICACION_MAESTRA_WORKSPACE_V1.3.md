# FILIGRANAS IDE
## Especificación maestra de Workspace, autonomía, ejecución aislada, QA y entrega

**Versión:** 1.3 · 3 de diciembre de 2026  
**Repositorio:** https://github.com/ProyectoGT/filigranas-ide  
**Destinatario:** agente responsable de implementar y verificar la evolución de Filigranas.  
**Estado:** especificación maestra de implementación revisada; dirección funcional de Workspace aceptada como concepto. Requisitos de producto preservados. Contratos y valores de partida sujetos a las comprobaciones y puertas de aceptación descritas. No certifica el estado actual del software ni la compatibilidad de las integraciones.

> **Objetivo:** que Filigranas sea el lugar donde vive el trabajo: abrir un objetivo, conversar con agentes, adjuntar referencias correctamente, dirigir el trabajo mientras se ejecuta, ver los resultados en Studio, revisar GitHub y CI, ejecutar servicios en Docker Sandboxes, verificar aplicaciones desde Browser, desplegarlas y gestionar sus dominios con Dokploy y Cloudflare desde Entrega, y continuar desde otro ordenador en el mismo workspace sin reconstruir el contexto. Una interfaz tranquila, un backend fiable y la máxima autonomía que permitan los permisos y las cuotas elegidos por el usuario.

Este documento consolida y amplía `Filigranas_vs_Orca_Diagnostico.pdf` y `Filigranas_vs_Orca_Evidencias.md`. Es la referencia de implementación de esta etapa. La versión 1.1 incorporó Remote y Dokploy (nombre de producto asumido a partir de «dolliy», pendiente de confirmar antes de conectar una instancia real). La versión 1.2 conserva los 47 requisitos y 75 pruebas de v1.1, añade Docker Sandboxes obligatorio para entornos/containers nuevos de desarrollo, QA real con control del Browser y cursor animado, y Cloudflare para dominios/DNS. La versión 1.3 conserva los 64 requisitos y 103 pruebas de v1.2 y añade siete requisitos de consolidación y 21 casos de aceptación. En total: **71 requisitos y 124 pruebas de aceptación**. Los IDs previos permanecen. La revisión 1.3 refuerza la viabilidad previa, el propietario único del runtime, el control global de automatización, la ergonomía, los presupuestos medibles y el despliegue incremental del propio IDE. La planificación y reglas de habilitación de v1.3 sustituyen a las de v1.2; el aislamiento obligatorio de contenedores nuevos y las garantías de seguridad permanecen. Las auditorías anteriores siguen siendo fuentes de evidencia, no listados de defectos actuales confirmados. Ante cualquier contradicción, prevalecen los requisitos de producto de este documento y las políticas de seguridad vigentes; verifica la situación de cada función en el HEAD real.

## Lectura ejecutiva — mandato de implementación v1.3

**No es una orden de reescribir todo Filigranas ni de activar todas las integraciones de una vez.** Es un contrato para evolucionar un producto que ya funciona. El agente debe entregar mejoras pequeñas, verticales y verificables, sin esperar a completar Remote, QA y despliegue para que el usuario disfrute de un Workspace fiable.

| Entrega | Resultado útil para el usuario | Condición de habilitación |
|---|---|---|
| E1 · Núcleo fiable | Workspace, historial, imágenes intercaladas, colas, steer, cambio de modelo y herramientas sin cruces ni pérdidas. | Viabilidad del núcleo, pruebas nativas del alcance, seguridad y rendimiento. |
| E2 · Trabajo organizado | Ideas, tareas, Studio, revisión cruzada, chat limpio y economía de contexto; continuidad manual y automatización autorizada donde el runtime ya sea apto. | E1 estable; contratos de proveedor, recuperación y controles de automatización probados. |
| E3 · Ejecución y movilidad | Sandboxes reales, Browser QA observable y conexión Mac–ThinkPad a la misma sesión. | Fronteras de ejecución y acceso verificadas; compatibilidad real y capacidad medida. |
| E4 · Entrega verificada | GitHub/CI, reparación limitada, Dokploy y Cloudflare; desde cambio hasta URL verificada. | Aislamiento, QA, permisos, operaciones externas reconciliables y pruebas en destinos de ensayo. |
| E5 · Madurez | Producto cohesionado, candidato instalable, auditoría independiente y aceptación final. | Pruebas de extremo a extremo, recuperación y comparación honesta con Orca/VS Code. |

**Tres prohibiciones:** no sacrificar el uso diario por una integración opcional; no resolver un bloqueo de proveedor simulando éxito o reduciendo seguridad; no declarar completa una entrega con pruebas obligatorias sin ejecutar. Si una capacidad externa no está disponible, se deshabilita con diagnóstico. El resto de una entrega independiente puede continuar, pero la capacidad bloqueada permanece en el registro hasta validarse.

**Orden de decisión:** primero verificar HEAD y capacidades reales; luego cerrar contratos comunes y límites; después implementar; finalmente habilitar. El agente puede resolver detalles reversibles con autonomía. Las elecciones irreversibles o que amplían acceso, gasto, distribución o autoridad se documentan y se someten a la autorización aplicable. La aprobación de este documento no equivale a conceder acceso a producción.

Esta especificación es también un contrato de comunicación: en chat, mostrar qué se ha hecho, qué se ha comprobado y qué bloquea el siguiente paso. No volcar inventarios ni logs extensos cuando basten enlaces al registro maestro.

## Índice

1. Encargo al agente y reglas de ejecución
2. Diagnóstico de producto y referencia Orca/T3 Code
3. Workspace: modelo, navegación y recuperación
4. Ideas, pendientes y tareas
5. Sesiones y compositor multimodal ordenado
6. Cola de mensajes y steering
7. Cambio de modelo y continuidad entre proveedores
8. Ahorro de tokens y política de contexto
9. Cuotas, relevo y reanudación automática
10. Studio: artefactos, mockups y resultados
11. GitHub, Browser, editor y terminal
12. Orquestación, revisión cruzada y reparación de CI
13. Chat limpio, breve y verificable
14. Filigranas Remote: trabajo desde otros ordenadores
15. Dokploy: despliegue integrado
16. Docker Sandboxes: ejecución aislada
17. QA visual y funcional con el Browser interno
18. Cloudflare: dominios, DNS y continuidad de despliegue
19. Contrato técnico, seguridad y migraciones
20. Plan de implementación por fases
21. Pruebas y puertas de aceptación
22. Revisión crítica, entregables y cierre
23. Fuentes y puntos de anclaje históricos

---

## 1. Encargo al agente y reglas de ejecución

Lee el documento entero antes de modificar el código. Tu misión no es añadir pantallas aisladas: es consolidar el producto de extremo a extremo. Actúa como ingeniero responsable del frontend, backend, persistencia, integraciones y calidad. Si es necesario intervenir Rust, SQLite, protocolos IPC o adaptadores de proveedores, hazlo de forma justificada; no intentes resolver problemas de identidad, recuperación o autorización con CSS o estado local de React.

### 1.1. Método obligatorio

1. Fija el SHA exacto de la última revisión disponible, rama y estado del árbol. Comprueba los cambios de terceros, el estado de PR y las instrucciones del repositorio. No sobrescribas trabajo ajeno. Crea una rama de trabajo a partir de la base acordada.
2. Haz un inventario corto de las capacidades actuales frente a los identificadores de esta especificación: `existente y verificada`, `existente parcial`, `ausente`, `regresión`, `bloqueada` o `no aplicable justificado`. Incluye rutas, funciones, esquema y pruebas. Si ya está resuelto, compruébalo y reutilízalo.
3. Establece línea base: suites Rust/TypeScript/E2E, compilación, flujos nativos disponibles, métricas de navegación y streaming, y estado de las migraciones. Repite los escenarios históricos pertinentes, no todas las auditorías desde cero.
4. Diseña los cambios mínimos que cubran cada fase. Documenta decisiones de arquitectura significativas y alternativas rechazadas. Implementa verticalmente (persistencia, backend, IPC, estado, interfaz, pruebas) y comprueba la integración antes de ampliar alcance.
5. Mantén un único registro de implementación y evidencias con el estado de cada requisito y prueba. Incluye comandos, resultados, commit, limitaciones, regresiones y decisiones. Tras cada fase, revisa críticamente el diff, reproduce errores, corrige y vuelve a probar. La investigación de compatibilidad (VT-01), los presupuestos medibles (NF-01) y la política global (AU-04–05) son trabajo previo, no tareas a dejar para el cierre. La secuencia de la sección 20 y los gates asociados gobiernan la activabilidad de cada función.
6. Trabaja de manera autónoma dentro del alcance autorizado. No pidas validación de cada detalle técnico reversible; eleva cambios de contrato, pérdida potencial de datos, permisos nuevos, gasto excepcional o publicación que no estén autorizados. No hagas merge a la rama protegida, no publiques release estable ni alteres credenciales o repositorios reales sin autorización explícita aplicable.

### 1.2. Principios no negociables

- **Workspace primero.** Ninguna función nueva debe añadir otra fuente de verdad para el contexto seleccionado.
- **Preservar lo que funciona.** Trama y Contraluz deben compartir núcleo; mantener las capacidades y protecciones de Brain, Jev, Larry, Flow, Entrega, Studio, Browser y terminales. No eliminar una apariencia ni cambiar el logo por iniciativa propia. Contraluz IV.2 — Resonancia conserva su identidad visual, temas, hilos perimetrales, AmbientField, Liquid Glass, modos Calma/Concentración y Corredera; adaptar composición sin reinterpretar su lenguaje.
- **No duplicar motores.** Ya existen tareas, runs, cola, enrutamiento, handoff, Studio y política de entrega en cortes históricos. Ampliar el sistema real si sigue presente. No crear un scheduler de IA separado por cada nueva superficie.
- **Datos durables; vistas ligeras.** La navegación no debe detener un trabajo. Los permisos, mensajes, resultados y decisiones no deben depender de un componente montado. El host de ejecución, no el ordenador desde el que se mira, es dueño de los recursos y del estado operativo. El modo local sigue funcionando sin infraestructura remota.
- **Autonomía con límites.** El usuario conserva control sobre proveedor, modelo, alcance, coste, ejecución, publicación y merge. Un worktree no es un sandbox de seguridad. Las capacidades efectivas se verifican en el backend.
- **Ninguna evidencia inventada.** Un mockup, una llamada simulada, un test unitario o una respuesta del modelo no prueban una integración nativa. No ocultar fallos tras estados de éxito.
- **Sandboxes de desarrollo obligatorios.** Toda creación nueva de contenedores y servicios de desarrollo/QA desde Filigranas se realiza en Docker Sandboxes (SB-01–06); sin fallback a daemon ordinario. Las operaciones de producción son efectos autorizados del proveedor Dokploy, no acceso al Docker de producción desde el agente.
- **QA y dominios con evidencias.** Browser QA controla solo la sesión autorizada; DNS y TLS son acciones separadas de Git, CI y despliegue. Una prueba verde no concede permiso de publicación ni de escritura DNS.
- **Cero regresiones deliberadas.** No sacrificar fidelidad, permisos, historial, fiabilidad o accesibilidad para obtener un menor coste o terminar antes.

### 1.3. Prioridades

P0 = requisito fundacional o frontera de seguridad que bloquea la **capacidad y entrega dependientes** si falla; P1 = imprescindible para la experiencia objetivo, se implementa sobre los cimientos P0; P2 = mejora posterior condicionada a decisión y mediciones. Estas prioridades son de entrega, no clasificación de vulnerabilidades. Un P0 de escritura DNS no bloquea corregir el compositor local, pero sí toda activación de escritura DNS. Un P0 de integridad, identidad, permisos o migración común bloquea cualquier entrega que lo use. Ninguna prioridad permite omitir pruebas de seguridad o declarar satisfecha una capacidad no ejecutada. Una entrega parcial no equivale al producto completo.

### VT-01 · Viabilidad previa y matriz de capacidades · P0

Antes de congelar el modelo de dominio o invertir en pantallas dependientes, ejecutar pequeños ensayos técnicos sobre el HEAD real y registrar resultados con versión, plataforma, protocolo, entradas, salidas y fuente. No crear un segundo producto ni programar la interfaz final durante estos ensayos. Conservar código de prueba reproducible y separar hechos de hipótesis.

| Decisión que debe cerrarse | Ensayo mínimo | Si falla o no puede verificarse |
|---|---|---|
| Núcleo y ownership | Identificar quién posee SQLite, procesos, streams y scheduler en el IDE actual; probar un snapshot/replay, continuidad tras desmontar vista y una operación de servicio común. Comparar daemon dedicado, runtime actual supervisado y extracción incremental. | No cambiar esquema central ni contratos incompatibles hasta elegir solución probada o un diseño reversible. |
| Modelos y sesiones | Claude/Codex y cada adaptador que se anuncie: payload con texto/imagen en orden, stream, permiso, cancelación, cambio de modelo, reattach y steer cuando soportados. Registrar por modelo/protocolo si es nativo, adaptación semántica verificada, no compatible o pendiente. | Bloquear solo la operación no soportada; conservar orden y original; no anunciar paridad. Si falta un adaptador crítico, definir alcance de la entrega antes de construir dependencias. |
| Docker Sandboxes | Sobre el host de ejecución objetivo: instalación/versión/licencia, virtualización, sandbox real, daemon privado, checkout aislado, transporte nativo de ambos agentes, PTY, preview loopback, permisos y recuperación. Medir RAM/disco y límites; comprobar que no se usa el daemon host. | El modo local del IDE y conversaciones no dependientes continúan. Bloquear contenedores nuevos, QA/ejecuciones protegidas y cualquier automatización que requiera ese runtime. No convertir Docker Engine en sustituto. |
| Browser QA | Probar en entorno autorizado que el frame mostrado pertenece a la página controlada, acciones y resultados verificables, perfil aislado, toma de control, política de orígenes, cancelación, red privada y trace. Comparar WebView existente con navegador dedicado antes de elegir. | Mantener Browser manual; QA no se habilita con screenshots ficticios ni un puente privilegiado. |
| Remote | Probar un host único y un cliente de ensayo sobre ruta privada, identidad mutua, snapshot/delta, revocación y reconexión con turno activo. Medir transporte y versionado. | No abrir IPC al exterior. No exigir red o un servidor extra para usar el IDE local. |
| Dokploy y Cloudflare | Consultar contratos oficiales y versión de una instancia/zona de ensayo si están autorizadas: lectura y alcance, identificación de revisión, reconciliación de efectos, capacidad de rollback, DNS y escritor efectivo. Probar sin tocar producción. | Permitir solo capacidades verificadas; sin instancia/token, estado bloqueado y fixtures de contrato, no una aprobación de integración real. |

Clasificar cada celda de capacidad como **verificada**, **compatible con adaptación verificada**, **no compatible**, **bloqueada** o **pendiente de prueba**. La matriz por plataforma y adaptador debe ser consumible por el backend y por la UI: no una tabla estática que pueda divergir de capacidades detectadas. Un ensayo en Linux no acredita Mac o Windows; una API simulada no acredita producción. La prueba de viabilidad del núcleo es prerrequisito de E1; las demás se investigan en G0 y bloquean su activación dependiente hasta cerrarse. Si una limitación invalida el diseño común, escalarla antes de cambiarlo. Si no afecta al núcleo, continuar E1 sin prometer la función bloqueada.

## 2. Diagnóstico de producto y referencia Orca/T3 Code

Orca es una referencia de cohesión: el trabajo se agrupa por workspace/worktree con sus pestañas y sesiones, no por una colección de herramientas inconexas. Filigranas tiene un potencial propio gracias a sus agentes, PM, tareas, memoria, flujo de verificación y diseño. Hay que aprovecharlo y reducir fricción.

| Área | Referencia externa documentada | Decisión para Filigranas |
|---|---|---|
| Unidad de trabajo | Orca: worktrees, tabs y paneles por contexto | Varios objetivos por proyecto, checkout explícito por workspace, varios hilos por objetivo. |
| Continuidad | Orca: restauración de layout y sesiones; daemon PTY con límites | Estado durable independiente del renderer; restauración fiable y runtime de host desacoplado para el modo remoto. |
| Trabajo remoto | Orca: servidor remoto y worktrees SSH; Claude Code: Remote Control de una sesión local | Mac anfitrión, ThinkPad cliente, misma sesión y mismo runtime; SSH y servidor sin escritorio como ampliaciones diferenciadas. |
| Despliegue | Dokploy: API de aplicaciones/Compose, estado, colas, logs y rollback | Extender Entrega con un proveedor de despliegue; ligar cada operación a destino, entorno y revisión verificable. |
| Ejecución aislada | Docker Sandboxes: CLI oficial y microVMs con daemon propio | Integrar el runtime y exigir aislamiento de contenedores nuevos; no copiar la sesión local al cliente remoto. |
| QA y dominios | Playwright: contextos y trazas; Dokploy/Cloudflare: dominios y DNS | Browser controlable con evidencia, QA de staging y vínculo de entrega hasta URL verificada. |
| Ideas y notas | Orca: GitHub Projects, Markdown y plugins | Bandeja personal local por proyecto, vinculada al motor de tareas existente. |
| Orquestación | Orca: runs, dispatch, mensajes y gates; parte experimental | PM y runs existentes; agentes de primer nivel, coordinación y revisión real. |
| Revisión | Orca: anotaciones en diff; T3: referencias entre hilos | Comentarios contextualizados, revisión cruzada sobre SHA concreto, Larry y Entrega. |
| Chat | Orca: superficies de chat/terminal, colas y forks | Sesión lógica independiente del modelo, bloques multimodales ordenados, cola y steer. |
| Identidad | Contraluz, Brain, Jev, Larry | Mantener el carácter de Filigranas. No copiar el aspecto de Orca. |
| Madurez | Sin benchmark comparable de ambas apps | Medir antes de declarar un ganador de velocidad, seguridad o fiabilidad. |

La publicación de SergioGMN enlazada por el usuario se identificó en el análisis previo como referencia a **T3 Code**, no como una demo de Orca. Del hilo público y documentación asociada se extrajeron los siguientes principios: agentes de primer nivel visibles, referencias a conversaciones y fragmentos, revisión adversarial entre modelos y captura por dictado (aprovechar el sistema operativo si existe). No se obtuvo el vídeo completo ni sus subtítulos: no atribuirle una transcripción ni convertir esos indicios en especificaciones de su producto.

El prototipo interactivo aceptado por el usuario representa la dirección funcional: selector de proyecto, columna de objetivos, conversación central con pestañas de agente, panel contextual de Hilos/Tareas/Ideas/Cambios y terminal inferior con pestañas. Puede alternarse tema y concentración. Cambiar de objetivo conserva estado de demostración. **La demo era simulada:** los estados, conversaciones, ramas y terminales ficticios no son implementación ni evidencia de que funcione el backend. No copiar sus datos, su lógica de estados simplificada ni sustituir el Artifact de Contraluz por su CSS. La UI definitiva debe ser coherente con la identidad existente.

## 3. Workspace: modelo, navegación y recuperación

### WS-01 · Identidad estable por objetivo · P0

Modelo conceptual (los nombres son orientativos, no una exigencia de crear tablas nuevas):

```text
Proyecto / repositorio (identidad estable y raíz autorizada por host)
  ├─ PM del proyecto y bandeja de ideas
  ├─ Workspace general (checkout principal, chat libre)
  └─ Workspace de objetivo A (checkout, base y rama)
       ├─ Hilos lógicos: Claude, Codex, otros autorizados
       │    └─ Segmentos nativos de proveedor → turnos → intentos/eventos
       ├─ Tareas y dependencias → runs → revisión/evidencia
       ├─ Entorno Docker Sandboxes (cuando hay ejecución aislada) → servicios/PTY/QA
       ├─ Terminales, editor, cambios, Browser, Studio
       ├─ Entrega → CI / Dokploy / dominios Cloudflare / evidencia QA
       └─ Layout, foco, borradores, pendientes y referencias
```

Un proyecto puede tener muchos workspaces activos. El workspace identifica un objetivo o contexto de trabajo, no una sesión del proveedor ni una ruta mutable. Cada workspace tiene un host de ejecución autoritativo; las vistas locales y remotas se refieren a esa identidad (RM-01). No cambiar de host al cambiar de cliente. Mantener el chat libre y el PM del proyecto; para una consulta pequeña no obligar a crear una tarea, worktree o plan. Se puede iniciar un objetivo desde el selector, una idea, una tarea o el PM. Varios agentes pueden pertenecer a un mismo objetivo, cada uno con su historial; crear otro chat no crea otro worktree por defecto.

### WS-02 · Git y alcance · P0

Un workspace de escritura independiente usa un checkout explícito, normalmente su worktree o una revisión/checkout privado en Docker Sandboxes (SB-02). Si el runtime ejecuta en una VM, resolver la ubicación efectiva; el worktree de host puede ser una fuente de importación/revisión, no otra copia mutable autoritativa. El checkout principal sigue disponible. El backend resuelve el checkout desde los identificadores autorizados y verifica proyecto, workspace, sesión, tarea, rama y revisión. Un agente revisor de solo lectura puede compartir una revisión inmutable o checkout bajo una política de lectura realmente aplicada. Si se permite concurrencia de escritores, exigir aislamiento de recursos o reservas compatibles verificadas; por defecto un escritor incompatible por checkout, y no confiar en instrucciones de texto como barrera.

Crear un workspace implica preparación de recursos, validación de rama/base, estado visible, posibilidad de cancelar y recuperación si Git o disco fallan. Nunca cambiar de rama del checkout principal silenciosamente para abrir otro objetivo. No copiar secretos ni dependencias sin política explícita. Archivar un objetivo conserva datos e historial; eliminar ramas/worktrees es una operación separada, con protecciones Git. No borrar worktrees históricos al migrar.

### WS-03 · Navegación y layout · P0

La selección de proyecto y workspace es única en todo el producto. Restaurar última vista válida por workspace, no únicamente `lastByProject`: agente activo, borradores de cada hilo, posición de lectura, pestañas de archivos, paneles, divisiones, tamaño, terminales y vista de cambios/Studio/Browser. Las herramientas de Workbench, el PM, Hilos, Entrega y Actividad observan la misma identidad. Una búsqueda de otro proyecto cambia contexto explícitamente; ninguna operación usa el objetivo anterior por una respuesta tardía.

Navegar durante streaming, permisos pendientes o actividad Git no interrumpe agentes. Si se requiere confirmar un cambio de contexto por un buffer sucio o acción peligrosa, preservar el borrador y explicar la decisión. Un error parcial del catálogo no equivale a desaparición de sesiones. Mostrar carga parcial/reintento; mantener la última selección válida. La actividad no leída y solicitudes de atención deben ser visibles aunque el usuario esté en otro objetivo. Conservar diseño de herramientas contextuales de Contraluz, panel de Hilos plegable, concentración y tema claro/oscuro.

### WS-04 · Runtime independiente y rehidratación · P0

Desacoplar ejecución, recepción de eventos, diario de permisos, cola y proyección de conversación de los componentes React. Asegurar snapshot coherente más deltas desde un cursor/versionado, deduplicación y orden causal; reconciliar con la fuente real del backend cuando haya un hueco. Mantener el stream y buffers de texto confirmados al desmontar una vista. Recuperar permisos vivos con su ámbito y turno, no solo el último diálogo visible. Los estados de UI (selección, no leído, plegado) no son estados de ejecución.

Acotar las vistas montadas, virtualizar/paginar historiales cuando corresponda y liberar listeners, observers y renderizadores inactivos. Conservar recursos que están ejecutándose sin mantener cada chat histórico montado. No acumular terminales fantasma. Los procesos de terminal siguen vivos durante navegación si el runtime original sigue activo; el layout y scrollback se restauran según lo que realmente se haya persistido.

### WS-05 · Cierre y reinicio · P1

P1: conservar historial, borradores, cola, artefactos, permisos auditados y checkpoints en reinicio del IDE. Un turno sin confirmación final queda interrumpido, pendiente de reconciliación o recuperable; jamás pasa automáticamente a exitoso. Mostrar estado real de terminales, agentes y servicios. Si el proceso terminó, ofrecer reconexión nativa o nueva ejecución explícita, no simular un PTY vivo.

Para el modo remoto aprobado en v1.1, la independencia del runtime respecto al cliente pasa a P1 obligatorio (RM-04). Reutilizar el runtime existente si puede mantener trabajo y recibir conexiones con la ventana cerrada; en caso contrario, extraer un supervisor local autenticado y ligero, con aislamiento por perfil, reattach por identidad, heartbeat, límites, actualización, cleanup y acción de detener. No introducir otro supervisor solo para resolver problemas de proyección React. Reboot del host, suspensión y cierre total del supervisor tienen límites distintos. No prometer ejecutar con el equipo apagado ni recuperar un proceso que ya murió. La operación local sin servicio remoto sigue siendo válida.

## 4. Ideas, pendientes y tareas

### IN-01 · Bandeja de captura rápida · P1

El usuario quiere anotar una idea o tarea personal sin iniciar un agente, generar un plan ni abrir Jira. Añadir una entrada ligera desde Inicio, paleta y Workbench. Mínimo: título/texto y proyecto preseleccionado editable; opción sin proyecto para capturar ideas transversales. Cuerpo Markdown opcional, tipo (idea/pendiente/nota), prioridad opcional, fecha, referencia de origen y vínculo opcional al workspace. No exigir campos de planificación al capturar. Soportar edición, búsqueda, filtrado por proyecto, pendientes/hechas/archivadas y asignación posterior. Persistir localmente y poder recuperar después de cerrar.

### IN-02 · De idea a tarea o trabajo · P1

Reutilizar tareas, planes, dependencias y runs. Si el esquema actual permite borradores, aprovecharlo; si no, un registro mínimo de bandeja con referencia a tarea es suficiente. Convertir en tarea técnica es transaccional e idempotente: conservar la idea, asociar el objetivo y solicitar/completar los criterios de aceptación; mostrar el estado de ejecución derivado del motor existente. Enviar al PM o lanzar workspace de objetivo con acción explícita. Marcar una nota personal como hecha no certifica que un agente haya implementado una tarea. No duplicar estados entre bandeja y Flow. Brain contiene conocimiento duradero aceptado; Inbox contiene ideas y acciones pendientes. No añadir calendario, planificación compleja, integraciones obligatorias ni otro motor de proyectos.

## 5. Sesiones y compositor multimodal ordenado

### CH-01 · Texto, imagen y texto en la misma instrucción · P0

Es un requisito de uso directo: el usuario debe poder escribir, pegar una foto en el cursor, añadir una instrucción debajo, pulsar Enter varias veces, pegar otra foto y escribir su instrucción. No convertir las fotos en una galería separada al final ni todas las instrucciones en un párrafo genérico. El orden visible debe ser el orden semántico que recibe el agente, también después de editar, enviar, encolar, cambiar de modelo o restaurar.

Diseñar el compositor como documento de bloques ordenados (texto, imagen, archivo, referencia de archivo/chat/artefacto y enlace, según soporte real), no `text: string` más lista de adjuntos sin anclaje. Soportar pegar, arrastrar, insertar en el cursor, seleccionar, cortar/copiar, eliminar, mover, saltos de línea, undo/redo y teclado/IME. Miniaturas inline a tamaño razonable, ampliar, nombre y estado de carga; el caret debe quedar después del bloque insertado. Preservar el resto del borrador si falla una carga. No perder saltos de línea ni alterar el contenido al recuperar un borrador. Enviar imágenes sin texto debe tener comportamiento explícito, no una pregunta oculta que altere la intención.

### CH-02 · Adaptadores multimodales sin pérdida · P0

Cada adaptador (Claude, Codex y demás configurados) debe declarar capacidades comprobadas por modelo/versión: texto, visión, archivos, input ordenado, steer y reanudación. Si admite bloques intercalados, serializarlos en orden exacto. Si solo admite una lista de imágenes separada, usar un mapeo determinista con referencias inequívocas `Imagen A`, `Imagen B`, IDs y las instrucciones asociadas en el texto; conservar el orden de las imágenes y validar la correspondencia real en el payload. Si el proveedor no puede recibir la información de forma semánticamente fiel o no admite visión, no enviarla como si la hubiera visto: conservar el borrador, mostrar el motivo y ofrecer un modelo compatible, envío alternativo explícito o esperar. No hacer OCR silencioso, omitir imágenes ni sustituirlas por una descripción inventada.

### CH-03 · Adjuntos durables y privados · P0

Separar metadatos de blobs locales autorizados, con IDs, huellas, MIME validado por contenido, dimensiones/tamaño, nombre seguro y relación con mensaje/revisión. No confiar en extensión, ruta arbitraria ni HTML incrustado. Guardar borrador y adjuntos antes de confirmar envío/cola, con atomicidad lógica (staging y commit de referencias, reconciliación de huérfanos). Un adjunto en cola, historial, referencia o handoff no se elimina al desmontar el compositor. Gestionar referencias, retención y limpieza segura; permitir borrar con semántica definida. Respetar límites de tamaño y cantidad vigentes y los del proveedor; error explícito y recuperable. Miniatura, compresión o caché de imagen no reemplazan silenciosamente el original. No registrar base64 ni secretos en logs; no enviar imágenes a otro proveedor sin política de transferencia aplicable.

## 6. Cola de mensajes y steering

### Q-01 · Enviar ahora, encolar o dirigir · P0

Mientras un agente trabaja, el usuario puede seguir escribiendo y adjuntando contenido. Ofrecer tres comportamientos claros y contextuales: Enviar, Encolar (acción por defecto cuando el hilo está ocupado) y Steer / dirigir (solo si el adaptador y el estado admiten hacerlo de manera segura). El control de parada/interrupción sigue disponible y es distinto del steer. Nunca transformar steer en cancelación/reenvío silencioso ni afirmar que una orden se aplicó si el proveedor solo la recibió.

### Q-02 · Cola persistente, edición y despacho · P0

Mostrar mensajes pendientes en una lista compacta junto al compositor con destino, contenido/miniaturas, modelo/política, estado, y controles de editar, reordenar antes de despacho, cancelar o pausar. FIFO por hilo como regla general. Un envío aceptado se guarda con ID de idempotencia, revisión inmutable, bloques y adjuntos, hilo lógico y workspace. Estados conceptuales: `draft → queued → claimed → dispatching → accepted/running → finished | failed | cancelled`, con `waiting_quota`, `waiting_permission`, `uncertain` y `paused` donde correspondan.

## 7. Cambio de modelo y continuidad entre proveedores

### MD-01 · Selector real y cambio dentro del proveedor · P0

El usuario puede elegir modelo y esfuerzo en cada hilo, sin crear un chat nuevo por cambiar una opción. Catálogo dinámico desde proveedor/adaptador, autenticación, modelos disponibles, capacidades y razones de no disponibilidad. Mostrar modelo efectivo de cada turno, no solo preferencia UI. En reposo, aplicar cambio mediante protocolo nativo si lo admite; durante turno, mostrar modelo actual y cambio pendiente para el próximo límite seguro.

### MD-02 · Cambio entre motores/proveedores · P1

Identidad del hilo lógico estable, identidad de conversación nativa específica de cada proveedor. Conservar segmentos anteriores accesibles en el mismo hilo lógico. Transferir el contexto necesario, objetivo, referencias, pruebas, permisos efectivos, checkout y estado real del trabajo. Heredar el techo más restrictivo del hilo, tarea, PM y proyecto; no elevar por cambiar de motor.

## 8. Ahorro de tokens y política de contexto

### TK-01 · Economía automática, calidad intacta · P1

Evitar gasto y consumo de cuota innecesarios de forma automática sin mutilar instrucciones ni saltarse pruebas: desduplicar llamadas, usar código determinista, reutilizar sesión nativa y caché de prompt, recuperar contexto relevante, compactar historial largo preservando original y criterios, usar Jev y routing existente escalando por riesgo, y devolver artefactos/logs largos como referencias.

### TK-02 · Métricas y límites reales · P1

Registrar por intento, modelo y proveedor: tokens de entrada/salida observados, caché de lectura/escritura, ocupación de contexto (distinta del consumo), coste real o estimado etiquetado, cuota reportada, timestamp y origen. Diferenciar 0 de desconocido. Objetivo de mejora propuesto: al menos 20 % menos entrada redundante en fixture repetitivo manteniendo aceptación.

## 9. Cuotas, relevo y reanudación automática

### AU-01 · Detección precisa de motivo y política · P1

Distinguir límite de velocidad temporal, cuota de uso agotada, límite de contexto, presupuesto local, credencial revocada, proveedor caído, error de red o protocolo. Políticas por proyecto/hilo: Manual (valor seguro inicial), Esperar y continuar, Relevo automático, Relevo o espera.

### AU-02 · Handoff transaccional y verificable · P1

Extender/reutilizar `session_pause`, `session_resume`, `session_handoff`, `runs` y registro de permisos. Antes del relevo, congelar nuevos despachos al origen y confirmar que dejó de escribir. Crear checkpoint durable generado por el IDE. Estados: `requested → stopping_origin → checkpoint_ready → target_ready → transferring → resumed`.

### AU-03 · Reanudación al recuperar cuota · P1

La espera es estado durable, no temporizador de un componente. Reanudar en la misma sesión nativa cuando sea posible; si no, mediante checkpoint. Respetar backoff con jitter, límite de intentos y pausa manual.

### AU-04 · Presupuesto y coordinación global de automatizaciones · P0

Cada acción automática hereda un `automationRootId` estable, proyecto/workspace, objetivo, incidente, política y revisión de autorización. El host mantiene límites globales, de proveedor/cuenta y por proyecto/objetivo, con reservas atómicas antes del claim. Máximo 3 reparaciones técnicas por incidente entre QA, CI y deploy (nuevo SHA no rearma contador); máximo 2 deploys automáticos en staging por incidente; un escritor incompatible por checkout; un actor QA por página; una mutación por target externo.

### AU-05 · Pausa y parada transversal, autorización y reconciliación · P0

En Ajustes y Atención, controles para pausar nuevas automatizaciones, cancelar un incidente, revocar destino/proveedor/dispositivo y detener automatizaciones del perfil. Toda pausa/revocación/cancelación se persiste en el host antes de acusar recibo. En cada efecto externo persistir intención revisada, reserva, identidad y estado observado antes de invocar; conciliar estados inciertos sin reintentar mutaciones ambiguas a ciegas.

## 10. Studio: artefactos, mockups y resultados

- **ST-01 · Resultados visibles en Studio · P1**: Contrato explícito de publicación local de artefactos vinculado a workspace, hilo, mensaje e intento; tarjeta discreta en chat con «Abrir en Studio» y versionado.
- **ST-02 · Render y preview seguro · P1**: Preview HTML/SVG/imágenes/Markdown/PDF aislado sin puente Tauri, tokens, filesystem ni red externa por defecto. Servicios locales vía Docker Sandboxes (SB-03–04).
- **ST-03 · Ciclo de revisión · P1**: Seleccionar versión/región, comentar o capturar y enviar como bloque inline al compositor (CH-01).

## 11. GitHub, Browser, editor y terminal

- **GH-01 · GitHub como continuidad del trabajo · P1**: Rama/base, diff, commits, PR, checks y logs correlacionados por repo remoto + PR + HEAD; invalidar aprobaciones al cambiar SHA.
- **BR-01 · Browser contextual y referencias · P1**: Navegación, pestañas y preview local por workspace, sin IPC privilegiado; captura para adjuntar al mensaje; base para QA-01–06.
- **ED-01 · Editor, Observar y terminal · P0**: Monaco, diffs, watchers y PTY siguen el checkout del workspace; PTY con identidad y ámbito propio (host o sandbox); guardado concurrente versionado.

## 12. Orquestación, revisión cruzada y reparación de CI

- **OR-01 · Agentes visibles y directos · P1**: PM coordina, Jev enruta, agentes como hilos de primer nivel con contrato de delegación y retorno.
- **OR-02 · Revisión cruzada y entrega · P1**: Revisión a otro modelo sobre SHA/diff/artefacto concreto en lectura; comentarios ligados a archivo/línea/revisión.
- **CI-01 · Detección y diagnóstico automático · P1**: Observar checks de GitHub correlacionados por `headSha`; logs como datos no confiables.
- **CI-02 · Reparación automática acotada · P1**: Reutilizar `delivery_auto`; máx. 3 intentos por episodio de PR sin rearmar por nuevo SHA; merge siempre separado.
- **CI-03 · Integración con scheduler y verificación · P1**: Auto-fix como trabajo rastreable del scheduler de `runs`.

## 13. Chat limpio, breve y verificable

- **UI-01 · Presentación ordenada · P0**: Agrupar por turnos y agente; herramientas/logs extensos en tarjetas plegables; errores/permisos siempre visibles; scroll inteligente.
- **UI-02 · Concisión por defecto, no censura · P1**: Regla de salida común concisa sin truncar documentos/código solicitados; preservar raw output.
- **UI-03 · Cohesión, densidad y aceptación de la experiencia · P1**: Workspace como pantalla principal; conservar identidad Contraluz IV.2; probar 1440×900, 1280×800, 1100×720 y escalas 100/150/200 %.

## 14. Filigranas Remote: trabajo desde otros ordenadores

- **RM-01 · Identidad del host y arquitectura preparada · P0**: `hostId` persistente; servicios de dominio comunes; un único runtime dueño de SQLite por perfil.
- **RM-02 · Emparejamiento, transporte y autorización · P0**: Invitación de un solo uso (5 min), verificación criptográfica del host, credencial revocable por dispositivo, red privada cifrada (LAN/VPN), denegación por defecto, sin exportar tokens de proveedores al cliente.
- **RM-03 · Misma sesión, eventos y control desde dos equipos · P1**: Negociación de protocolo, snapshot + deltas con cursor, idempotencia, control de escritor/lease por recurso.
- **RM-04 · Runtime persistente, desconexiones y recuperación · P1**: El host sigue operando con clientes cerrados; diferenciar Desconectar / Cerrar ventana / Detener runtime.
- **RM-05 · Herramientas remotas completas · P1**: Editor, Git, PTY, Studio, Browser (forwarding loopback autenticado), GitHub/Dokploy/Cloudflare y Sandboxes/QA ejecutados en el host.
- **RM-06 · Experiencia local/remota y recorrido nativo · P1**: Host visible en selector; recorrido nativo Mac host + ThinkPad Windows cliente.

## 15. Dokploy: despliegue integrado

- **DP-01 · Conexión y vinculación de proyectos/entornos · P1**: Proveedor `Dokploy` en Ajustes → Integraciones con credencial segura en host; vinculación por IDs estables.
- **DP-02 · Entrega verificada, despliegue y política · P1**: Sección Despliegue en Entrega; manual por defecto; producción con gate propio; detección de auto-deploy nativo; serialización y reconciliación.
- **DP-03 · Visibilidad, logs, salud y Browser · P1**: Estado real de servicio y despliegue por separado; logs sanitizados; enlace autorizado a Browser.
- **DP-04 · Rollback y recuperación de despliegue · P1**: Solo cuando el proveedor/servicio lo soporte; autorización separada; nunca restaurar DB/volúmenes automáticamente.
- **DP-05 · Diagnóstico y reparación por agentes · P1**: Reutilizar scheduler y límite global (máx. 2 intentos por incidente en staging); nunca modificar producción directamente.

## 16. Docker Sandboxes: ejecución aislada como requisito de producto

- **SB-01 · Runtime integrado y detección de capacidades · P0**: Adaptador `DockerSandboxes` (`sbx` standalone preferido); sin fallback a Docker Engine ordinario; bloquear creación local de contenedores nuevos si no hay backend válido.
- **SB-02 · Identidad del entorno, checkout y aislamiento real · P0**: Identidad `host/workspace/runtimeId`; origen saneado sin `.env`/secretos; sin SSH agent ni MCP genérico del host.
- **SB-03 · Creación de servicios y contenedores exclusivamente dentro de Sandboxes · P0**: `docker build/run/compose` de desarrollo/QA dentro de la microVM; nunca montar socket Docker del host.
- **SB-04 · Integración de agentes, PTY, Browser y permisos · P0**: Verificar transporte nativo de Claude/Codex en microVM; preview loopback privado; sin fallback silencioso al host.
- **SB-05 · Ciclo de vida, recursos, recuperación y cambios · P1**: Estados propios, límites de CPU/RAM/disco, conservación vs eliminación explícita.
- **SB-06 · Experiencia, Git y verificación de la frontera · P1**: Exportación/importación acotada por Git con revisión; auditoría de aislamiento real.

## 17. QA visual y funcional con el Browser interno

- **QA-01 · Sesión de QA contextual y navegador real · P1**: Navegador automatizable aislado (Chromium/Playwright o equivalente) con perfil separado y frames/eventos autenticados; sin bridge privilegiado.
- **QA-02 · Control de agente y cesión al usuario · P0**: Contrato explícito de acciones, lease por página, «Tomar control / Pausar / Continuar / Detener».
- **QA-03 · Cursor propio de Filigranas: mano animada · P1**: Vectorial propio (guante blanco de dibujo animado con contorno grafito), hotspot preciso a 24–32 px, solo overlay dentro del Browser interno, respeta Calma y reducción de movimiento.
- **QA-04 · Planes, exploración autónoma y evidencia · P1**: Exploración acotada + tests deterministas con assertions, capturas reales, trazas y exportación revisable.
- **QA-05 · QA dentro del flujo CI, reparación y despliegue · P1**: Sandbox → servicios → QA → reparación → CI → staging → smoke QA → promoción.
- **QA-06 · Seguridad, privacidad, remoto y límites de exploración · P0**: Allowlist de orígenes, bloqueo SSRF/metadata, perfiles separados, sin evadir login/MFA/CAPTCHA, sin acciones mutantes no autorizadas.

## 18. Cloudflare: dominios, DNS y continuidad de despliegue

- **CF-01 · Conexión segura, zonas y vinculación · P1**: API tokens con mínimo privilegio por zona; un único escritor efectivo (Dokploy delegado o adaptador Cloudflare directo).
- **CF-02 · Plan, revisión y aplicación de DNS · P0**: Plan legible antes/después para A/AAAA/CNAME; autorización separada; lectura previa y reconciliación tras timeout; excluir MX/SPF/DKIM/DMARC/NS/DNSSEC/wildcard de automatización.
- **CF-03 · Orquestación Dokploy ↔ DNS ↔ TLS ↔ Browser · P1**: Panel Dominios en Entrega; Full (strict) donde aplique; estados diferenciados desde planificado hasta verificado.
- **CF-04 · Diagnóstico, automatización acotada y recuperación · P1**: Clasificación DNS/TLS/origen/WAF; sin bajar TLS ni purgar zona completa automáticamente.
- **CF-05 · Alcance ampliable: Tunnel y Access · P2**: Evaluación futura condicionada a autorización.

## 19. Contrato técnico, seguridad y migraciones

- **AR-01 · Núcleo compartido y fuente de verdad · P0**
- **AR-02 · Eventos, IPC, concurrencia y persistencia · P0**
- **AR-03 · Migración sin pérdida · P0**
- **SEC-01 · Límites de autonomía y amenazas · P0**
- **AR-04 · Frontera del runtime, propiedad y contratos comprobables · P0**
- **AR-05 · Activación gradual, regresión y entregas recuperables · P0**
- **NF-01 · Presupuestos medibles y calidad no negociable · P0**

## 20. Plan de implementación por fases (E1–E5)

- **Fase 0**: VT-01, AR-04, NF-01, AR-03, SEC-01 (`G0 + GF núcleo`)
- **E1.1 · Núcleo**: WS-01–04, ED-01, AR-01–05, RM-01, SEC-01, NF-01 (`G1`)
- **E1.2 · Sesiones**: CH-01–03, Q-01–02, MD-01, UI-01, UI-03, WS-05 local (`G2 + G4 local T41 + GE1`)
- **E2.1 · Trabajo organizado**: IN-01–02, ST-01–03, GH-01, BR-01, OR-01–02, UI-02–03 (`G3`)
- **E2.2 · Economía y continuidad**: TK-01–02, MD-02, AU-01–05, WS-05 (`G4 + GA núcleo + GE2`)
- **E3.1 · Runtime aislado**: SB-01–06, VT-01, AR-04, SEC-01 (`GF Sandboxes + G9`)
- **E3.2 · Remote**: RM-01–06, WS-05, AR-04–05, SEC-01 (`GF Remote + G6`)
- **E3.3 · QA**: QA-01–06, UI-03, SB-04, AU-04–05 (`GF QA + G10 + GA QA + GE3`)
- **E4.1 · GitHub y CI automático**: CI-01–03, GH-01, QA-05, AU-04–05, SEC-01 (`G5 + GA CI`)
- **E4.2 · Entrega y dominios**: DP-01–05, CF-01–04, QA-05, AU-04–05 (`GF APIs + G7 + G11 + GA cadena + GE4`)
- **E5 · Consolidación final**: Todos los P0/P1 aplicables (`G8 + GE5`)

## 21. Pruebas y puertas de aceptación

71 requisitos (`VT-01`, `WS-01..05`, `IN-01..02`, `CH-01..03`, `Q-01..02`, `MD-01..02`, `TK-01..02`, `AU-01..05`, `ST-01..03`, `GH-01`, `BR-01`, `ED-01`, `OR-01..02`, `CI-01..03`, `UI-01..03`, `RM-01..06`, `DP-01..05`, `SB-01..06`, `QA-01..06`, `CF-01..05`, `AR-01..05`, `SEC-01`, `NF-01`) y 124 pruebas (`T00..T123`) organizadas en gates `G0`, `GF`, `G1..G11`, `GA` y `GE1..GE5`.
