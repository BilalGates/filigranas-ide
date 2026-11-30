# Front Contraluz IV.2 · Resonancia

El front de Filigranas es el Artifact aprobado «Contraluz IV.2 — Resonancia»
(`reference/contraluz-iv2-resonancia.html`), llevado a la app sin reescribirlo.
Trama y la versión React de Contraluz se eliminaron el 30/11/2026.

## Reglas

- **El CSS no se toca.** `src/contraluz/contraluz.css` es copia byte a byte del
  Artifact. Si algo se ve distinto, se corrige el dato o el marcado, nunca el CSS.
  `src/contraluz/host.css` es el esqueleto que el visor de Artifacts añade a toda
  página (márgenes y tipografía base del `body`).
- **Sin React.** TypeScript y las mismas plantillas de texto del Artifact.
- **Fidelidad comprobada, no declarada.** Cada cambio de interfaz pasa
  `tests/fidelidad/comparar.mjs`, que pinta el Artifact y la app con los mismos
  datos, tamaño, tema y reloj y los compara píxel a píxel.

## Fases

0. **Base** (hecha): la app carga el guion del Artifact tal cual
   (`public/contraluz/especimen.js`) con sus datos de ejemplo. Idéntica al
   Artifact en los 5 destinos × 2 temas × 2 tamaños.
1. Marco, 2. Inicio, 3. Workbench, 4. Actividad, 5. Brain, 6. Ajustes: cada
   pantalla pasa del guion único a módulos TypeScript y sus datos de ejemplo se
   sustituyen por el núcleo (`src/ipc.ts`). Los datos de ejemplo siguen
   disponibles para la prueba de fidelidad.
7. Funciones de la app que el Artifact no dibuja (primer arranque, conflictos,
   salud del código, publicar PR, GitHub, instrucciones y capacidades, aviso de
   cierre, barra de título de Windows), diseñadas con las piezas del Artifact.
8. Adaptaciones del núcleo, pruebas y validación nativa en macOS y Windows.

## Prueba de fidelidad

```sh
pnpm build
pnpm exec vite preview --port 4173 &
NODE_PATH="$(npm root -g)" node tests/fidelidad/comparar.mjs
```

Necesita Playwright con Chromium instalado en el sistema. Si un estado difiere,
deja en `tests/fidelidad/salida/` la captura del Artifact, la de la app y un mapa
con los píxeles distintos en rojo.
