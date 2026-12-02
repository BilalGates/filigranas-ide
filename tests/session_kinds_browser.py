"""Cambio de tipo en chats existentes, borradores y creación (núcleo simulado)."""
import sys
from playwright.sync_api import sync_playwright, expect

with sync_playwright() as p:
    browser = p.chromium.launch(channel='chrome', headless=True)
    page = browser.new_page(viewport={"width": 1440, "height": 1000})
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:1420/?nucleo=simulado')
    page.wait_for_function("typeof S !== 'undefined' && !!S.sessions.c900")
    page.evaluate("window.selectSession('c900')")
    def choose(kind):
        page.locator('[data-act=agentmenu]').click()
        page.get_by_role('menuitem', name=kind, exact=False).click()
    choose('Project Manager')
    page.wait_for_function("S.sessions.c900.kind === 'pm'")
    assert page.evaluate('S.session') == 'c900', 'must stay in the same conversation'
    assert page.locator('.exp-scroll [data-act=session][data-id=c900]').count() == 1
    assert page.locator('.exp-scroll [data-act=session][data-id=pm-p2]').count() == 1
    # Sidebar switches the exact row, without selecting another conversation.
    page.locator('[data-act=rowmenu][data-id=c900]').click()
    page.get_by_role('menuitem', name='Tipo de sesión…').click()
    page.get_by_role('menuitem', name='Sesión directa').click()
    page.wait_for_function("S.sessions.c900.kind === 'direct'")
    assert page.evaluate('S.session') == 'c900'
    # The project conversation can also switch, independently of numeric chats.
    page.evaluate("window.selectSession('pm-p2')")
    choose('Sesión directa')
    page.wait_for_function("S.sessions['pm-p2'].kind === 'direct'")
    choose('Project Manager')
    page.wait_for_function("S.sessions['pm-p2'].kind === 'pm'")
    # The plus button creates a direct chat immediately, without a type menu.
    page.locator('[data-act=newsession]').first.click()
    page.wait_for_function("S.session.startsWith('n')")
    draft = page.evaluate('S.session')
    assert page.evaluate('S.sessions[S.session].kind') == 'direct'
    expect(page.get_by_role('menu')).to_have_count(0)
    # Its kind remains editable through the composer, before the first message.
    choose('Project Manager')
    assert page.evaluate('S.session') == draft
    assert page.evaluate('S.sessions[S.session].kind') == 'pm'
    choose('Sesión directa')
    assert page.evaluate('S.session') == draft
    assert page.evaluate('S.sessions[S.session].kind') == 'direct'
    assert not errors, errors
    page.screenshot(path='/tmp/filigranas-tipos-sesion.png')
    browser.close()
    print('OK: mismo chat, varios PM visibles, cambio desde compositor/barra lateral y creación directa con + sin selector')
