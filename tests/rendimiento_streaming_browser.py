"""Varios agentes emitiendo a la vez: la ventana debe seguir respondiendo.

Sobre `pnpm dev` (núcleo simulado). Crea varias sesiones, monta sus
conversaciones con historial largo y las hace emitir tokens en paralelo,
como Claude Code con `--include-partial-messages`. Mide el bloqueo del hilo
principal (tareas largas), los repintados completos de la ventana y si un clic
real llega a su destino mientras dura la ráfaga.

python tests/rendimiento_streaming_browser.py [--app URL] [--channel msedge]
    [--sesiones 6] [--segundos 6] [--json salida.json] [--max-bloqueo 0.35]
"""

import argparse
import json
import sys

from playwright.sync_api import sync_playwright

PREPARAR = """
async ({ n, mensajes }) => {
  const inv = window.__TAURI_INTERNALS__.invoke;
  const emitir = (event, payload) => inv('plugin:event|emit', { event, payload });
  const ruta = PROJECTS[0].ruta;
  const ids = [];
  for (let i = 0; i < n; i++) {
    const s = await inv('session_create', { project: ruta, engine: 'claude', task: null, skillRole: null });
    ids.push(s.session?.id ?? s.id);
  }
  await emitir('sessions-changed', { project: ruta });
  const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
  for (let t = 0; t < 100 && !ids.every((id) => S.sessions['c' + id]); t++) await esperar(50);
  // Monta cada conversación (como al visitarla) y le da historial.
  const parrafo = 'Revisé el **módulo** de colas y `runs.rs`: el despacho toma el lock, '
    + 'consulta la siguiente ejecución y la arranca. Detalle:\\n\\n- primer punto con `código`\\n- segundo punto\\n\\n';
  for (const id of ids) {
    window.selectSession('c' + id);
    await esperar(120);
    for (let m = 0; m < mensajes; m++) {
      await emitir('session', { id, msg: { type: 'assistant', message: { id: `h${id}-${m}`, content: [{ type: 'text', text: parrafo.repeat(4) }] } } });
    }
  }
  window.selectSession('c' + ids[0]);
  await esperar(400);
  return ids;
}
"""

RAFAGA = """
async ({ ids, segundos, cadencia }) => {
  const inv = window.__TAURI_INTERNALS__.invoke;
  const emitir = (event, payload) => inv('plugin:event|emit', { event, payload });
  let pintados = 0;
  const pintar = window.render;
  window.render = function (...a) { pintados++; return pintar.apply(this, a); };
  const largas = [];
  const obs = new PerformanceObserver((l) => { for (const e of l.getEntries()) largas.push(e.duration); });
  obs.observe({ type: 'longtask', buffered: false });
  // Sonda del bucle de eventos: retraso de un temporizador de 20 ms.
  const retrasos = [];
  let previo = performance.now();
  const sonda = setInterval(() => { const t = performance.now(); retrasos.push(Math.max(0, t - previo - 20)); previo = t; }, 20);
  const emisores = ids.map((id) => setInterval(() => {
    void emitir('session', { id, msg: { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'token ' } } } });
  }, cadencia));
  const t0 = performance.now();
  await new Promise((r) => setTimeout(r, segundos * 1000));
  emisores.forEach(clearInterval); clearInterval(sonda);
  const dur = performance.now() - t0;
  await new Promise((r) => setTimeout(r, 300));
  obs.disconnect(); window.render = pintar;
  retrasos.sort((a, b) => a - b);
  const bloqueo = largas.reduce((a, b) => a + Math.max(0, b - 50), 0);
  return {
    duracion_ms: Math.round(dur),
    eventos_por_segundo: Math.round(ids.length * 1000 / cadencia),
    repintados: pintados,
    repintados_por_segundo: +(pintados / (dur / 1000)).toFixed(1),
    tareas_largas: largas.length,
    tiempo_en_tareas_largas_ms: Math.round(largas.reduce((a, b) => a + b, 0)),
    bloqueo_total_ms: Math.round(bloqueo),
    fraccion_bloqueada: +(largas.reduce((a, b) => a + b, 0) / dur).toFixed(3),
    retraso_p95_ms: Math.round(retrasos[Math.floor(retrasos.length * 0.95)] ?? 0),
    retraso_max_ms: Math.round(retrasos[retrasos.length - 1] ?? 0),
  };
}
"""


