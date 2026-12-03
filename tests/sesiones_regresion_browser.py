"""Regresión de arranque, transiciones y acciones de sesiones del puente actual.

python tests/sesiones_regresion_browser.py [url] [capturas]
Los casos límite inyectan estados en el modelo; el turno Claude usa el IPC simulado.
"""
import sys
import re
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

URL = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:1420/?nucleo=simulado&escenario=sesiones'
SHOTS = Path(sys.argv[2]) if len(sys.argv) > 2 else None


def shot(page, name):
    if SHOTS:
        SHOTS.mkdir(parents=True, exist_ok=True)
        page.screenshot(path=str(SHOTS / name))


def group(page, sid):
    return page.locator(f'.ses-lista .row[data-id="{sid}"]').evaluate("e => e.closest('.ses-grupo')?.getAttribute('aria-label')")


def ready(page):
    page.wait_for_function("!!S.sessions.c901 && document.documentElement.dataset.cargando === undefined")


with sync_playwright() as p:
    browser = p.chromium.launch(channel='chrome', headless=True)
    page = browser.new_page(viewport={'width': 1440, 'height': 900})
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e) + ' ' + (e.stack or '')))
    page.goto(URL)
    ready(page)
    # Primera instalación: las terminadas del catálogo real se dan por vistas.
    assert page.evaluate("JSON.parse(localStorage.getItem('filigranas.sesiones-vistas')).c902")
    page.evaluate('openProject(S.sessions.c901.project)')
    page.wait_for_function("window.sessionArchived('c909')")
    assert group(page, 'c902') == 'En reposo'
    assert page.locator('.ses-lista .row').first.get_attribute('data-id').startswith('pm-')
    shot(page, '06-primer-arranque-vistas.png')
    page.reload()
    ready(page)
    assert not errors, errors
    page.evaluate('openProject(S.sessions.c901.project); selectSession("c903")')
    # La sesión abierta sigue visible con Trabajando plegado (junto a su hija).
    assert page.locator('[data-g=trabajando]').get_attribute('aria-expanded') == 'false'
    assert group(page, 'c903') == 'Trabajando'
    assert group(page, 'c906') == 'Trabajando'
    shot(page, '07-abierta-en-grupo-plegado.png')
    page.evaluate('selectSession("c900"); S.sessions.c906.state="perm"; render()')
    assert group(page, 'c903') == group(page, 'c906') == 'Te esperan'
    page.evaluate('S.sessions.c906.state="idle"; S.sessions.c904.state="done"; render()')
    assert group(page, 'c904') == 'Te esperan'
    page.locator('.ses-lista [data-act=session][data-id=c904]').click()
    page.wait_for_timeout(100)
    assert group(page, 'c904') == 'En reposo'
    page.evaluate('selectSession("c900")')
    # Errores de envío, bloqueos y permiso en una sesión ya archivada.
    page.evaluate('S.sendErr.c907=true; S.sessions.c908.state="block"; S.sessions.c909.state="perm"; render()')
    assert all(group(page, sid) == 'Te esperan' for sid in ('c907', 'c908', 'c909'))
    shot(page, '08-hijas-errores-permiso-archivada.png')
    # Devolver persiste tras recarga; una entrega distinta vuelve a archivar.
    page.locator('[data-act=rowmenu][data-id=c909]').click()
    page.get_by_role('menuitem', name='Devolver a la lista').click()
    page.reload()
    ready(page)
    page.evaluate('openProject(S.sessions.c901.project)')
    assert not page.evaluate('sessionArchived("c909")')
    page.evaluate("async () => { const {M}=await import('/src/puente/modelo.ts'); M.catalogo.find(s=>s.id===909).integrated='nueva-entrega'; render(); }")
    assert page.evaluate('sessionArchived("c909")')
    assert 'Integrada' in page.evaluate("JSON.parse(localStorage.getItem('filigranas.sesiones-archivo')).c909.texto")
    shot(page, '09-nueva-entrega-rearchivada.png')
    # Regresión: abrir, renombrar y cerrar una sesión desde su menú.
    page.locator('[data-act=rowmenu][data-id=c907]').click()
    page.get_by_role('menuitem', name='Renombrar', exact=True).click()
    page.get_by_role('textbox', name='Nombre de la sesión').fill('Sesión renombrada E2E')
    page.evaluate('render()')
    expect(page.get_by_role('textbox', name='Nombre de la sesión')).to_have_value('Sesión renombrada E2E')
    page.get_by_role('textbox', name='Nombre de la sesión').press('Enter')
    page.wait_for_function('S.sessions.c907.title === "Sesión renombrada E2E"')
    page.locator('[data-act=rowmenu][data-id=c907]').click()
    page.get_by_role('menuitem', name=re.compile(r'^Abrir\s')).first.click()
    page.wait_for_function('S.session === "c907"')
    page.locator('[data-act=rowmenu][data-id=c907]').click()
    page.get_by_role('menuitem', name=re.compile('^Archivar')).click()
    page.wait_for_function('!S.sessions.c907')
    # Crear y enviar un turno: recorre trabajando -> permiso -> terminada vista.
    page.locator('[data-act=newsession]').first.click()
    page.wait_for_function('S.session.startsWith("n")')
    page.evaluate("async () => { await setModel(S.sessions[S.session], 'claude', PROVIDERS.claude.models[0].id); }")
    page.locator('#composer').fill('Prueba sintética de sesiones')
    page.locator('#composer').press('Control+Enter')
    page.wait_for_function('S.session.startsWith("c") && S.session !== "c907"')
    sid = page.evaluate('S.session')
    page.wait_for_selector('[data-act=permallow]')
    assert group(page, sid) == 'Te esperan'
    first_request = page.evaluate("Object.values(S.perms).find(p=>p.session===S.session && p.state==='pending').requestId")
    shot(page, '10-turno-permiso-real-simulado.png')
    page.locator('[data-act=permallow]').click()
    page.wait_for_function('S.sessions[S.session].state === "done"')
    assert group(page, sid) == 'En reposo'
    page.locator('#composer').fill('Segundo turno para revisar después')
    page.locator('#composer').press('Control+Enter')
    page.wait_for_function("(first) => Object.values(S.perms).some(p=>p.session===S.session && p.state==='pending' && p.requestId!==first)", arg=first_request)
    page.evaluate("ACT.permallow(document.querySelector('.perm:not(.done) [data-act=permallow]')); selectSession('c900')")
    page.wait_for_function('(sid) => S.sessions[sid].state === "done"', arg=sid)
    assert group(page, sid) == 'Te esperan'
    page.locator(f'.ses-lista [data-act=session][data-id="{sid}"]').click()
    assert group(page, sid) == 'En reposo'
    # Relevo a otro proveedor conserva la conversación en una nueva sesión.
    page.evaluate("async () => { await setModel(S.sessions[S.session], 'codex', PROVIDERS.codex.models[0].id); }")
    page.wait_for_function('S.sessions[S.session].provider === "codex"')
    assert page.evaluate('S.session') != sid
    shot(page, '11-relevo-codex.png')
    # 200 filas extra: recuento y acceso mediante scroll, sin perder las anteriores.
    page.wait_for_timeout(500)
    page.evaluate("for(let i=0;i<200;i++){let id='stress'+i; S.sessions[id]={...S.sessions.c900,id,title:'Sesión de carga '+i,state:'idle',parent:null};} render()")
    page.locator('.ses-lista .row[data-id=stress199]').evaluate('e=>e.scrollIntoView({block:"center"})')
    expect(page.locator('.ses-lista .row[data-id=stress199]')).to_be_visible()
    assert page.locator('.ses-lista .row.ses2').count() >= 200
    shot(page, '12-muchas-sesiones.png')
    assert not errors, errors
    browser.close()
    print('OK: migración inicial, recarga sin errores, familias y estados, restauración persistente, nueva entrega, renombrar, abrir, cerrar, crear, permiso, relevo y 200 sesiones')
