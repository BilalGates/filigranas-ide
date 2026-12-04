"""Regresión conjunta de las cinco sesiones de UI, con núcleo simulado.

python tests/integracion_ui_browser.py [url] [carpeta-capturas]
"""
import json
import os
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright

URL = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:1467/?nucleo=simulado&escenario=sesiones'
OUT = Path(sys.argv[2]) if len(sys.argv) > 2 else None
TESTS = Path(__file__).resolve().parent


def ready(page):
    page.goto(URL)
    page.wait_for_function('S.sessions.c901 && document.documentElement.dataset.cargando === undefined')


def shot(page, name):
    if OUT:
        OUT.mkdir(parents=True, exist_ok=True)
        page.screenshot(path=str(OUT / name), animations='disabled')


with sync_playwright() as pw:
    browser = pw.chromium.launch(channel=os.environ.get('FILIGRANAS_BROWSER_CHANNEL', 'msedge'), headless=True)
    page = browser.new_page(viewport={'width': 1440, 'height': 1000})
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    ready(page)
    results = {'selector': page.evaluate((TESTS / 'selector_proyectos_browser.js').read_text(encoding='utf-8'))}
    ready(page)
    results['conversacion'] = page.evaluate("async () => (await import('/tests/conversacion_taller_browser.js')).verificarTaller()")
    assert page.locator('.chat-panel .thread-scroll').evaluate('e => getComputedStyle(e).scrollbarWidth') == 'none'
    assert page.locator('#selvage').evaluate('e => getComputedStyle(e).display') == 'none'
    assert page.locator('.chat-panel .conversation-marks button').count() == 2
    page.evaluate('render(); render()')
    assert page.locator('.chat-panel .conversation-marks button').count() == 2
    shot(page, 'conversacion-conjunto.png')

    # El panel de Atención persistente y el selector modal deben cerrarse entre sí.
    page.locator('[data-act=attn]').click()
    page.wait_for_selector('#attn-host #attnpop')
    shot(page, 'notificaciones-conversacion.png')
    page.locator('[data-act=projmenu]').click()
    page.wait_for_selector('#selector-proyectos[open]')
    assert not page.locator('#attnpop').is_visible()
    page.keyboard.press('Escape')
    assert not page.locator('#selector-proyectos').evaluate('e => e.open')
    assert page.locator('[data-act=projmenu]').evaluate('e => document.activeElement === e')

    # Las cuotas del puente siguen presentes sin depender del destino seleccionado.
    for theme in ['light', 'dark']:
        page.evaluate('(theme) => { document.documentElement.dataset.theme = theme; render(); }', theme)
        assert page.locator('#statusbar .st-q').count() == 3
        page.locator('[data-act=projmenu]').click()
        shot(page, f'selector-conjunto-{theme}.png')
        page.keyboard.press('Escape')
    assert not errors, errors
    results.update({'overlays': True, 'marksNotDuplicated': True, 'nativeScrollbar': False, 'decorativeBorder': False, 'page_errors': errors})
    if OUT:
        (OUT / 'validacion-conjunta.json').write_text(json.dumps(results, indent=2), encoding='utf-8')
    print(json.dumps(results, indent=2))
    browser.close()
