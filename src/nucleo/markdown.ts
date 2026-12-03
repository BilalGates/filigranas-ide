// Markdown de los agentes → partes del documento de trabajo del Artifact.
//
// El Artifact pinta un turno como una lista de partes: {h} título, {p} párrafo
// (HTML), {code} plancha de código. Aquí se traduce el Markdown a esas mismas
// partes, con el HTML escapado. El puente añade estructura semántica y estilos
// de lectura dentro de .a-body; nunca interpreta HTML del mensaje.

export type Parte =
  | { h: string; level?: number }
  | { p: string; block?: boolean }
  | { code: { lang: string; name: string; src: string } };

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** Enlace externo seguro (solo http/https). */
export function enlaceExterno(href: string): string | null {
  if (!/^https?:\/\//i.test(href)) return null;
  try { const u = new URL(href); return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null; } catch { return null; }
}

/** Formato en línea: `código`, **negrita**, *cursiva*, [texto](url). */
export function enLinea(texto: string): string {
  const trozos: string[] = [];
  // El código en línea se aparta primero para que su contenido no se interprete.
  const sinCodigo = texto.replace(/\u0000/g, '').replace(/(`+)([^\n]*?[^`])\1(?!`)/g, (_, _v: string, c: string) => { trozos.push(`<code>${esc(c)}</code>`); return `\u0000${trozos.length - 1}\u0000`; });
  let h = esc(sinCodigo)
    .replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (m, t: string, url: string) => {
      const u = enlaceExterno(url.replace(/&amp;/g, '&'));
      if (!u) return m;
      trozos.push(`<a href="${esc(u)}" data-externo="true">${t}</a>`);
      return `\u0000${trozos.length - 1}\u0000`;
    })
    .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')
    .replace(/__([^_\n]+)__/g, '<b>$1</b>')
    .replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, '$1<i>$2</i>')
    .replace(/(^|[^_\w])_([^_\n]+)_(?!\w)/g, '$1<i>$2</i>')
    .replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
  // Los enlaces pueden contener los tokens de código, nunca HTML del mensaje.
  for (let i = 0; i < 2; i++) h = h.replace(/\u0000(\d+)\u0000/g, (_, n: string) => trozos[Number(n)] ?? '');
  return h;
}

const NOMBRE_LENGUAJE: Record<string, string> = { rust: 'rs', typescript: 'ts', javascript: 'js', python: 'py', bash: 'sh', shell: 'sh', sh: 'sh', zsh: 'sh' };

/** Convierte un texto Markdown en partes del Artifact. */
export function partesDeMarkdown(md: string): Parte[] {
  const lineas = md.replace(/\r\n?/g, '\n').split('\n');
  const partes: Parte[] = [];
  let parrafo: string[] = [];
  const cerrarParrafo = () => { if (parrafo.length) { partes.push({ p: enLinea(parrafo.join(' ')) }); parrafo = []; } };
  for (let i = 0; i < lineas.length; i++) {
    const l = lineas[i];
    const valla = /^\s*(```+|~~~+)\s*([\w+#.-]*)\s*(.*)$/.exec(l);
    if (valla) {
      cerrarParrafo();
      const fin = valla[1]; const lang = valla[2].toLowerCase(); const src: string[] = [];
      for (i++; i < lineas.length && !lineas[i].trimStart().startsWith(fin); i++) src.push(lineas[i]);
      const ext = NOMBRE_LENGUAJE[lang] ?? lang;
      partes.push({ code: { lang, name: valla[3]?.trim() || (ext ? `fragmento.${ext}` : 'fragmento'), src: esc(src.join('\n')) } });
      continue;
    }
    const titulo = /^(#{1,6})\s+(.*)$/.exec(l);
    if (titulo) { cerrarParrafo(); partes.push({ h: enLinea(titulo[2].replace(/\s+#+\s*$/, '')), level: titulo[1].length }); continue; }
    if (/^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/.test(l)) {
      cerrarParrafo(); partes.push({ p: '<hr>', block: true }); continue;
    }
    if (/^\s*>/.test(l)) {
      cerrarParrafo(); const cita: string[] = [];
      for (; i < lineas.length && /^\s*>/.test(lineas[i]); i++) cita.push(lineas[i].replace(/^\s*>\s?/, ''));
      i--;
      partes.push({ p: `<blockquote>${htmlDePartes(partesDeMarkdown(cita.join('\n')))}</blockquote>`, block: true }); continue;
    }
    const vineta = /^\s*([-*+]|\d+[.)])\s+(.*)$/.exec(l);
    if (vineta) {
      cerrarParrafo();
      const filas: string[] = [l];
      while (i + 1 < lineas.length && (/^\s*([-*+]|\d+[.)])\s+/.test(lineas[i + 1]) || /^\s{2,}\S/.test(lineas[i + 1]))) filas.push(lineas[++i]);
      partes.push({ p: listaHtml(filas), block: true });
      continue;
    }
    // Solo una cabecera seguida de separadores forma una tabla (también durante streaming).
    if (l.includes('|') && /^\s*\|?\s*:?-{3,}/.test(lineas[i + 1] ?? '') && celdas(lineas[i + 1]).every((c) => /^:?-{3,}:?$/.test(c))) {
      cerrarParrafo();
      const cab = celdas(l), alineacion = celdas(lineas[++i]).map((c) => c.endsWith(':') ? c.startsWith(':') ? 'center' : 'right' : 'left');
      const celda = (c: string, j: number, tag: string) => `<${tag} style="text-align:${alineacion[j] ?? 'left'}"${tag === 'th' ? ' scope="col"' : ''}>${enLinea(c)}</${tag}>`;
      const filas: string[] = [];
      for (i++; i < lineas.length && lineas[i].includes('|') && lineas[i].trim(); i++) {
        const cells = celdas(lineas[i]); filas.push(`<tr>${cab.map((_, j) => celda(cells[j] ?? '', j, 'td')).join('')}</tr>`);
      }
      i--;
      partes.push({ p: `<div class="md-table" tabindex="0" role="region" aria-label="Tabla"><table><thead><tr>${cab.map((c, j) => celda(c, j, 'th')).join('')}</tr></thead><tbody>${filas.join('')}</tbody></table></div>`, block: true });
      continue;
    }
    if (!l.trim()) { cerrarParrafo(); continue; }
    parrafo.push(l.replace(/^\s*>\s?/, '').trim());
  }
  cerrarParrafo();
  return partes;
}

function celdas(linea: string): string[] {
  return linea.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
}

function listaHtml(lineas: string[]): string {
  let at = 0;
  const item = (l: string) => /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(l);
  const nivel = (indent: number): string => {
    let html = '', tipo = '';
    while (at < lineas.length) {
      const m = item(lineas[at]);
      if (!m || m[1].length < indent) break;
      const next = /\d/.test(m[2]) ? 'ol' : 'ul';
      if (next !== tipo) { if (tipo) html += `</${tipo}>`; tipo = next; html += `<${tipo}${tipo === 'ol' ? ` start="${parseInt(m[2], 10)}"` : ''}>`; }
      at++; const task = /^\[([ xX])\]\s+(.*)$/.exec(m[3]);
      html += `<li>${task ? `<span class="md-check" role="img" aria-label="${task[1] === ' ' ? 'Pendiente' : 'Completada'}">${task[1] === ' ' ? '☐' : '☑'}</span> ${enLinea(task[2])}` : enLinea(m[3])}`;
      while (at < lineas.length) {
        const child = item(lineas[at]);
        if (child) { if (child[1].length <= indent) break; html += nivel(child[1].length); }
        else { html += ' ' + enLinea(lineas[at++].trim()); }
      }
      html += '</li>';
    }
    return html + (tipo ? `</${tipo}>` : '');
  };
  return nivel(item(lineas[0])?.[1].length ?? 0);
}

/** Solo partes generadas por este parser; nunca HTML procedente del mensaje. */
export function htmlDePartes(partes: Parte[]): string {
  return partes.map((p) => 'h' in p ? `<h${p.level ?? 2}>${p.h}</h${p.level ?? 2}>` : 'p' in p ? p.block ? p.p : `<p>${p.p}</p>` : `<pre><code>${p.code.src}</code></pre>`).join('');
}
