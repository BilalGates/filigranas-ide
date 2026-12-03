"""Inicio B: acciones sobre su petición/sesión y composición adaptable con IPC simulado.

INICIO_URL apunta al Vite de este checkout; INICIO_CAPTURAS es opcional.
"""
import json
import os
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

URL = os.environ.get('INICIO_URL', 'http://127.0.0.1:1443/?nucleo=simulado')
CAPTURAS = Path(os.environ['INICIO_CAPTURAS']) if os.environ.get('INICIO_CAPTURAS') else None


def capture(page, name):
    if CAPTURAS:
        CAPTURAS.mkdir(parents=True, exist_ok=True)
        page.screenshot(path=str(CAPTURAS / f'{name}.png'), animations='disabled')


with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='msedge', headless=True)
    page = browser.new_page(viewport={'width': 1440, 'height': 1000}, color_scheme='dark',
                            user_agent='Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36')
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(URL)
    page.wait_for_function("document.querySelector('.home5') && S.sessions.c900")
    # El puente oculta el dibujo para dejar sitio a los controles nativos.
    # En navegador se representan esos controles con las medidas aprobadas.
    page.add_style_tag(content='.titlebar .lights{visibility:visible!important;position:relative;top:0;left:-2px;gap:9px;width:60px}.titlebar .lights button{width:14px;height:14px;flex:none}')
    page.evaluate('document.fonts.ready')
    lights = page.locator('.titlebar .lights button')
    first, second = lights.nth(0).bounding_box(), lights.nth(1).bounding_box()
    assert first['x'] == 16 and first['y'] == 16 and first['width'] == 14
    assert second['x'] - first['x'] == 23
    # Vite puede servir una instancia con ?t= tras un HMR previo; fija la que
    # controla la prueba antes de consultar sus datos privados.
    page.evaluate("async()=>{const m=await import('/src/puente/inicio.ts'); m.montarInicio(); await m.cargarInicio()}")
    page.evaluate("async()=>{const {sessions}=await import('/src/ipc.ts'); await sessions.create('/Users/demo/repositorios/calaix','claude'); await import('/src/puente/modelo.ts').then(m=>m.recargarCatalogo()); await import('/src/puente/inicio.ts').then(m=>m.cargarInicio()); render();}")
    # Misma región/estado para la referencia previa, si se preparó el módulo temporal.
    if page.evaluate("async()=>{const r=await fetch('/src/puente/.inicio-antes.ts'); return r.ok && (await r.text()).includes('montarInicio')}"):
        page.evaluate("async()=>{await import('/src/puente/.inicio-antes.ts').then(m=>m.montarInicio()); await import('/src/puente/.inicio-antes.ts').then(m=>m.cargarInicio()); render()}")
        capture(page, 'antes-ancho')
        page.evaluate("async()=>{await import('/src/puente/inicio.ts').then(m=>m.montarInicio()); render()}")
    capture(page, 'despues-ancho')

    # Una revisión de otro proyecto tiene que abrir ese proyecto, aunque el ID coincida.
    review = page.locator('[data-act=iniciotask]').last
    target_project = review.get_attribute('data-project')
    target_id = review.get_attribute('data-id')
    review.click()
    assert page.evaluate('S.project') == target_project
    assert page.evaluate('S.act.sel') == target_id
    page.evaluate("go('inicio')")

    page.evaluate("async()=>{selectSession('c900'); S.drafts.c900='Prueba sintética de inicio B'; await send()}")
    page.wait_for_function("Object.values(S.perms).some(p=>p.session==='c900'&&p.state==='pending')")
    page.evaluate("go('inicio')")
    expect(page.locator('[data-act=iniciopermallow]')).to_be_visible()
    page.evaluate("()=>{const p=Object.values(S.perms).find(p=>p.session==='c900'&&p.state==='pending'); S.perms.segundo={...p,id:'segundo',requestId:'otro'}; render()}")
    expect(page.locator('[data-act=iniciopermallow]')).to_have_count(0)
    page.evaluate("delete S.perms.segundo; render()")
    # La sesión seleccionada es otra: la respuesta debe usar el ID de la tarjeta.
    page.evaluate("S.session='pm-p1'")
    page.evaluate("""()=>{
      const b=document.querySelector('[data-act=iniciopermallow]'), sec=b.closest('section');
      const p=S.perms[sec.dataset.perm], original=ACT.permallow;
      let calls=0; ACT.permallow=()=>calls++;
      try {
        const request=sec.dataset.request; sec.dataset.request='obsoleto'; ACT.iniciopermallow(b);
        if(calls) throw Error('petición obsoleta aceptada'); sec.dataset.request=request;
        const sid=sec.dataset.session; sec.dataset.session='otra'; ACT.iniciopermallow(b);
        if(calls) throw Error('otra sesión aceptada'); sec.dataset.session=sid;
        p.scopeSel='session'; ACT.iniciopermallow(b);
        if(calls!==1 || p.scopeSel!=='once') throw Error('alcance incorrecto');
      } finally { ACT.permallow=original; }
    }""")
    capture(page, 'ancho-con-pendientes')
    page.set_viewport_size({'width': 780, 'height': 1000})
    assert page.locator('.h5-wait').bounding_box()['y'] < page.locator('.h5-resume').bounding_box()['y']
    assert page.evaluate("document.querySelector('.home5').scrollWidth <= document.querySelector('.home5').clientWidth")
    capture(page, 'estrecho-con-pendientes')
    page.locator('[data-act=iniciopermdeny]').click()
    page.wait_for_function("Object.values(S.perms).some(p=>p.session==='c900'&&p.state==='denied')")
    page.evaluate("async()=>{selectSession('c900'); S.drafts.c900='Segundo permiso'; await send()}")
    page.wait_for_function("Object.values(S.perms).some(p=>p.session==='c900'&&p.state==='pending')")
    page.evaluate("go('inicio')")
    page.locator('[data-act=iniciopermallow]').click()
    page.wait_for_function("Object.values(S.perms).some(p=>p.session==='c900'&&p.state==='allowed')")
    page.wait_for_function("!S.streams.c900")

    page.evaluate("async()=>{const {sessions}=await import('/src/ipc.ts'); await sessions.pause(900); await import('/src/puente/modelo.ts').then(m=>m.recargarCatalogo()); render()}")
    expect(page.locator('[data-act=inicioresume]')).to_be_visible()
    page.locator('[data-act=inicioresume]').click()
    page.wait_for_function("!S.sessions.c900.paused")
    page.wait_for_function("Object.values(S.perms).some(p=>p.session==='c900'&&p.state==='pending')")
    page.locator('[data-act=iniciopermdeny]').click()
    page.wait_for_function("!Object.values(S.perms).some(p=>p.session==='c900'&&p.state==='pending')")
    page.wait_for_function("!S.streams.c900 && !S.hilos.pending.c900")
    page.evaluate("go('inicio')")

    # Estado vacío: el simulador tiene revisiones de muestra en cada proyecto.
    # Se vacía solo su respuesta IPC de home_summary para ejercitar el estado real sin decisiones.
    page.evaluate("""async()=>{
      const original=window.__TAURI_INTERNALS__.invoke;
      window.__TAURI_INTERNALS__.invoke=async(cmd,args,options)=>{
        const result=await original(cmd,args,options);
        return cmd==='home_summary'?result.map(x=>({...x,tasks:[]})):result;
      };
      const m=await import('/src/puente/inicio.ts');
      await m.cargarInicio(); await m.cargarInicio(); render();
    }""")
    expect(page.locator('.h5-calm')).to_be_visible()
    capture(page, 'estrecho-sin-pendientes')
    page.set_viewport_size({'width': 1440, 'height': 1000})
    capture(page, 'ancho-sin-pendientes')
    page.set_viewport_size({'width': 1000, 'height': 900})
    assert page.locator('.h5-wait').bounding_box()['x'] > page.locator('.h5-resume').bounding_box()['x']
    page.set_viewport_size({'width': 520, 'height': 900})
    capture(page, 'estrecho-520')
    assert page.evaluate("document.querySelector('.home5').scrollWidth <= document.querySelector('.home5').clientWidth"), page.evaluate("()=>{const h=document.querySelector('.home5'),r=h.getBoundingClientRect();return [...h.querySelectorAll('*')].filter(e=>e.getBoundingClientRect().right>r.right+1).map(e=>[String(e.className),e.textContent.slice(0,60),e.getBoundingClientRect().right])}")
    # Continuar conserva la navegación y las alternativas siguen accesibles.
    page.locator('[data-act=continue]').click()
    assert page.evaluate('S.dest') == 'workbench'
    page.evaluate("go('inicio')")
    alternative = page.locator('.h5-row').first
    alternative_id = alternative.get_attribute('data-id')
    alternative.click()
    assert page.evaluate('S.session') == alternative_id
    assert not errors, errors
    result = {'permitir': 'ok', 'rechazar': 'ok', 'reanudar': 'ok',
              'peticion_obsoleta_y_otra_sesion': 'bloqueadas', 'alcance': 'once',
              'revision_proyecto_correcto': 'ok', 'anchos': [1440, 1000, 780, 520],
              'semaforo': 'representación web 16/16, diámetro 14, centros 23; nativo sin cambios', 'page_errors': errors}
    if CAPTURAS:
        (CAPTURAS / 'verificacion-inicio-b.json').write_text(json.dumps(result, indent=2), encoding='utf-8')
    print(json.dumps(result))
    browser.close()
