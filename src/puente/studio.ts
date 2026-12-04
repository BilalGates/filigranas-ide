// Studio con el núcleo: pantallas de diseño del proyecto, sus capturas y
// referencias. Se comparan la versión aprobada y la última recibida con la
// división del Artifact; las anotaciones viajan al compositor como referencia.
import {
  design,
  studioArtifacts,
  type DesignReference,
  type DesignScreen,
  type DesignShot,
  type StudioArtifact,
  type StudioArtifactComment,
} from '../ipc';
import { pintarPronto } from './ciclo';
import { hhmm, rutaDe } from './modelo';

type Pantalla = { screen: DesignScreen; shots: DesignShot[]; imagenes: Record<number, string>; refs: DesignReference[] | null };
const datos = new Map<
  string,
  {
    cargando: boolean;
    pantallas: Pantalla[];
    artefactos: StudioArtifact[];
    comentarios: Record<number, StudioArtifactComment[]>;
    error?: string;
  }
>();

async function cargar(pid: string) {
  const ruta = rutaDe(pid); if (!ruta) return;
  const prev = datos.get(pid);
  datos.set(pid, {
    cargando: true,
    pantallas: prev?.pantallas ?? [],
    artefactos: prev?.artefactos ?? [],
    comentarios: prev?.comentarios ?? {},
  });
  try {
    const [lista, artefactos] = await Promise.all([
      design.list(ruta),
      studioArtifacts.list(ruta).catch(() => [] as StudioArtifact[]),
    ]);
    const pantallas = await Promise.all(lista.filter((s) => s.id != null).map(async (screen) => ({ screen, shots: await design.shots(ruta, screen.id!).catch(() => []), imagenes: {}, refs: null })));
    datos.set(pid, { cargando: false, pantallas, artefactos, comentarios: prev?.comentarios ?? {} });
    const tabs = pantallas.map((p) => ({ id: `scr-${p.screen.id}`, label: p.screen.name }));
    S.lens.tabs.studio = [
      ...tabs,
      { id: 'artefactos', label: artefactos.length ? `Artefactos (${artefactos.length})` : 'Artefactos' },
      { id: 'refs', label: 'Referencias' },
    ];
    if (!S.lens.tabs.studio.some((t: any) => t.id === S.lens.active.studio)) S.lens.active.studio = tabs[0]?.id ?? 'artefactos';
  } catch (err) {
    datos.set(pid, { cargando: false, pantallas: [], artefactos: [], comentarios: {}, error: String(err) });
  }
  pintarPronto();
}

function pantallaActual(): Pantalla | null {
  const d = datos.get(S.project); if (!d) { void cargar(S.project); return null; }
  const id = String(S.lens.active.studio ?? '').replace(/^scr-/, '');
  return d.pantallas.find((p) => String(p.screen.id) === id) ?? d.pantallas[0] ?? null;
}

function imagen(p: Pantalla, shot: DesignShot | undefined) {
  if (!shot) return '';
  const src = p.imagenes[shot.id];
  if (src === undefined) {
    p.imagenes[shot.id] = '';
    const ruta = rutaDe(S.project);
    if (ruta) design.image(ruta, p.screen.id!, shot.id).then((d) => { p.imagenes[shot.id] = d.startsWith("data:") ? d : `data:image/png;base64,${d}`; pintarPronto(); }, () => {});
  }
  return src ? `<img src="${src}" alt="" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:top left;display:block">` : '';
}

/** Versión aprobada (o la penúltima) frente a la última recibida. */
function pareja(p: Pantalla) {
  const orden = p.shots.slice().sort((a, b) => a.observed - b.observed);
  const ultima = orden[orden.length - 1];
  const aprobada = orden.find((s) => s.id === p.screen.approved) ?? (orden.length > 1 ? orden[orden.length - 2] : undefined);
  const num = (s?: DesignShot) => (s ? orden.indexOf(s) + 1 : 0);
  return { a: aprobada && aprobada !== ultima ? aprobada : ultima, b: aprobada && aprobada !== ultima ? ultima : undefined, num };
}

