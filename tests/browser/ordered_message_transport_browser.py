"""CH-01..02: real compositor/bridge/IPC with intercepted browser transport, no model calls."""
import os
from playwright.sync_api import sync_playwright

URL = os.environ.get('V13_UI_URL', 'http://127.0.0.1:1481/?nucleo=simulado')
PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0AAAAABJRU5ErkJggg=='
with sync_playwright() as pw:
    browser = pw.chromium.launch(headless=True)
    page = browser.new_page()
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(URL)
    page.wait_for_function("!document.documentElement.dataset.cargando && S.sessions.c900")
    page.evaluate("openProject(PROJECTS.find(p=>p.ruta.endsWith('/calaix')).id)")
    page.locator('[data-act=session][data-id=c900]').first.click()
    page.evaluate("""() => {
      window.capturedOrdered = [];
      const invoke = window.__TAURI_INTERNALS__.invoke;
      window.__TAURI_INTERNALS__.invoke = (cmd, args, options) => {
        if (cmd === 'session_send' || cmd === 'coordinator_send') {
          window.capturedOrdered.push({cmd, ...args}); return Promise.resolve(null);
        }
        return invoke(cmd, args, options);
      };
    }""")
    for pm in [False, True]:
        if pm:
            page.evaluate("S.session='pm-'+S.project; render()")
        page.evaluate("""data => {
          S.chipsBy[S.session] = [1,2].map(n=>({label:`image${n}.png`,kind:'image',ref:n,attachment:{kind:'file',name:`image${n}.png`,data}}));
          render();
        }""", PNG)
        page.locator('.chat-panel.is-active textarea').first.fill('antes [Imagen 2]\n\nentre [Imagen 1]\ndespués [Imagen 2]')
        page.evaluate('async () => { await window.send(); }')
        page.wait_for_function('capturedOrdered.length === ' + ('2' if pm else '1'))
        sent = page.evaluate('capturedOrdered.at(-1)')
        assert sent['cmd'] == ('coordinator_send' if pm else 'session_send'), sent
        assert sent['attachments'] == [], 'Do not serialize attachment bytes twice'
        assert [b['kind'] for b in sent['blocks']] == ['text', 'file', 'text', 'file', 'text'], sent
        assert [b['name'] for b in sent['blocks'] if b['kind'] == 'file'] == ['image2.png', 'image1.png'], sent
        assert sent['blocks'][2]['text'] == '\n\nentre [Imagen 1: image1.png]', sent
        assert sent['blocks'][4]['text'] == '\ndespués [Imagen 2: image2.png]', sent
        assert page.evaluate('S.drafts[S.session]') == ''
    assert not errors, errors
    print('Ordered compositor -> conversation/PM -> IPC: interleaving, newlines and repeated references OK (intercepted transport)')
    browser.close()
