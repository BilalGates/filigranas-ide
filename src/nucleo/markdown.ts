// Markdown de los agentes → partes del documento de trabajo del Artifact.
//
// El Artifact pinta un turno como una lista de partes: {h} título, {p} párrafo
// (HTML), {code} plancha de código. Aquí se traduce el Markdown a esas mismas
// partes, con el HTML escapado: solo se generan las etiquetas que el Artifact
// estiliza dentro de .a-body (h2, h3, p, ul, ol, li, code, b, i, a).

export type Parte =
  | { h: string }
  | { p: string }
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
  const sinCodigo = texto.replace(/`([^`\n]+)`/g, (_, c: string) => { trozos.push(`<code>${esc(c)}</code>`); return `\u0000${trozos.length - 1}\u0000`; });
  let h = esc(sinCodigo)
    .replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (m, t: string, url: string) => {
      const u = enlaceExterno(url.replace(/&amp;/g, '&'));
      return u ? `<a href="${esc(u)}" data-externo="true">${t}</a>` : m;
    })
    .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')
    .replace(/__([^_\n]+)__/g, '<b>$1</b>')
    .replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, '$1<i>$2</i>')
    .replace(/(^|[^_\w])_([^_\n]+)_(?!\w)/g, '$1<i>$2</i>');
  h = h.replace(/\u0000(\d+)\u0000/g, (_, i: string) => trozos[Number(i)]);
  return h;
}

const NOMBRE_LENGUAJE: Record<string, string> = { rust: 'rs', typescript: 'ts', javascript: 'js', python: 'py', bash: 'sh', shell: 'sh', sh: 'sh', zsh: 'sh' };

/** Convierte un texto Markdown en partes del Artifact. */
export function partesDeMarkdown(md: string): Parte[] {
  const lineas = md.replace(/\r\n?/g, '\n').split('\n');
  const partes: Parte[] = [];
  let parrafo: string[] = [];
  let lista: { tipo: 'ul' | 'ol'; items: string[] } | null = null;
  const cerrarParrafo = () => { if (parrafo.length) { partes.push({ p: enLinea(parrafo.join(' ')) }); parrafo = []; } };
  const cerrarLista = () => {
    if (lista) { partes.push({ p: `<${lista.tipo}>${lista.items.map((i) => `<li>${enLinea(i)}</li>`).join('')}</${lista.tipo}>` }); lista = null; }
  };
  for (let i = 0; i < lineas.length; i++) {
    const l = lineas[i];
    const valla = /^\s*(```+|~~~+)\s*([\w+#.-]*)\s*(.*)$/.exec(l);
    if (valla) {
      cerrarParrafo(); cerrarLista();
      const fin = valla[1]; const lang = valla[2].toLowerCase(); const src: string[] = [];
      for (i++; i < lineas.length && !lineas[i].trimStart().startsWith(fin); i++) src.push(lineas[i]);
      const ext = NOMBRE_LENGUAJE[lang] ?? lang;
      partes.push({ code: { lang, name: valla[3]?.trim() || (ext ? `fragmento.${ext}` : 'fragmento'), src: esc(src.join('\n')) } });
      continue;
    }
    const titulo = /^(#{1,6})\s+(.*)$/.exec(l);
    if (titulo) { cerrarParrafo(); cerrarLista(); partes.push({ h: enLinea(titulo[2].replace(/\s+#+\s*$/, '')) }); continue; }
    const vineta = /^\s*([-*+]|\d+[.)])\s+(.*)$/.exec(l);
    if (vineta) {
      cerrarParrafo();
      const tipo = /\d/.test(vineta[1]) ? 'ol' : 'ul';
      if (lista && lista.tipo !== tipo) cerrarLista();
      lista ??= { tipo, items: [] };
      lista.items.push(vineta[2]);
      continue;
    }
    if (lista && /^\s{2,}\S/.test(l)) { lista.items[lista.items.length - 1] += ' ' + l.trim(); continue; }
    // Tablas y citas: el Artifact no tiene estilo propio; se muestran tal cual en una plancha.
    if (/^\s*\|.*\|\s*$/.test(l)) {
      cerrarParrafo(); cerrarLista();
      const filas: string[] = [];
      for (; i < lineas.length && /^\s*\|.*\|\s*$/.test(lineas[i]); i++) filas.push(lineas[i]);
      i--;
      partes.push({ code: { lang: 'tabla', name: 'tabla', src: esc(filas.join('\n')) } });
      continue;
    }
    if (!l.trim()) { cerrarParrafo(); cerrarLista(); continue; }
    cerrarLista();
    parrafo.push(l.replace(/^\s*>\s?/, '').trim());
  }
  cerrarParrafo(); cerrarLista();
  return partes;
}