function renderStudioArtifacts() {
  const d = datos.get(S.project);
  if (!d) { void cargar(S.project); return '<div class="empty center"><p>Cargando artefactos…</p></div>'; }
  const lista = d.artefactos;
  if (!lista.length) {
    return `<div class="studio"><div class="lens-sub">Artefactos versionados de Studio (ST-01..03) · 0</div><div class="empty center"><p>Aún no hay artefactos versionados publicados en este proyecto.</p></div></div>`;
  }
  return `<div class="studio"><div class="lens-sub">Artefactos versionados de Studio (ST-01..03) · ${lista.length}</div><div style="padding:10px 14px;display:grid;gap:10px">${lista
    .map((art) => {
      const comments = d.comentarios[art.id];
      if (comments === undefined) {
        d.comentarios[art.id] = [];
        studioArtifacts.listComments(art.id).then((list) => { d.comentarios[art.id] = list; pintarPronto(); }, () => {});
      }
      const list = d.comentarios[art.id] ?? [];
      return `<div style="border:1px solid var(--hair);border-radius:8px;padding:10px 12px;display:grid;gap:6px;font-size:12.5px">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
          <b>${esc(art.title)} <span class="mono" style="font-weight:400;color:var(--t2)">v${art.version}</span></b>
          <span class="mono" style="font-size:11px;color:var(--t2)">${esc(art.mime)} · ${art.bytes} B · ${esc(art.sha256.slice(0, 12))}</span>
        </div>
        <div style="font-size:11.5px;color:var(--t2)">Clave: <span class="mono">${esc(art.logicalKey)}</span> · Sandbox aislado: <span class="mono">${esc(art.iframeSandbox || 'strict')}</span></div>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
          <span style="font-size:11.5px;color:var(--t2)">Comentarios de revisión: ${list.length}</span>
          <button type="button" class="btn sm ghost" data-act="studioartcomment" data-art="${art.id}">Añadir comentario</button>
        </div>
        ${list.length ? `<div style="display:grid;gap:4px;border-top:1px solid var(--hair);padding-top:6px">${list.map((c) => `<div style="font-size:12px;color:var(--t1)">• ${esc(c.body)}</div>`).join('')}</div>` : ''}
      </div>`;
    })
    .join('')}</div></div>`;
}

