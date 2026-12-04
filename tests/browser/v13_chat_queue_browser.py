"""Browser E2E check for Queue Manager (Q-02), QA Glove Cursor (QA-03) and Turn Cards (UI-01).
V13_UI_URL points to this worktree's Vite with ?nucleo=simulado.
"""
import os
from playwright.sync_api import sync_playwright

URL = os.environ.get('V13_UI_URL', 'http://127.0.0.1:1473/?nucleo=simulado')

with sync_playwright() as pw:
    browser = pw.chromium.launch(headless=True)
    page = browser.new_page()
    errors: list[str] = []
    page.on('pageerror', lambda e: errors.append(str(e)))

    page.goto(URL)
    page.wait_for_function("!document.documentElement.dataset.cargando && typeof ACT.abrirColaTurnos === 'function' && typeof ACT.mostrarCursorQa === 'function'")

    # Ensure bitacola is the active project (seeded with queued run #701 in simulation).
    page.evaluate("const p = PROJECTS.find(x => x.ruta.endsWith('/bitacola')); if (p) openProject(p.id);")

    # 1. Queue modal (Q-02): edit prompt, pause, reopen and confirm persisted state.
    page.evaluate("ACT.abrirColaTurnos()")
    dialog = page.locator('#filigranas-v13-modal')
    dialog.wait_for(state='visible')
    ta = dialog.locator('[data-queue-prompt="701"]')
    ta.wait_for(state='visible')
    ta.fill('Prompt editado en cola persistente')
    dialog.locator('[data-q-save="701"]').click()
    page.wait_for_timeout(120)

    dialog.locator('[data-q-toggle="701"]').click()
    page.wait_for_function("document.querySelector('[data-queue-state=\"701\"]')?.textContent?.trim() === 'paused'")

    dialog.get_by_role('button', name='Cerrar').click()
    dialog.wait_for(state='detached')

    # Reopen and confirm edit + paused state persisted.
    page.evaluate("ACT.abrirColaTurnos()")
    dialog.wait_for(state='visible')
    assert dialog.locator('[data-queue-prompt="701"]').input_value() == 'Prompt editado en cola persistente'
    assert dialog.locator('[data-queue-state="701"]').inner_text().strip() == 'paused'
    dialog.get_by_role('button', name='Cerrar').click()
    dialog.wait_for(state='detached')

    # 2. QA Glove Cursor overlay (QA-03): hotspot alignment (6, 2), pointer-events: none, hidden on user_control.
    page.evaluate("const el = document.createElement('div'); el.dataset.state='moving'; el.dataset.x='220'; el.dataset.y='140'; ACT.mostrarCursorQa(el);")
    cursor = page.locator('#filigranas-qa-cursor')
    cursor.wait_for(state='visible')
    geom = page.evaluate("""() => {
      const el = document.getElementById('filigranas-qa-cursor');
      const cs = getComputedStyle(el);
      return { left: el.style.left, top: el.style.top, pe: cs.pointerEvents, hasSvg: !!el.querySelector('svg') };
    }""")
    assert geom == {'left': '214px', 'top': '138px', 'pe': 'none', 'hasSvg': True}, geom

    page.evaluate("ACT.ocultarCursorQa()")
    cursor.wait_for(state='detached')

    # 3. Turn Cards modal (UI-01).
    page.evaluate("ACT.resumenTurnos()")
    dialog.wait_for(state='visible')
    dialog.get_by_role('button', name='Cerrar').click()
    dialog.wait_for(state='detached')

    assert not errors, f'Unexpected page errors: {errors}'
    print('v1.3 chat/queue/QA surfaces: Queue (edit/pause/reopen) + QA Glove Cursor (QA-03) + Turn Cards (UI-01) OK')
    browser.close()
