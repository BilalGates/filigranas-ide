"""Respuestas tardías y fallos de catálogo sobre el puente real con núcleo simulado.

FILIGRANAS_BROWSER_CHANNEL=chrome python tests/workspace_catalog_browser.py [URL]
"""
import json
import os
import sys
from playwright.sync_api import sync_playwright

URL = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:1473/?nucleo=simulado&escenario=sesiones'
SCENARIO = r"""
async () => {
  const moduleURL = (path) => performance.getEntriesByType('resource').find(e => new URL(e.name).pathname === path)?.name ?? path;
  const { M, recargarCatalogo, recargarEspacio } = await import(moduleURL('/src/puente/modelo.ts'));
  const { api, sessions } = await import(moduleURL('/src/ipc.ts'));
  const catalog = sessions.catalog, workspace = api.workspace;
  const good = await catalog(PROJECTS.map(p => p.ruta));
  const check = (v, text) => { if (!v) throw new Error(text); };
  const results = {};
  let notices = 0;
  const onCatalog = () => notices++;
  window.addEventListener('filigranas:catalogo', onCatalog);
  try {
    // La última respuesta válida debe ganar aun llegando primero.
    const pending = [];
    sessions.catalog = () => new Promise(resolve => pending.push(resolve));
    const old = recargarCatalogo(), current = recargarCatalogo();
    pending[1](good); await current;
    const ids = Object.keys(S.sessions).sort().join(',');
    check(ids.includes('c901'), 'fixture sin sesiones');
    pending[0]({ sessions: [], pmClaude: {}, pmCodexProjects: [], chatKinds: {} }); await old;
    check(Object.keys(S.sessions).sort().join(',') === ids, 'respuesta antigua borró sesiones');
    check(notices === 1, 'se notificó un catálogo descartado');
    results.outOfOrder = true;

    // Una carga parcial/fallida conserva el catálogo y su selección.
    const selected = S.session;
    sessions.catalog = async () => { throw new Error('fallo de catálogo de ensayo'); };
    let failed = false;
    try { await recargarCatalogo(); } catch { failed = true; }
    check(failed && S.session === selected && Object.keys(S.sessions).sort().join(',') === ids,
      'fallo confundido con desaparición de sesiones');
    results.failurePreservesSessions = true;

    // Una respuesta de otro conjunto de proyectos o de otro host no se aplica.
    const projects = [...PROJECTS], host = M.ws.hostId;
    for (const change of ['projects', 'host']) {
      let complete;
      sessions.catalog = () => new Promise(resolve => { complete = resolve; });
      const loading = recargarCatalogo();
      if (change === 'projects') PROJECTS.splice(0);
      else M.ws.hostId = '00000000-0000-4000-8000-000000000002';
      const before = notices;
      complete({ sessions: [], pmClaude: {}, pmCodexProjects: [], chatKinds: {} }); await loading;
      check(notices === before && Object.keys(S.sessions).sort().join(',') === ids, `cruce de ${change}`);
      PROJECTS.splice(0, PROJECTS.length, ...projects); M.ws.hostId = host;
    }
    results.scopeIsolation = true;

    // La misma protección se aplica al catálogo superior de proyectos.
    sessions.catalog = catalog;
    const real = await workspace();
    const pendingSpaces = [];
    api.workspace = () => new Promise(resolve => pendingSpaces.push(resolve));
    const oldSpace = recargarEspacio(), newSpace = recargarEspacio();
    pendingSpaces[1](real); await newSpace;
    const projectIds = PROJECTS.map(p => p.ruta).join(',');
    pendingSpaces[0]({ ...real, root: null, projects: [] }); await oldSpace;
    check(PROJECTS.map(p => p.ruta).join(',') === projectIds, 'workspace antiguo sobrescribió contexto');
    results.workspaceOutOfOrder = true;
  } finally {
    sessions.catalog = catalog; api.workspace = workspace;
    window.removeEventListener('filigranas:catalogo', onCatalog);
    await recargarEspacio();
  }
  return results;
}
"""

with sync_playwright() as pw:
    browser = pw.chromium.launch(channel=os.environ.get('FILIGRANAS_BROWSER_CHANNEL', 'chrome'), headless=True)
    page = browser.new_page(viewport={'width': 1440, 'height': 900})
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(URL)
    page.wait_for_function("S.sessions.c901 && document.documentElement.dataset.cargando === undefined")
    results = page.evaluate(SCENARIO)
    assert not errors, errors
    results['page_errors'] = errors
    print(json.dumps(results, indent=2))
    browser.close()