function renderStudio() {
  if (S.lens.active.studio === 'artefactos') return renderStudioArtifacts();
  const d = datos.get(S.project); const p = pantallaActual(); const st = S.studio;
  if (!p) {
    const msg = !d || d.cargando ? 'Cargando Studio…' : d.error ? `No se pudo leer Studio: ${d.error}` : 'Aún no hay pantallas en Studio.';
    return `<div class="studio"><div class="canvas-wrap trama"><div class="empty center"><h3 style="font-size:17px;font-family:var(--sans);font-weight:600">${esc(msg)}</h3>${d && !d.cargando && !d.error ? `<p>Una pantalla es una dirección de la app (por ejemplo, la compilación local) que Studio captura para compararla y anotarla.</p><button class="btn sm" data-act="studionew">${icon('plus')} Nueva pantalla</button>` : ''}</div></div></div>`;
  }
  const { a, b, num } = pareja(p);
  const sel = st.annos.find((x: any) => x.n === st.sel);
  const tagA = a ? `v${num(a)}${a.id === p.screen.approved ? ' · aprobada' : ''}` : 'sin captura';
  const tagB = b ? `v${num(b)} · recibida ${hhmm(b.observed)}` : '';
  const region = st.region || !b;
  const dims = a ? `${a.width} × ${a.height}` : '—';
  return `<div class="studio">
    <div class="studio-tools">
      <button class="btn sm ${!region ? 'primary' : ''}" data-act="studiomode" data-m="compare" aria-pressed="${!region}" ${b ? '' : 'disabled'}>${icon('compare')} Comparar</button>
      <button class="btn sm ${region ? 'primary' : ''}" data-act="studiomode" data-m="region" aria-pressed="${region}">${icon('region')} Seleccionar región</button>
      <span class="grow"></span>
      <span style="font-size:12px;color:var(--t2)" class="num">${dims} · 100 %</span>
      ${p.screen.url ? `<button class="ib" data-act="studiocapture" aria-label="Capturar ${esc(p.screen.name)}" title="Capturar de nuevo">${icon('refresh')}</button>` : ''}
      <button class="btn sm ghost" data-act="lenstab" data-id="refs">${icon('bookmark')} Referencias</button>
    </div>
    <div class="canvas-wrap trama">
      <div class="shot" id="shot" style="--split:${region ? 100 : st.split}%">
        ${a && a.id === p.screen.approved ? `<span class="fold" style="z-index:4;width:18px;height:18px" title="${esc(tagA)}"></span>` : ''}
        ${imagen(p, a) || (a ? '' : `<div class="empty center"><p>Sin capturas de ${esc(p.screen.name)}.</p></div>`)}
        ${region ? '' : `<div class="b-side">${imagen(p, b)}</div>`}
        <span class="ver-tag" style="left:8px">${esc(tagA)}</span>
        ${region ? '' : `<span class="ver-tag" style="right:8px">${esc(tagB)}</span><div class="split-h"><button data-drag="split" role="slider" aria-label="División entre ${esc(tagA)} y ${esc(tagB)}" aria-valuenow="${Math.round(st.split)}" aria-valuemin="0" aria-valuemax="100" tabindex="0">${icon('compare')}</button></div>`}
        ${st.annos.map((x: any) => `<button class="anno ${st.sel === x.n ? 'sel' : ''}" style="left:${x.x}%;top:${x.y}%;width:${x.w}%;height:${x.h}%" data-act="selanno" data-n="${x.n}" aria-label="Anotación ${x.n} sobre ${esc(tagA)}"><span class="n">${x.n}</span></button>`).join('')}
        ${st.drawing ? `<div class="drawing" style="left:${st.drawing.x}%;top:${st.drawing.y}%;width:${st.drawing.w}%;height:${st.drawing.h}%"></div>` : ''}
      </div>
    </div>
    <div class="inspector">
      ${sel && a ? `<div style="display:flex;justify-content:space-between;align-items:center"><b>Anotación ${sel.n} · snapshot v${num(a)}</b><span class="num" style="color:var(--t2)">x ${Math.round(sel.x * a.width / 100)} · y ${Math.round(sel.y * a.height / 100)} · ${Math.round(sel.w * a.width / 100)}×${Math.round(sel.h * a.height / 100)} px</span></div>
      <textarea data-anno="${sel.n}" data-fid="anno-${sel.n}" aria-label="Instrucción para la región">${esc(sel.text)}</textarea>
      ${b ? `<div style="color:var(--t2);font-size:12px">${icon('info')} Las anotaciones están ancladas a v${num(a)} y no se aplican a v${num(b)} sin tu indicación.</div>` : ''}` : `<div style="color:var(--t2)">${region ? 'Arrastra sobre la captura para marcar una región.' : `Mueve la división o usa las flechas con el control enfocado para comparar ${esc(tagA)} y ${esc(tagB)} al mismo zoom.`}</div>`}
      <div style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn sm primary" data-act="annotochat" ${st.annos.length ? '' : 'disabled'}>Adjuntar ${st.annos.length} ${st.annos.length === 1 ? 'anotación' : 'anotaciones'} al compositor</button>${sel ? `<button class="btn sm ghost" data-act="delanno" data-n="${sel.n}">Quitar anotación</button>` : ''}</div>
    </div></div>`;
}

function renderStudioRefs() {
  const p = pantallaActual(); const nombre = PROJECTS.find((x) => x.id === S.project)?.name ?? '';
  if (p && p.refs === null) {
    p.refs = [];
    const ruta = rutaDe(S.project);
    if (ruta) design.references(ruta, p.screen.id!).then((r) => { p.refs = r; pintarPronto(); }, () => {});
  }
  const refs = p?.refs ?? [];
  return `<div class="lens-sub">Biblioteca de referencias · ${esc(nombre)} · ${refs.length}</div><div style="padding:4px 14px 20px">${refs.map((r) => `<div style="padding:12px 0;border-bottom:1px solid var(--hair);display:grid;gap:4px;font-size:12.5px"><b style="font-size:13px">${esc(r.name)}</b><span style="color:var(--t3)">${esc(p!.screen.name)} · ${esc(r.mime)}</span>${r.mime.startsWith('image/') ? `<img src="data:${r.mime};base64,${r.data}" alt="" style="max-width:100%;border-radius:4px;margin-top:4px">` : ''}</div>`).join('') || '<p class="muted">Sin referencias para esta pantalla.</p>'}</div>`;
}

