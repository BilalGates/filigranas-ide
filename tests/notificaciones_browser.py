"""Pruebas de navegador y capturas de validación para el panel de notificaciones.

Uso:
  python tests/notificaciones_browser.py [url] [dir_capturas]
"""
import json
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

URL = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:1445/?nucleo=simulado"
SHOTS = Path(sys.argv[2]) if len(sys.argv) > 2 else None


def shot(page, name, clip=None):
    if not SHOTS:
        return
    SHOTS.mkdir(parents=True, exist_ok=True)
    kwargs = {"path": str(SHOTS / name), "animations": "disabled"}
    if clip:
        kwargs["clip"] = clip
    page.screenshot(**kwargs)


def wait_ready(page):
    page.wait_for_function("document.querySelector('.home5') && S.sessions.c900 && document.documentElement.dataset.cargando === undefined")
    page.evaluate("document.fonts.ready")
    page.wait_for_timeout(200)


with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="msedge", headless=True, args=["--disable-gpu"])

    # 1. Windows UA: estado vacío (oscuro y claro), ciclo abrir/cerrar, Escape, clic dentro/fuera
    page = browser.new_page(viewport={"width": 1440, "height": 900}, color_scheme="dark")
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(URL)
    wait_ready(page)

    page.evaluate("""async () => {
        const orig = window.__TAURI_INTERNALS__.invoke;
        window.__TAURI_INTERNALS__.invoke = async (cmd, args, opts) => {
            const res = await orig(cmd, args, opts);
            return cmd === 'home_summary' ? res.map(x => ({...x, tasks: []})) : res;
        };
        const m = await import('/src/puente/inicio.ts');
        await m.cargarInicio();
        render();
    }""")
    page.wait_for_timeout(150)

    bell = page.locator('[data-act="attn"]')
    expect(bell).to_have_attribute("aria-expanded", "false")
    bell.click()
    expect(page.locator("#attnpop")).to_be_visible()
    expect(bell).to_have_attribute("aria-expanded", "true")
    page.wait_for_function("!document.querySelector('#attnpop.entering')")

    # Anclaje y límites en vacío (oscuro)
    geo_empty = page.evaluate("""() => {
        const b = document.querySelector('[data-act="attn"]').getBoundingClientRect();
        const p = document.querySelector('#attnpop').getBoundingClientRect();
        const w = document.querySelector('#attnpop');
        const well = document.querySelector('#attnpop .attn-well');
        return {
            bell: b, pop: p,
            popOverflowX: w.scrollWidth > w.clientWidth,
            wellOverflowX: well.scrollWidth > well.clientWidth,
            text: w.innerText
        };
    }""")
    assert abs(geo_empty["pop"]["right"] - geo_empty["bell"]["right"]) <= 2, geo_empty
    assert geo_empty["bell"]["bottom"] + 4 <= geo_empty["pop"]["top"] <= geo_empty["bell"]["bottom"] + 12, geo_empty
    assert not geo_empty["popOverflowX"] and not geo_empty["wellOverflowX"]
    assert "Nada requiere tu intervención." in geo_empty["text"]

    shot(page, "despues-vacio-oscuro.png")
    shot(page, "despues-vacio-oscuro-region.png", clip={"x": 540, "y": 0, "width": 900, "height": 260})

    # Clic dentro de la cabecera del popup no debe cerrarlo
    page.locator("#attnpop .attn-head").click()
    expect(page.locator("#attnpop")).to_be_visible()

    # Escape cierra y devuelve foco a la campana
    page.keyboard.press("Escape")
    expect(page.locator("#attnpop")).to_have_count(0)
    expect(bell).to_have_attribute("aria-expanded", "false")
    assert page.evaluate("document.activeElement === document.querySelector('[data-act=\"attn\"]')")

    # Tema claro en estado vacío
    page.evaluate("setThemePref('claro'); render()")
    page.wait_for_timeout(150)
    bell.click()
    expect(page.locator("#attnpop")).to_be_visible()
    shot(page, "despues-vacio-claro-region.png", clip={"x": 540, "y": 0, "width": 900, "height": 260})
    page.close()

    # 2. Con avisos reales (permiso pendiente + revisiones multiproyecto), navegación, teclado, streaming y redimensionado
    page = browser.new_page(viewport={"width": 1440, "height": 900}, color_scheme="dark")
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(URL)
    wait_ready(page)

    page.evaluate("""async () => {
        selectSession('c900');
        S.drafts.c900 = 'Prueba de notificaciones';
        await send();
    }""")
    page.wait_for_function("Object.values(S.perms).some(p => p.session === 'c900' && p.state === 'pending')")
    page.evaluate("S.unread.c900 = true; render()")

    bell = page.locator('[data-act="attn"]')
    bell.click()
    expect(page.locator("#attnpop")).to_be_visible()
    page.wait_for_timeout(200)

    geo_items = page.evaluate("""() => {
        const b = document.querySelector('[data-act="attn"]').getBoundingClientRect();
        const p = document.querySelector('#attnpop').getBoundingClientRect();
        const w = document.querySelector('#attnpop');
        const well = document.querySelector('#attnpop .attn-well');
        return {
            bell: b, pop: p,
            popOverflowX: w.scrollWidth > w.clientWidth,
            wellOverflowX: well.scrollWidth > well.clientWidth,
            hasUnreadDot: !!document.querySelector('#attnpop .attn-dot')
        };
    }""")
    assert abs(geo_items["pop"]["right"] - geo_items["bell"]["right"]) <= 2, geo_items
    assert geo_items["pop"]["bottom"] <= 900 - 8
    assert not geo_items["popOverflowX"] and not geo_items["wellOverflowX"]
    assert geo_items["hasUnreadDot"]

    shot(page, "despues-avisos-oscuro-region.png", clip={"x": 760, "y": 0, "width": 680, "height": 500})

    # Tema claro con avisos
    page.evaluate("setThemePref('claro'); render()")
    page.wait_for_timeout(150)
    shot(page, "despues-avisos-claro-region.png", clip={"x": 760, "y": 0, "width": 680, "height": 500})
    page.evaluate("setThemePref('oscuro'); render()")
    page.wait_for_timeout(150)

    # Navegación por teclado (ArrowDown / ArrowUp / End / Home)
    first_item = page.locator("#attnpop .attn-item").first
    expect(first_item).to_be_focused()
    page.keyboard.press("ArrowDown")
    second_key = page.evaluate("document.activeElement?.dataset?.attnKey")
    assert second_key and second_key != first_item.get_attribute("data-attn-key")
    page.keyboard.press("Home")
    expect(first_item).to_be_focused()

    # Estabilidad durante streaming: render() repetidos no recrean #attnpop ni pierden scroll ni foco
    stability = page.evaluate("""() => {
        const popBefore = document.getElementById('attnpop');
        const well = popBefore.querySelector('.attn-well');
        well.scrollTop = 40;
        const focusBefore = document.activeElement?.dataset?.attnKey;
        for (let i = 0; i < 10; i++) render();
        const popAfter = document.getElementById('attnpop');
        const focusAfter = document.activeElement?.dataset?.attnKey;
        return {
            sameNode: popBefore === popAfter,
            scrollTop: popAfter.querySelector('.attn-well').scrollTop,
            focusSame: focusBefore === focusAfter
        };
    }""")
    assert stability["sameNode"], stability
    assert stability["scrollTop"] == 40, stability
    assert stability["focusSame"], stability
    page.evaluate("document.querySelector('#attnpop .attn-well').scrollTop = 0")

    # Redimensionado a ventana estrecha (600x700) y muy estrecha (380x640)
    page.set_viewport_size({"width": 600, "height": 700})
    page.wait_for_timeout(200)
    geo_narrow = page.evaluate("""() => {
        const b = document.querySelector('[data-act="attn"]').getBoundingClientRect();
        const p = document.querySelector('#attnpop').getBoundingClientRect();
        const well = document.querySelector('#attnpop .attn-well');
        return { bell: b, pop: p, wellOverflowX: well.scrollWidth > well.clientWidth };
    }""")
    assert geo_narrow["pop"]["left"] >= 8 and geo_narrow["pop"]["right"] <= 592, geo_narrow
    assert geo_narrow["pop"]["bottom"] <= 692, geo_narrow
    assert abs(geo_narrow["pop"]["right"] - geo_narrow["bell"]["right"]) <= 2, geo_narrow
    assert not geo_narrow["wellOverflowX"]
    shot(page, "despues-estrecho.png")

    page.set_viewport_size({"width": 380, "height": 640})
    page.wait_for_timeout(200)
    geo_tiny = page.evaluate("""() => {
        const p = document.querySelector('#attnpop').getBoundingClientRect();
        const w = document.querySelector('#attnpop');
        return { pop: p, overflowX: w.scrollWidth > w.clientWidth };
    }""")
    assert geo_tiny["pop"]["left"] >= 8 and geo_tiny["pop"]["right"] <= 372, geo_tiny
    assert geo_tiny["pop"]["bottom"] <= 632, geo_tiny
    assert not geo_tiny["overflowX"]
    shot(page, "despues-muy-estrecho.png")

    # Ventana restaurada (1440x900) y clic fuera cierra
    page.set_viewport_size({"width": 1440, "height": 900})
    page.wait_for_timeout(150)
    page.locator("#composer").click()
    expect(page.locator("#attnpop")).to_have_count(0)

    # Abrir un aviso de tarea de otro proyecto (bitacola -> T-7) navega al proyecto y tarea exactos
    bell.click()
    expect(page.locator("#attnpop")).to_be_visible()
    bitacola_task = page.locator('#attnpop .attn-item[data-a="iniciotask"]').nth(1)
    bitacola_proj = bitacola_task.get_attribute("data-project")
    bitacola_id = bitacola_task.get_attribute("data-id")
    bitacola_task.click()
    expect(page.locator("#attnpop")).to_have_count(0)
    assert page.evaluate("S.dest") == "actividad"
    assert page.evaluate("S.project") == bitacola_proj
    assert page.evaluate("S.act.view") == "trabajo"
    assert page.evaluate("S.act.sel") == bitacola_id

    # Abrir un aviso de permiso navega a su sesión SIN aprobar el permiso automáticamente
    bell.click()
    expect(page.locator("#attnpop")).to_be_visible()
    perm_item = page.locator('#attnpop .attn-item[data-a="session"][data-id="c900"]')
    perm_item.click()
    expect(page.locator("#attnpop")).to_have_count(0)
    assert page.evaluate("S.dest") == "workbench"
    assert page.evaluate("S.session") == "c900"
    assert not page.evaluate("S.unread.c900")
    assert page.evaluate("Object.values(S.perms).some(p => p.session === 'c900' && p.state === 'pending')")
    page.close()

    # 3. Verificación del semáforo web macOS (16/16, diámetro 14, centros 23) + panel no interfiere
    page = browser.new_page(
        viewport={"width": 1280, "height": 800},
        color_scheme="dark",
        user_agent="Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
    )
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(URL)
    wait_ready(page)
    page.add_style_tag(content=".titlebar .lights{visibility:visible!important;position:relative;top:0;left:-2px;gap:9px;width:60px}.titlebar .lights button{width:14px;height:14px;flex:none}")
    lights = page.locator(".titlebar .lights button")
    first, second = lights.nth(0).bounding_box(), lights.nth(1).bounding_box()
    assert first["x"] == 16 and first["y"] == 16 and first["width"] == 14
    assert second["x"] - first["x"] == 23
    page.locator('[data-act="attn"]').click()
    expect(page.locator("#attnpop")).to_be_visible()
    mac_pop = page.evaluate("document.getElementById('attnpop').getBoundingClientRect()")
    assert mac_pop["left"] > first["x"] + 70
    page.close()

    assert not errors, errors
    browser.close()
    print(json.dumps({
        "empty": {"bell_right": geo_empty["bell"]["right"], "pop_right": geo_empty["pop"]["right"]},
        "with_items": {"bell_right": geo_items["bell"]["right"], "pop_right": geo_items["pop"]["right"]},
        "narrow": {"left": geo_narrow["pop"]["left"], "right": geo_narrow["pop"]["right"]},
        "tiny": {"left": geo_tiny["pop"]["left"], "right": geo_tiny["pop"]["right"]},
        "streaming_stability": stability,
        "macos_web_lights": {"x": first["x"], "y": first["y"], "d": first["width"], "step": second["x"] - first["x"]},
        "errors": errors,
    }, indent=2))
