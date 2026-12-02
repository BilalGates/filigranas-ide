# Icono de Filigranas

Diseño claro y oscuro aprobado por el usuario el 30 de noviembre de 2026: marco redondeado, tres líneas verticales y una onda central, con relieve y sombras suaves. Las imágenes originales aprobadas se conservan en `docs/referencias/icono-2026-11-30/`.

## Fuentes y formatos

- `app-icon.svg`: imagen clara aprobada, incrustada con una máscara vectorial para retirar el fondo de presentación y limpiar el contorno. Fuente por defecto del empaquetado.
- `app-icon-dark.svg`: la misma preparación para la variante oscura.
- `src-tauri/icons/`: tamaños de escritorio, ICNS de macOS e ICO de Windows. `icon.png` e `icon-dark.png` se incluyen en el ejecutable para el Dock.
- `icon-dark.icns`: variante oscura preparada; el bundle usa `icon.icns`, claro, conforme a la configuración existente.

El diseño conserva los materiales aprobados. La máscara aplica un contorno uniforme y transparente sin regenerar el símbolo. Las propuestas se generaron con la herramienta integrada de imágenes: base clara de porcelana con grafito y base oscura de obsidiana con marfil; luz superior izquierda, biseles, tres líneas detrás de una única onda elevada.

## Comportamiento

Finder y la app cerrada utilizan el ICNS claro. En macOS, el Dock de la app abierta sigue el tema efectivo de Filigranas: Claro, Oscuro o Sistema. Funciona en el puente de Contraluz, incluido el arranque y los cambios del sistema. El cambio pasa por el hilo principal de AppKit, utiliza solo imágenes incluidas en el ejecutable y no modifica la instalación ni archivos del usuario. En otras plataformas se conserva el icono fijo del paquete.

