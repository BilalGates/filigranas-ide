"""Selection persistence with real renderer reloads and isolated simulated IPC.
WORKSPACE_SELECTION_URL points to this worktree's Vite; no native profile is opened.
"""
import os
from playwright.sync_api import sync_playwright

URL = os.environ.get('WORKSPACE_SELECTION_URL', 'http://127.0.0.1:1548/?nucleo=simulado')
KEY = 'filigranas.workspace-selection.v1'
with sync_playwright() as pw:
    browser = pw.chromium.launch(headless=True)
    page = browser.new_page()
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.add_init_script("""(() => {
      const get = Storage.prototype.getItem, set = Storage.prototype.setItem, remove = Storage.prototype.removeItem;
      window.selectionModuleURL = (path) => performance.getEntriesByType('resource').filter(e => new URL(e.name).pathname === path).at(-1)?.name ?? path;
      window.selectionFault = ''; window.selectionAttempts = {get:0,set:0};
      Storage.prototype.getItem = function(k) { if(k==='filigranas.workspace-selection.v1') { window.selectionAttempts.get++; if(window.selectionFault==='get') throw Error('fixture get'); } return get.call(this,k); };
      Storage.prototype.removeItem = function(k) { if(k==='filigranas.workspace-selection.v1' && window.selectionFault==='remove') throw Error('fixture remove'); return remove.call(this,k); };
      Storage.prototype.setItem = function(k,v) { if(k==='filigranas.workspace-selection.v1') { window.selectionAttempts.set++; if(window.selectionFault==='set') throw Error('fixture set'); } return set.call(this,k,v); };
    })()""")
    def ready():
        page.wait_for_function("!document.documentElement.dataset.cargando && S.sessions.c900 && PROJECTS.some(p=>p.ruta.endsWith('/calaix'))")
    def snapshot():
        return page.evaluate("({path:PROJECTS.find(p=>p.id===S.project)?.ruta, session:S.session, last:{...S.lastSession}})")
    def raw():
        return page.evaluate('(k)=>localStorage.getItem(k)', KEY)
    def reload():
        page.reload(); ready()
    page.goto(URL); ready()
    assert raw() is None, 'initialization must not write a selection'
    page.evaluate("openProject(PROJECTS.find(p=>p.ruta.endsWith('/calaix')).id)")
    page.locator('[data-act=session][data-id=c900]').first.click()
    # Splitting and focusing a panel are explicit selections as well.
    page.locator('[data-act=chatsplit][data-direction=row]').click()
    assert snapshot()['session'].startswith('pm-')
    page.locator('.chat-panel[data-chat-session=c900] textarea').first.click()
    assert snapshot()['session'] == 'c900'

    original = raw()
    assert original and 'c900' not in original and 'pm-p' not in original
    reload()
    assert snapshot()['session'] == 'c900', snapshot()
    page.evaluate("openProject(PROJECTS.find(p=>!p.ruta.endsWith('/calaix')).id)")
    other = snapshot()['path']
    reload()
    assert snapshot()['path'] == other
    page.evaluate("openProject(PROJECTS.find(p=>p.ruta.endsWith('/calaix')).id)")
    assert snapshot()['session'] == 'c900', snapshot()
    persisted = raw()
    # Recovery after a denied read must not steal a valid PM or numeric selection.
    for kind in ['pm', 'numeric']:
        probe = browser.new_page()
        probe.on('pageerror', lambda e: errors.append(str(e)))
        probe.add_init_script("""(() => {const get=Storage.prototype.getItem; window.readDenied=false;
          Storage.prototype.getItem=function(k){if(k==='filigranas.workspace-selection.v1'&&window.readDenied)throw Error('denied read fixture');return get.call(this,k)};
        })()""")
        if kind == 'pm':
            probe.add_init_script("localStorage.setItem(" + repr(KEY) + "," + repr(persisted) + "); window.readDenied=true")
        else:
            probe.add_init_script("localStorage.setItem(" + repr(KEY) + "," + repr(persisted) + ")")
        probe.goto(URL)
        probe.wait_for_function("!document.documentElement.dataset.cargando && S.sessions.c900")
        probe.evaluate("go('workbench')")
        before = probe.evaluate('({project:S.project, session:S.session, last:{...S.lastSession}})')
        assert before['session'].startswith('pm-') if kind == 'pm' else before['session'] == 'c900'
        if kind == 'numeric':
            probe.evaluate("""k=>{const doc=JSON.parse(localStorage.getItem(k)),scope=doc.scopes[0],other=PROJECTS.find(p=>!p.ruta.endsWith('/calaix'));scope.active=other.ruta;scope.projects.push({path:other.ruta,session:'pm'});scope.projects=scope.projects.filter((p,i,a)=>a.findIndex(x=>x.path===p.path)===i);localStorage.setItem(k,JSON.stringify(doc));readDenied=true;window.dispatchEvent(new Event('focus'))}""", KEY)
        probe.locator('.chat-panel.is-active textarea').first.fill('draft during denied read '+kind)
        probe.evaluate("readDenied=false;window.dispatchEvent(new Event('focus'))")
        after = probe.evaluate('({project:S.project,session:S.session,draft:S.drafts[S.session],last:S.lastSession[S.project]})')
        assert after['project'] == before['project'] and after['session'] == before['session'], (kind,before,after)
        assert after['draft'] == 'draft during denied read '+kind, (kind,after)
        assert after['last'] == before['session'], (kind,after)
        probe.close()
    # Local drafts stay in memory across unrelated catalogue refreshes, never on disk.
    draft = page.evaluate("newSession(); S.drafts[S.session]='borrador local sin enviar'; ({id:S.session,project:S.project})")
    page.evaluate("async()=>{const m=await import(window.selectionModuleURL('/src/puente/modelo.ts')); await m.recargarCatalogo(); render()}")
    assert snapshot()['session'] == draft['id'], snapshot()
    assert snapshot()['last'][draft['project']] == draft['id']
    assert page.evaluate('(id)=>S.drafts[id]', draft['id']) == 'borrador local sin enviar'
    page.evaluate("selectionFault='get'; window.dispatchEvent(new Event('focus')); selectionFault=''; window.dispatchEvent(new Event('focus'))")
    assert snapshot()['session'] == draft['id']
    assert snapshot()['last'][draft['project']] == draft['id']
    assert raw() == persisted
    page.evaluate("""async()=>{const {api}=await import(window.selectionModuleURL('/src/ipc.ts')); const m=await import(window.selectionModuleURL('/src/puente/modelo.ts')); const original=api.workspace; api.workspace=async()=>({...await original(),hostId:'draft-other-host'}); try {await m.recargarEspacio();render()} finally {api.workspace=original}}""")
    assert not snapshot()['session'].startswith('n')
    assert draft['id'] not in snapshot()['last'].values()
    assert raw() == persisted
    reload()
    assert snapshot()['session'] == 'c900'
    # Patch only IPC functions in this renderer; accepted catalogues still use production guards.
    page.evaluate("""async()=>{
      const {api,sessions}=await import(window.selectionModuleURL('/src/ipc.ts')); const m=await import(window.selectionModuleURL('/src/puente/modelo.ts'));
      window.selectionFixture={api,sessions,m,workspace:api.workspace,catalog:sessions.catalog};
      api.workspace=async()=>{const w=await window.selectionFixture.workspace();return {...w,projects:[...w.projects].reverse()}};
      await m.recargarEspacio(); render();
    }""")
    assert snapshot()['session'] == 'c900'
    assert raw() == persisted
    # Failed catalogue after changing scope must not overwrite remembered context.
    page.evaluate("""async()=>{const f=selectionFixture; f.api.workspace=async()=>({...await f.workspace(),hostId:'other-host'}); f.sessions.catalog=async()=>{throw Error('catalog fixture')}; await f.m.recargarEspacio().catch(()=>{}); render(); selectSession('c900');}""")
    assert raw() == persisted
    page.evaluate("""async()=>{const f=selectionFixture; f.sessions.catalog=f.catalog; await f.m.recargarEspacio(); render()}""")
    assert snapshot()['session'].startswith('pm-')
    assert raw() == persisted
    # Returning to the original host recovers its selection, independent of temporary IDs.
    page.evaluate("""async()=>{const f=selectionFixture; f.api.workspace=f.workspace; await f.m.recargarEspacio(); render()}""")
    assert snapshot()['session'] == 'c900'
    # Archived/missing/closed sessions fall back without replacing remembered identity.
    for variant in ['archived', 'missing', 'closed']:
        reload()
        page.evaluate("""async variant=>{
          const {sessions}=await import(window.selectionModuleURL('/src/ipc.ts')); const m=await import(window.selectionModuleURL('/src/puente/modelo.ts'));
          const catalog=sessions.catalog;
          if(variant==='archived') S.archived.c900=true;
          else sessions.catalog=async(paths)=>{const c=await catalog(paths);return {...c,sessions: variant==='missing'?c.sessions.filter(s=>s.id!==900):c.sessions.map(s=>s.id===900?{...s,closed:true}:s)}};
          await m.recargarCatalogo();render();
        }""", variant)
        assert snapshot()['session'].startswith('pm-'), (variant,snapshot())
        assert raw() == persisted
    page.evaluate("localStorage.setItem('filigranas.sesiones-archivo', JSON.stringify({c900:{texto:'fixture'}}))")
    reload()
    assert snapshot()['session'].startswith('pm-')
    assert raw() == persisted
    page.evaluate("localStorage.removeItem('filigranas.sesiones-archivo')")
    reload()
    # Failed set remains explicit and retryable; focus retries once, without a busy loop.
    page.evaluate("selectionFault='set'; openProject(PROJECTS.find(p=>!p.ruta.endsWith('/calaix')).id)")
    assert raw() == persisted
    page.wait_for_timeout(650)
    attempts = page.evaluate('selectionAttempts.set')
    page.wait_for_timeout(650)
    assert page.evaluate('selectionAttempts.set') == attempts
    page.evaluate("selectionFault=''; window.dispatchEvent(new Event('focus'))")
    assert raw() != persisted
    reload()
    assert snapshot()['path'] != '/Users/demo/repositorios/calaix'
    # Corrupt/schema-incompatible data and denied reads do not stop the app or silently overwrite it.
    for invalid in ['{', '{"version":2,"scopes":[]}']:
        page.evaluate('([k,v])=>localStorage.setItem(k,v)', [KEY, invalid])
        reload()
        assert raw() == invalid
        assert snapshot()['session'].startswith('pm-')
        attempts = page.evaluate('selectionAttempts.get')
        page.wait_for_timeout(1200)
        assert page.evaluate('selectionAttempts.get') == attempts, 'corruption must not poll'
        recovery = page.get_by_role('button', name='Restablecer selección local')
        page.evaluate("selectionFault='remove'")
        recovery.click()
        assert raw() == invalid
        page.evaluate("selectionFault=''")
        page.get_by_role('button', name='Restablecer selección local').click()
        assert raw() is None
        assert page.get_by_role('button', name='Restablecer selección local').count() == 0
        page.evaluate("selectSession('c900')")
        healthy = raw()
        assert healthy and 'borrador local' not in healthy
        page.evaluate('ACT.restablecerSeleccionLocal(); ACT.restablecerSeleccionLocal()')
        assert raw() == healthy, 'late/double reset action must be harmless'
        assert page.get_by_role('button', name='Restablecer selección local').count() == 0
        reload()
        assert snapshot()['session'] == 'c900'
    # Reset keeps the user's valid pending intent, including a failed post-reset set.
    for fail_set in [False, True]:
        page.evaluate('([k,v])=>localStorage.setItem(k,v)', [KEY, '{'])
        reload()
        page.evaluate("selectSession('c900')")
        assert raw() == '{'
        if fail_set:
            page.evaluate("selectionFault='set'")
        page.get_by_role('button', name='Restablecer selección local').click()
        assert snapshot()['session'] == 'c900'
        if fail_set:
            assert raw() is None
            page.wait_for_timeout(650)
            attempts = page.evaluate('selectionAttempts.set')
            page.wait_for_timeout(650)
            assert page.evaluate('selectionAttempts.set') == attempts
            page.evaluate("selectionFault=''; selectSession('c900')")
        assert raw() and '900' in raw(), 'reset must save the pending explicit selection'
        page.evaluate('ACT.restablecerSeleccionLocal()')
        reload()
        assert snapshot()['session'] == 'c900'
    # A stale warning from before an external repair cannot delete healthy data.
    page.evaluate('([k,v])=>localStorage.setItem(k,v)', [KEY, '{'])
    reload()
    page.evaluate('([k,v])=>localStorage.setItem(k,v)', [KEY, persisted])
    page.get_by_role('button', name='Restablecer selección local').click()
    assert raw() == persisted
    assert page.get_by_role('button', name='Restablecer selección local').count() == 0
    active_before_read_retry = snapshot()
    page.evaluate("selectionFault='get'; window.dispatchEvent(new Event('focus'))")
    assert page.locator('body').is_visible()
    page.evaluate("selectionFault=''; window.dispatchEvent(new Event('focus'))")
    assert snapshot()['session'] == active_before_read_retry['session']
    assert page.get_by_role('button', name='Restablecer selección local').count() == 0
    assert not errors, errors
    print('workspace selection: reload, identity, per-project, failed catalogue, fallback and storage recovery OK')
    browser.close()
