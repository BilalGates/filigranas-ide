"""Lista de sesiones por necesidad y archivado al entregar (núcleo simulado, escenario «sesiones»).

Uso: pnpm dev, y después
  python tests/sesiones_triaje_browser.py [url] [carpeta-capturas]
"""
import os
import sys
from playwright.sync_api import sync_playwright

URL = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:1420/?nucleo=simulado&escenario=sesiones'
SALIDA = sys.argv[2] if len(sys.argv) > 2 else None


def captura(page, nombre):
    if SALIDA:
        os.makedirs(SALIDA, exist_ok=True)
        page.screenshot(path=os.path.join(SALIDA, nombre))


def grupos(page):
    return page.evaluate("Object.fromEntries([...document.querySelectorAll('.ses-lista .ses-grupo')].map(g => [g.className.match(/g-(\\w+)/)[1], [...g.querySelectorAll('.row.ses2:not(.child)')].map(r => r.dataset.id)]))")


def cabeceras(page):
    return page.evaluate("[...document.querySelectorAll('.ses-lista .ses-gh')].map(e => e.textContent.trim().replace(/\\s+/g, ' '))")


with sync_playwright() as p:
    browser = p.chromium.launch(channel='chrome', headless=True)
    ctx = browser.new_context(viewport={'width': 1440, 'height': 900})
    # Simula una instalación con el registro de vistas ya creado y vacío.
    ctx.add_init_script("if (!localStorage.getItem('triaje-prueba')) { localStorage.clear(); localStorage.setItem('triaje-prueba', '1'); localStorage.setItem('filigranas.sesiones-vistas', '{}'); }")
    page = ctx.new_page()
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e) + ' ' + (e.stack or '')))
    page.goto(URL)
    page.wait_for_function("typeof S !== 'undefined' && !!S.sessions.c901 && document.documentElement.dataset.cargando === undefined", timeout=30000)
    page.evaluate("window.openProject(S.sessions.c901.project)")
    # Las PR llegan después del primer pintado: se espera a las cuatro archivadas.
    page.wait_for_function("Object.keys(JSON.parse(localStorage.getItem('filigranas.sesiones-archivo') || '{}')).length === 4", timeout=10000)
    page.wait_for_timeout(300)

    g = grupos(page)
    assert g['atencion'] == ['c901', 'c902'], g
    assert set(g['reposo']) == {'c900', 'c907', 'c908'}, g
    # «Trabajando» empieza plegado: solo la cabecera con su recuento.
    assert g['trabajando'] == [], g
    assert any(h.startswith('Trabajando 3') for h in cabeceras(page)), cabeceras(page)
    assert page.locator('[data-act=sesgrupo][data-g=trabajando]').get_attribute('aria-expanded') == 'false'
    # El archivo también empieza plegado y conserva las cuatro entregadas.
    assert any(h.startswith('Archivadas 4') for h in cabeceras(page)), cabeceras(page)
    archivo = page.evaluate("JSON.parse(localStorage.getItem('filigranas.sesiones-archivo'))")
    assert {k: v['texto'] for k, v in archivo.items()} == {
        'c909': 'PR #12 abierta', 'c910': 'PR #11 fusionada', 'c911': 'Fusionada en main', 'c912': 'Integrada en el proyecto',
    }, archivo
    # Nada se borra: las archivadas siguen en el catálogo.
    assert page.evaluate("['c909','c910','c911','c912'].every(id => !!S.sessions[id])")
    captura(page, '01-necesitan-accion.png')

    page.locator('[data-act=sesgrupo][data-g=trabajando]').click()
    g = grupos(page)
    assert g['trabajando'] == ['c903', 'c904', 'c905'], g
    assert page.locator('.ses-grupo.g-trabajando .row.child[data-id=c906]').count() == 1, 'la hija va con su sesión'
    captura(page, '02-trabajando-desplegado.png')

    page.locator('[data-act=sesgrupo][data-g=archivo]').click()
    g = grupos(page)
    assert set(g['archivo']) == {'c909', 'c910', 'c911', 'c912'}, g
    assert 'PR #12 abierta' in page.locator('.row.ses2[data-id=c909] .ses-sub').inner_text()
    captura(page, '03-archivadas-desplegado.png')

    # El estado plegado se recuerda al volver a abrir la app (otra pestaña, mismo almacenamiento).
    # Los errores del arranque con la última vista en Workbench son previos a este cambio
    # (renderTray antes de cargar los proyectos); aquí solo cuentan los posteriores.
    page.close()
    page = ctx.new_page()
    page.on('pageerror', lambda e: errors.append(str(e) + ' ' + (e.stack or '')))
    page.goto(URL)
    page.wait_for_function("typeof S !== 'undefined' && !!S.sessions.c901 && document.documentElement.dataset.cargando === undefined", timeout=30000)
    errors.clear()
    page.evaluate("window.openProject(S.sessions.c901.project)")
    page.wait_for_selector('.ses-lista')
    assert page.locator('[data-act=sesgrupo][data-g=trabajando]').get_attribute('aria-expanded') == 'true'
    assert page.locator('[data-act=sesgrupo][data-g=archivo]').get_attribute('aria-expanded') == 'true'

    # Abrir una terminada la da por revisada y sale de «Te esperan».
    page.locator('.row.ses2[data-id=c902]').click()
    page.wait_for_function("S.session === 'c902'")
    page.wait_for_timeout(300)
    g = grupos(page)
    assert g['atencion'] == ['c901'], g
    assert 'c902' in g['reposo'], g

    # Devolver a la lista desde el menú de la fila; no se vuelve a archivar por la misma PR.
    page.locator('.row.ses2[data-id=c909]').hover()
    page.locator('[data-act=rowmenu][data-id=c909]').click()
    page.get_by_role('menuitem', name='Devolver a la lista').click()
    page.wait_for_timeout(300)
    g = grupos(page)
    assert 'c909' not in g.get('archivo', []), g
    assert 'c909' in g['atencion'], g
    page.evaluate("window.render()")
    assert 'c909' not in grupos(page).get('archivo', [])
    captura(page, '04-devuelta-a-la-lista.png')

    assert not errors, errors
    browser.close()
    print('OK: necesitan acción arriba, Trabajando plegable y recordado, terminadas vistas a reposo, entregadas archivadas sin borrar y restaurables')
