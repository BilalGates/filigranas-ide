# Contraluz IV.2 · Resonancia en la aplicación

Rama `feat/contraluz-resonancia`, creada desde `main` (`b46155a`, con las correcciones de la auditoría #50–#53).

## Arquitectura

- **Dos capas de presentación, un núcleo.** `src/Root.tsx` monta una sola interfaz: `App` (Trama, sin cambios de diseño) o `ContraluzApp` (`src/contraluz/`, carga diferida). Ambas usan el mismo `ipc.ts`, los mismos almacenes (`drafts`, `composerStore`, `usageStore`, `motion`) y los mismos componentes funcionales (terminal, editor, diff, formulario de aprobación). El backend, la base de datos, el motor de agentes y los procesos de terminal no se duplican: viven en Rust y no dependen de qué interfaz esté montada.
- **Preferencia de apariencia** (`src/appearance.ts`): `trama` | `contraluz`, `trama` por defecto, persistida en `localStorage` (`filigranas.apariencia`) e independiente del tema.
- **Continuidad** (`src/continuity.ts`): almacén de módulo que sobrevive al desmontaje. Guarda pestañas de terminal (con su PTY vivo), archivos abiertos y selección de proyecto y sesión. Durante el cambio, el terminal se desacopla en vez de cerrarse y la interfaz nueva lo vuelve a acoplar con su historial.
- **CSS aislado.** Contraluz se escribe bajo `.cl-root` y se carga solo cuando se activa; Trama no se toca.

## Bloques

1. Infraestructura: apariencia, `Root`, selector con miniaturas en Ajustes de ambas interfaces, continuidad y terminal persistente. Pruebas unitarias.
2. Marco de Contraluz: ventana, barra de título, barra lateral (corrección de `.rail-plate` y su `::after`, vidrio, orillo), barra de estado, lienzo ambiental, temas, ventana inactiva.
3. Inicio y Workbench: hilos de trabajo reales (sesiones y PM), compositor, permisos.
4. Herramientas contextuales: terminales múltiples, archivos, cambios, navegador, Studio, entorno.
5. Actividad: Trabajo (plan y tareas reales) y Cambios (Git, PR, checks).
6. Atlas de Brain sobre `brain.*`.
7. Ajustes, movimiento, sonido (opcional, solo hitos reales y sin duplicados), Calma, Concentración, Corredera y Easter eggs.
8. Validación nativa: alternancia repetida, memoria, rendimiento, capturas y candidata instalable.

Cada bloque termina con `pnpm build`, `pnpm test` y un commit.
