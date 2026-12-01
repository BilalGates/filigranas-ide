// Salud del código en la etapa «Tests» de la línea de entrega: comprobaciones
// locales (tipos, pruebas, lint, compilación, diff) con sus hallazgos, y
// resolución de cada hallazgo con un motivo. Marcado del Artifact (.evi, .d-sect,
// .rel-list, .row), sin CSS nuevo.
import { health as saludApi, type HealthCheck, type HealthRun } from '../ipc';
import { pintarPronto } from './ciclo';
import { rutaDe } from './modelo';

const runs = new Map<string, HealthRun[] | 'cargando' | string>();
const enCurso = new Set<string>();
const CHECKS: [HealthCheck, string][] = [['typecheck', 'Comprobar tipos'], ['test', 'Ejecutar pruebas'], ['lint', 'Lint'], ['build', 'Compilar'], ['diff', 'Revisar el diff'], ['cargo_check', 'cargo check'], ['cargo_test', 'cargo test'], ['cargo_clippy', 'cargo clippy']];
const RESULTADO: Record<string, string> = { passed: 'Correcta', failed: 'Fallida', findings: 'Con hallazgos', error: 'No se pudo ejecutar', skipped: 'Omitida' };
const hora = (t: number) => { const d = new Date(t * 1000); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

function cargar(clave: string, ruta: string, sesion: number | null) {
  runs.set(clave, 'cargando');
  saludApi.list(ruta, sesion).then((v) => runs.set(clave, v), (e) => runs.set(clave, String(e))).finally(pintarPronto);
}

export function saludHtml(sesion: number | null) {
  const ruta = rutaDe(S.project); if (!ruta) return '';
  const clave = `${S.project}|${sesion ?? ''}`;
  if (!runs.has(clave)) cargar(clave, ruta, sesion);
  const v = runs.get(clave);
  const lista = Array.isArray(v) ? v : [];
  // La última ejecución de cada herramienta y fuente.
  const ult = new Map<string, HealthRun>(); for (const r of lista) { const k = `${r.tool}|${r.source}`; if (!ult.has(k) || ult.get(k)!.observed < r.observed) ult.set(k, r); }
  const ultimas = [...ult.values()].sort((a, b) => b.observed - a.observed);
  const abiertos = ultimas.flatMap((r) => r.findings.filter((f) => f.status === 'open').map((f) => ({ r, f })));
  const corriendo = [...enCurso].filter((x) => x.startsWith(clave + '|')).map((x) => x.split('|').pop());
  return `<div class="d-sect"><h4>Salud del código</h4>
    ${v === 'cargando' ? '<p style="font-size:13px;color:var(--t2)">Consultando…</p>' : typeof v === 'string' ? `<p style="font-size:13px;color:var(--t2)">No se pudo leer: ${esc(v)}</p>`
      : ultimas.length ? `<div class="evi">${ultimas.map((r) => `<span class="lbl ${r.outcome === 'passed' ? '' : 'old'}">${esc(RESULTADO[r.outcome] ?? r.outcome)}</span><span>${esc(r.source)}${r.findings.length ? ` · ${r.findings.length} ${r.findings.length === 1 ? 'hallazgo' : 'hallazgos'}` : ''}</span><span class="src">${esc(r.tool)}${r.version ? ' ' + esc(r.version) : ''} · ${hora(r.observed)}${r.revision ? ' · ' + esc(r.revision.slice(0, 7)) : ''}</span>`).join('')}</div>`
      : '<p style="font-size:13px;color:var(--t2)">Aún no hay comprobaciones de este código.</p>'}
    ${abiertos.length ? `<div class="rel-list" style="margin-top:8px">${abiertos.slice(0, 12).map(({ r, f }) => `<button class="row" data-act="hfind" data-run="${r.id}" data-fp="${esc(f.fingerprint)}">${window.stateShape(f.severity === 'error' ? 'fail' : 'wait')}<span class="lbl">${esc(f.title || f.rule)}</span><span class="meta mono">${esc(f.path ?? '')}${f.line ? ':' + f.line : ''}</span></button>`).join('')}</div>` : ''}
    <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:10px">${CHECKS.slice(0, 3).map(([c, n]) => `<button class="btn sm" data-act="hrun" data-c="${c}" data-s="${sesion ?? ''}" ${corriendo.includes(c) ? 'disabled' : ''}>${corriendo.includes(c) ? window.stateShape('run') + ' ' : ''}${esc(n)}</button>`).join('')}<button class="btn sm ghost" data-act="hmore" data-s="${sesion ?? ''}">Más… ${icon('chevd')}</button></div></div>`;
}

function ejecutar(check: HealthCheck, sesion: number | null) {
  const ruta = rutaDe(S.project); if (!ruta) return;
  const clave = `${S.project}|${sesion ?? ''}`; const k = `${clave}|${check}`;
  if (enCurso.has(k)) return; enCurso.add(k); render();
  saludApi.run(ruta, sesion, check).then(() => toast(`${CHECKS.find((c) => c[0] === check)?.[1] ?? check} · terminado`), (e) => toast(`No se pudo ejecutar: ${e}`))
    .finally(() => { enCurso.delete(k); cargar(clave, ruta, sesion); });
}

export function montarSalud() {
  const ses = (el: HTMLElement) => (el.dataset.s ? Number(el.dataset.s) : null);
  ACT.hrun = (el) => ejecutar(el.dataset.c as HealthCheck, ses(el));
  ACT.hmore = (el) => window.openMenu(el, CHECKS.slice(3).map(([c, n]) => ({ l: n, fn: () => ejecutar(c, ses(el)) })), { label: 'Comprobaciones' });
  ACT.hfind = (el) => {
    const ruta = rutaDe(S.project); if (!ruta) return;
    const run = Number(el.dataset.run); const fp = el.dataset.fp!;
    const v = [...runs.entries()].find(([k]) => k.startsWith(S.project + '|'));
    const r = (Array.isArray(v?.[1]) ? v![1] : []).find((x) => x.id === run); const f = r?.findings.find((x) => x.fingerprint === fp); if (!r || !f) return;
    const sesion = v![0].split('|')[1] ? Number(v![0].split('|')[1]) : null;
    window.openSheet(esc(f.title || f.rule), `<p class="mono" style="font-size:12px">${esc(f.path ?? '')}${f.line ? ':' + f.line : ''} · ${esc(r.tool)} · ${esc(f.severity)}</p>
      <div class="field" style="display:grid;gap:4px;margin-top:8px"><label for="hres">Motivo</label><input id="hres" placeholder="Por qué se resuelve o se acepta" autocomplete="off"></div>`,
    [{ l: 'Cancelar', fn: window.closeSheet },
      { l: 'Aceptar el riesgo', fn: () => resolver('accepted') },
      { l: 'Marcar resuelto', primary: true, fn: () => resolver('resolved') }]);
    function resolver(status: string) {
      const motivo = (document.getElementById('hres') as HTMLInputElement | null)?.value.trim() ?? '';
      if (!motivo) { toast('Escribe el motivo'); return; }
      window.closeSheet();
      saludApi.resolve(ruta!, sesion, run, fp, status, motivo).then(() => { toast('Hallazgo actualizado'); cargar(v![0], ruta!, sesion); }, (e) => toast(`No se pudo actualizar: ${e}`));
    }
  };
}