Referencias: [iconos de Tauri](https://v2.tauri.app/develop/icons/) y [applicationIconImage de AppKit](https://developer.apple.com/documentation/appkit/nsapplication/applicationiconimage).

## Regenerar los archivos de escritorio

Desde la raíz, después de `pnpm install --frozen-lockfile`:

```sh
pnpm tauri icon app-icon.svg --output /tmp/filigranas-icons-light
pnpm tauri icon app-icon-dark.svg --output /tmp/filigranas-icons-dark
cp /tmp/filigranas-icons-light/*.png src-tauri/icons/
cp /tmp/filigranas-icons-light/icon.icns /tmp/filigranas-icons-light/icon.ico src-tauri/icons/
cp /tmp/filigranas-icons-dark/icon.png src-tauri/icons/icon-dark.png
cp /tmp/filigranas-icons-dark/icon.icns src-tauri/icons/icon-dark.icns
```

No se necesitan los subdirectorios móviles generados por Tauri para esta app.

## Validación antes de instalar

Revisar ambos PNG con fondo claro y oscuro y a tamaños de 32, 128 y 512 píxeles. Ejecutar `pnpm build`, `pnpm test` y la comprobación Rust del proyecto. Probar desde desarrollo el arranque y los cambios Claro → Oscuro → Sistema,. Finder mantendrá la versión clara por diseño.

La preparación del cambio no autoriza crear otro bundle `.app`, sustituir `/Applications/Filigranas.app`, publicar ni integrar los cambios. La comprobación del Dock en ejecución sigue pendiente hasta probar el modo de desarrollo o una instalación autorizada.

### Resultado de esta preparación · 2026-11-30

- `pnpm install --frozen-lockfile`: correcto.
- `pnpm build`: correcto (aviso previo de Vite sobre importación dinámica/estática de eventos).
- `pnpm test`: 149 pruebas correctas.
- `git diff --check`: correcto.
- Revisión visual de ambos PNG de escritorio: contorno transparente limpio y símbolo conservado.
- `cargo check --locked` y Clippy: no completados por `No space left on device`, al compilar dependencias/enlazar el script de compilación, antes de verificar el módulo nuevo. El reintento sin información de depuración también se detuvo por espacio. Se retiró exclusivamente la caché de compilación generada en este worktree.
- No se ha creado una `.app`, instalado, hecho commit ni publicado. El recorrido del Dock en ejecución sigue pendiente.

Los cambios permanecen sin commit en `sesion/icono-app`, worktree `../filigranas-ide-worktrees/icono-app`, creado desde `origin/main` (`4a18087`). La antigua rama de integración `fix/lote-correcciones` ya no aparece en el remoto; la carpeta principal no se modificó.

### Verificación y paquete · 2026-12-01

El usuario autoriza completar la verificación, compilar e instalar la última versión con ambos iconos. La preparación se actualizó a `origin/main` `aecb063a71f0573b214b2f16c1def138fa1c500a` (PR #62), confirmada de nuevo en el remoto antes de generar el paquete. La interfaz actual ya no usa React/Trama: la sincronización del icono está en `src/puente/marco.ts`, dentro del flujo existente de `applyTheme`.

- Liberadas solo las tres cachés de compilación antiguas autorizadas por el usuario; código y datos conservados.
- `pnpm install --frozen-lockfile`, `pnpm build` y 40 pruebas frontend: correctos.
- Clippy macOS con `--all-targets -- -D warnings`: correcto.
- Pruebas Rust: 277 correctas, 20 externas ignoradas.
- `pnpm tauri build --bundles app --ci`: correcto.
- Firma local ad hoc aplicada al bundle completo; `codesign --verify --deep --strict` correcto.
- ICNS incluido idéntico al de la fuente aprobada (`d19bc62d1f46688a3b8fb0b98207411c2817dc5a992d81fc5464f2e871d50843`).
- Ejecutable firmado del paquete: SHA-256 `70614546f8b183266689c2097649fb3c1f44367f74c68e773b1aba8744f4e8b7`.
- Paquete preparado en `src-tauri/target/release/bundle/macos/Filigranas.app`; su recurso `filigranas-build.json` identifica la base y los cambios locales.
- App anterior respaldada en `/private/tmp/Filigranas-anterior-aecb063-iconos-20261201.zip` y base consistente en el perfil habitual, `backups/iconos-aecb063-20261201-antes/`. Integridad SQLite correcta: 13 proyectos, 56 sesiones, 21 tareas y 812 recuerdos.

La revisión automática rechazó el intento de cierre por teclado por el riesgo de perder trabajo sin guardar. Se solicitó al usuario confirmar que había guardado o cerrar la aplicación. La instalación y el recorrido visual permanecen pendientes de ese cierre seguro; no se ha forzado el proceso.

### Instalación completada · 2026-12-01

Tras confirmar el usuario que había guardado todo, se cerró Filigranas desde su menú y se sustituyó `/Applications/Filigranas.app` por el paquete verificado. La firma de la app instalada es válida y su ejecutable tiene el SHA-256 indicado arriba. El recurso `Contents/Resources/filigranas-build.json` identifica `aecb063` y el cambio local de iconos. Solo queda una instalación en `/Applications`; la copia temporal anterior se retiró después de verificar el ZIP de respaldo.

El primer arranque esperó la autorización del llavero; el usuario la resolvió manualmente. El árbol de accesibilidad mostró el Inicio actualizado con los proyectos y sesiones, y Ajustes → General y apariencia con las opciones Sistema, Claro y Oscuro. La herramienta de capturas/Dock agotó sus tiempos de espera: no se declara completada la verificación visual de la alternancia del icono del Dock.

La comparación de la base antes/después dio integridad correcta: 13 proyectos, 56 sesiones, 21 tareas, 812 recuerdos, 4.535 vínculos y 6 registros de historial. Sesiones, tareas, recuerdos, vínculos e historial conservan filas y contenido idénticos. En proyectos se conservan todas las claves y los demás campos; se actualizaron `coordinator_thread` y `coordinator_tools` de un proyecto durante el arranque, conforme al flujo de actualización de herramientas del coordinador en `codex.rs`. Los resultados completos están en `backups/iconos-aecb063-20261201-despues/verificacion.json` del perfil habitual.

Los cambios de código y las fuentes de iconos permanecen locales, sin commit ni publicación, en `sesion/icono-app`. La carpeta principal mantiene su estado previo.
