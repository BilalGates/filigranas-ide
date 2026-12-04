# Revisión Independiente S5 — Carbon Low

**Fuente auditada:** `docs/consolidacion/sesiones/revision-s5/S5_FUENTES.md` (solo lectura estática; suite 121 TS/build/browser provista por el coordinador).

## Veredicto sobre A y B
- **A (Aislamiento y reordenación):** `workspaceSelection.ts:14-47` aísla correctamente `(hostId, root, path)` y sesiones `'pm' | entero seguro > 0`. Sesiones nuevas (`n\d+`), cerradas, archivadas o ausentes caen a fallback visible (`'pm'` / `c.projects[0]`) sin mutar ni escribir `saved`. Reordenar `PROJECTS` no cruza selecciones entre rutas.
- **B (Recuperación en memoria y callbacks):** Se detectan **3 defectos reproducibles** en `src/puente/seleccion.ts`:

### 1. [ALTA] Recuperación tardía de `localStorage` roba la selección activa y drafts en sesiones válidas no-`n` dentro del mismo ámbito
- **Ubicación:** `src/puente/seleccion.ts:70-74` (`retry`) y `54-65` (`restore`).
- **Caso concreto:**
  1. `read()` inicial falla por error transitorio de storage (`readable = false`).
  2. Llega `filigranas:catalogo` del ámbito `(H1, R1)`: el usuario queda en `P1 / pm` y empieza a escribir un draft en memoria en `P1 / pm` sin cambiar de sesión (`pending` está vacío; `S.session` es `idPm(p1)`, por tanto `localDraft(...)` es `false`).
  3. Al recuperar foco (`window` `focus`, `L126`) o en `retryLater` (`L39`), `read()` tiene éxito y lee `{ active: P2, projects: [{P2, 9}] }`.
  4. En `L73`, `!wasReadable && !pending.length` es `true`, y `!localDraft(accepted, S.session, S.project)` es `true` (solo protege `^n\d+$`, no drafts ni trabajo activo en `pm` o sesiones numéricas). Se invoca `restore(true)` en caliente dentro del mismo ámbito, cambiando abruptamente al usuario a `P2 / s9` y robándole el foco/draft en memoria.
  - Además, si había `pending` y `flush()` (`L44`) tuvo éxito vaciando `pending = []`, en `L73` `pending.length` ya vale `0`, disparando también `restore(...)` innecesariamente tras persistir.

### 2. [MEDIA] `ACT.restablecerSeleccionLocal` borra cambios explícitos pendientes en memoria e impide re-guardarlos al re-seleccionar
- **Ubicación:** `src/puente/seleccion.ts:80-88` (`observe`) y `107-113` (`ACT.restablecerSeleccionLocal`).
- **Caso concreto:**
  1. Con `localStorage` corrupto (`corrupt = true`), el usuario elige explícitamente `P2 / s4` válida: `observe()` fija `baseline = key()`, guarda `{P2, 4}` en `pending` (`L87`) y `flush()` falla al releer el documento corrupto (`L42`).
  2. El usuario pulsa `Restablecer selección local` (`L107`): `L111` limpia `localStorage`, pero ejecuta `pending = []`, descartando el cambio explícito pendiente en memoria en vez de volcarlo (o al menos conservar la selección explícita actual).
  3. Como `baseline` ya quedó igual a `key()` en el paso 1, volver a clicar `P2 / s4` da `changed === false` (`L79-81`) y tampoco guarda nada hasta cambiar a otra sesión distinta.

### 3. [BAJA] Ventana de `explicit = true` hasta microtask en captura de eventos de chat y falta de `try/finally`
- **Ubicación:** `src/puente/seleccion.ts:102-106`.
- **Caso concreto:** Cualquier `keydown`/`pointerdown`/`focusin` confiable dentro de `[data-chat-panel]` (p. ej. teclear un mensaje) activa `explicit = true` en captura y pospone `explicit = false` a `queueMicrotask`. Si en el mismo tick síncrono otro handler muta `S.project`/`S.session` por fallback programático y dispara `observe()` (p. ej. vía `trasPintar`), `observe()` lo tratará como selección explícita y lo persistirá. Además, `queueMicrotask(() => { observe(); explicit = false; })` carece de `try/finally` (`L105`), a diferencia de `selecting` (`L94`).

---

## Límites deliberados respetados (fuera de defecto)
- `localStorage` no es runtime autoritativo; sin durabilidad de drafts, PTY ni identidad de paneles divididos (corte S6).
- Corrupción exige acción explícita de Reset sin borrado automático (`L34`, `L94`, `L116-125`), y `error` deduplica toasts evitando spam (`L26`).


## Reconciliación del coordinador

P1 yP2 fueron devueltos al autor, reproducidos con Browser antes del arreglo y corregidos en patchS5 SHA43531892d5c9d7cdbca8df178fa4307608bfe577e06d250aebd8a6e01e77ae82. Recuperación preserva selección válida en mismo ámbito y reset conserva la intención pendiente. Microtask usa finally. El casoP3 de mutación arbitraria durante evento no tenía productor real concreto; no se certifica una vulnerabilidad por ese supuesto. También se probó aviso obsoleto/reset tardío inocuo y reparación externa. Suite integrada121TS,build y Browser de recarga/casos de recuperación correctos.