export function montarStudio() {
  S.studio = { split: 50, region: false, annos: [], sel: null, drawing: null };
  S.lens.tabs.studio = [{ id: 'refs', label: 'Referencias' }];
  S.lens.active.studio = 'refs';
  window.renderStudio = renderStudio;
  window.renderStudioRefs = renderStudioRefs;
  window.addEventListener('filigranas:catalogo', () => { datos.delete(S.project); });

  ACT.annotochat = () => {
    const p = pantallaActual(); if (!p) return;
    const { a, num } = pareja(p); const n = S.studio.annos.length;
    const detalle = S.studio.annos.map((x: any) => `${x.n}. región x ${Math.round(x.x)} % · y ${Math.round(x.y)} % · ${Math.round(x.w)}×${Math.round(x.h)} %: ${x.text || '(sin instrucción)'}`).join('\n');
    window.addChip({ label: `Studio · ${n} ${n === 1 ? 'anotación' : 'anotaciones'} · v${a ? num(a) : 0}`, icon: 'studio', full: `Studio · ${p.screen.name} · v${a ? num(a) : 0}`, sel: detalle });
  };
  ACT.studiocapture = () => {
    const p = pantallaActual(); const ruta = rutaDe(S.project); if (!p || !ruta) return;
    toast(`Capturando ${p.screen.name}…`);
    design.capture(ruta, p.screen.id!, 1440, 900, '').then(() => { toast('Captura recibida'); void cargar(S.project); }, (err) => toast(`No se pudo capturar: ${err}`));
  };
  ACT.studionew = () => {
    window.openSheet('Nueva pantalla de Studio', `<div class="field" style="display:grid;gap:4px;margin-bottom:10px"><label for="scrname">Nombre</label><input id="scrname" placeholder="Inicio"></div><div class="field" style="display:grid;gap:4px"><label for="scrurl">Dirección</label><input id="scrurl" placeholder="http://localhost:1420/"></div>`,
      [{ l: 'Cancelar', fn: window.closeSheet }, { l: 'Crear pantalla', primary: true, fn: () => {
        const name = (document.getElementById('scrname') as HTMLInputElement | null)?.value.trim() ?? '';
        const url = (document.getElementById('scrurl') as HTMLInputElement | null)?.value.trim() ?? '';
        const ruta = rutaDe(S.project); if (!name || !ruta) return;
        window.closeSheet();
        design.save(ruta, { id: null, name, url, constraints: '', revision: null, approved: null }).then(() => cargar(S.project), (err) => toast(`No se pudo crear la pantalla: ${err}`));
      } }]);
  };
  ACT.studioartcomment = (el) => {
    const id = Number(el.dataset.art);
    if (!Number.isFinite(id) || id <= 0) return;
    window.openSheet(
      'Comentario de revisión del artefacto',
      `<div class="field" style="display:grid;gap:4px"><label for="artcmt">Comentario</label><textarea id="artcmt" rows="3" placeholder="Indica el ajuste o validación sobre esta versión…"></textarea></div>`,
      [
        { l: 'Cancelar', fn: window.closeSheet },
        {
          l: 'Guardar comentario',
          primary: true,
          fn: () => {
            const body = (document.getElementById('artcmt') as HTMLTextAreaElement | null)?.value.trim() ?? '';
            if (!body) return;
            window.closeSheet();
            studioArtifacts.addComment(id, body).then(
              (c) => {
                const d = datos.get(S.project);
                if (d) {
                  d.comentarios[id] = [...(d.comentarios[id] ?? []), c];
                  pintarPronto();
                }
                toast('Comentario guardado en el artefacto');
              },
              (err) => toast(`No se pudo guardar el comentario: ${err}`),
            );
          },
        },
      ],
    );
  };
}