def medir(page, ids, segundos, cadencia):
    return page.evaluate(RAFAGA, {"ids": ids, "segundos": segundos, "cadencia": cadencia})


def clic_durante_rafaga(page, ids, cadencia):
    """Un clic real en el raíl durante la ráfaga debe cambiar de destino."""
    page.evaluate(
        """({ ids, cadencia }) => {
          const inv = window.__TAURI_INTERNALS__.invoke;
          window.__emisores = ids.map((id) => setInterval(() => void inv('plugin:event|emit', { event: 'session',
            payload: { id, msg: { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'token ' } } } } }), cadencia));
        }""",
        {"ids": ids, "cadencia": cadencia},
    )
    page.wait_for_timeout(800)
    aciertos = 0
    for destino in ["actividad", "workbench", "brain", "workbench", "actividad", "workbench"]:
        boton = page.locator(f'[data-rail="{destino}"]').first
        try:
            boton.click(timeout=3000)
            page.wait_for_function(f"S.dest === '{destino}'", timeout=1500)
            aciertos += 1
        except Exception:  # noqa: BLE001 - un clic perdido es justo lo que se mide
            pass
        page.wait_for_timeout(150)
    page.evaluate("() => window.__emisores.forEach(clearInterval)")
    return aciertos


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--app", default="http://localhost:1420/?nucleo=simulado#workbench")
    ap.add_argument("--channel", default="msedge")
    ap.add_argument("--sesiones", type=int, default=6)
    ap.add_argument("--segundos", type=float, default=6)
    ap.add_argument("--cadencia", type=int, default=20, help="ms entre tokens de cada sesión")
    ap.add_argument("--mensajes", type=int, default=20, help="mensajes de historial por sesión")
    ap.add_argument("--json")
    ap.add_argument("--max-bloqueo", type=float, default=None, help="fracción máxima del tiempo en tareas largas")
    args = ap.parse_args()
    with sync_playwright() as p:
        browser = p.chromium.launch(channel=args.channel or None)
        page = browser.new_page(viewport={"width": 1440, "height": 900})
        errores = []
        page.on("pageerror", lambda e: errores.append(str(e)))
        page.goto(args.app)
        page.wait_for_function("typeof S !== 'undefined' && typeof PROJECTS !== 'undefined' && PROJECTS.length > 0 && !!PROJECTS[0].ruta", timeout=20000)
        page.wait_for_timeout(500)
        previos = list(errores)  # los del arranque no dependen de la ráfaga
        ids = page.evaluate(PREPARAR, {"n": args.sesiones, "mensajes": args.mensajes})
        resultado = medir(page, ids, args.segundos, args.cadencia)
        resultado["clics_atendidos"] = f"{clic_durante_rafaga(page, ids, args.cadencia)}/6"
        resultado["sesiones"] = len(ids)
        resultado["errores_arranque"] = previos
        resultado["errores"] = errores[len(previos):]
        browser.close()
    print(json.dumps(resultado, ensure_ascii=False, indent=2))
    if args.json:
        with open(args.json, "w", encoding="utf-8") as f:
            json.dump(resultado, f, ensure_ascii=False, indent=2)
    fallo = bool(resultado["errores"]) or resultado["clics_atendidos"] != "6/6"
    if args.max_bloqueo is not None and resultado["fraccion_bloqueada"] > args.max_bloqueo:
        fallo = True
    sys.exit(1 if fallo else 0)


if __name__ == "__main__":
    main()
