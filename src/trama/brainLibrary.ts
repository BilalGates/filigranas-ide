import type { BrainKind, BrainLink, BrainValidity } from '../ipc';
import type { GNode, GEdge } from './graph';

export type LibraryMemory = {
  id: number; key: string; k: BrainKind; x: string; why: string; source: string;
  project: string | null; date: number; status: BrainValidity; matched: boolean;
  fragments?: number[];
};
const normalize = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase();

/** Reassemble only complete, unambiguous imports. Never discard a fragment. */
export function memoryLibrary<T extends LibraryMemory>(memories: T[], saved: BrainLink[]) {
  const imports = new Map<string, { m: T; part: number; total: number; empty: boolean }[]>();
  const plain: T[] = [];
  for (const m of memories) {
    const match = /^Obsidian: (.+)#parte=(\d+)\/(\d+)(&empty=1)?$/.exec(m.source);
    if (!match) { plain.push(m); continue; }
    const key = JSON.stringify([m.project, match[1]]);
    const entries = imports.get(key) ?? [];
    entries.push({ m, part: Number(match[2]), total: Number(match[3]), empty: !!match[4] });
    imports.set(key, entries);
  }
  const aliases = new Map(memories.map((m) => [m.id, m.id]));
  const notes: T[] = [...plain];
  for (const parts of imports.values()) {
    parts.sort((a, b) => a.part - b.part);
    if (parts.length !== parts[0].total || parts.some((p, i) => p.part !== i + 1 || p.total !== parts.length)) {
      notes.push(...parts.map((p) => p.m)); continue;
    }
    const first = parts[0].m;
    const path = first.source.replace(/^Obsidian: /, '').replace(/#parte=\d+\/\d+(?:&empty=1)?$/, '');
    const fragments = parts.map((p) => p.m.id);
    fragments.forEach((id) => aliases.set(id, first.id));
    notes.push({ ...first, x: path.split(/[\\/]/).pop()!.replace(/\.md$/, ''),
      why: parts.length === 1 && parts[0].empty && first.why === '[Nota vacía en Obsidian]' ? '' : parts.map((p) => p.m.why).join(''), source: `Obsidian: ${path}`, fragments,
      matched: parts.some((p) => p.m.matched), date: Math.max(...parts.map((p) => p.m.date)),
    });
  }
  const links: BrainLink[] = [];
  const seen = new Set<string>();
  const add = (l: BrainLink) => {
    const from = aliases.get(l.from), to = aliases.get(l.to);
    if (from == null || to == null || from === to) return;
    const pair = l.kind === 'relacionado' ? [Math.min(from, to), Math.max(from, to)] : [from, to];
    const key = `${pair[0]}:${pair[1]}:${l.kind}`;
    if (seen.has(key)) return;
    seen.add(key); links.push({ ...l, from, to });
  };
  saved.forEach(add);
  // Wikilinks are explicit original relationships, not inferred similarities.
  // Resolve them from imported text so cross-project links survive "Todos".
  const paths = notes.filter((m) => m.fragments).map((m) => ({ m, path: m.source.slice('Obsidian: '.length).replace(/\\/g, '/').replace(/\.md$/, '') }));
  let derivedId = Math.min(0, ...saved.map((l) => l.id ?? 0)) - 1;
  for (const { m } of paths) {
    for (const match of m.why.matchAll(/\[\[([^\]]+)\]\]/g)) {
      const target = match[1].split('|')[0].split('#')[0].replace(/\.md$/, '').trim();
      if (!target) continue;
      const matches = paths.filter((p) => p.path === target || p.path.endsWith(`/${target}`));
      if (matches.length === 1) add({ id: derivedId--, from: m.id, to: matches[0].m.id, kind: 'relacionado', note: `Enlace de Obsidian: [[${match[1]}]]`, created: 0 });
    }
  }
  return { memories: notes, links };
}

export function memoryMatches(m: LibraryMemory, filter: { query: string; kind: string; validity: string; from: number | null; until: number | null }) {
  const words = normalize(filter.query).trim().split(/\s+/).filter(Boolean);
  const text = normalize(`${m.x} ${m.why} ${m.source}`);
  return (filter.kind === 'all' || m.k === filter.kind) && (filter.validity === 'all' || m.status === filter.validity)
    && (filter.from == null || m.date >= filter.from) && (filter.until == null || m.date < filter.until)
    && words.every((word) => text.includes(word));
}

/** All notes, real edges, deterministic force layout; no synthetic central hub. */
export function memoryMap<T extends LibraryMemory>(memories: T[], links: BrainLink[], grouped = false) {
  let nodes: GNode[];
  const byId = new Map(memories.map((m) => [m.id, m]));
  const edges: GEdge[] = [];
  const unique = new Set<string>();
  for (const l of links) {
    if (!byId.has(l.from) || !byId.has(l.to)) continue;
    const from = grouped ? `K-${byId.get(l.from)!.k}` : String(l.from);
    const to = grouped ? `K-${byId.get(l.to)!.k}` : String(l.to);
    if (from === to) continue;
    const key = [from, to].sort().join(':') + ':' + l.kind;
    if (!unique.has(key)) { unique.add(key); edges.push({ from, to, cls: `r-${l.kind}` }); }
  }
  if (grouped) {
    const groups = new Map<BrainKind, T[]>();
    for (const m of memories) { const all = groups.get(m.k) ?? []; all.push(m); groups.set(m.k, all); }
    nodes = [...groups].map(([k, all]) => ({ id: `K-${k}`, kind: 'cluster', k, n: all.length, aria: `${k}: ${all.length} notas`, x: 0, y: 0, w: 40 + Math.sqrt(all.length) * 4, h: 40 + Math.sqrt(all.length) * 4 }));
  } else nodes = memories.map((m) => ({ id: String(m.id), kind: 'radial', m, x: 0, y: 0, w: 14, h: 10, aria: m.x }));
  const position = new Map(nodes.map((n, i) => {
    const a = i * 2.3999632297, radius = 28 * Math.sqrt(i + 1);
    n.x = Math.cos(a) * radius; n.y = Math.sin(a) * radius;
    return [n.id, i];
  }));
  const pairs = edges.map((e) => [position.get(e.from)!, position.get(e.to)!]);
  const degree = new Uint32Array(nodes.length);
  for (const [a, b] of pairs) { degree[a]++; degree[b]++; }
  if (!grouped) nodes.forEach((n, i) => { n.w = n.h = 10 + Math.min(24, Math.sqrt(degree[i]) * 1.5); });
  const fx = new Float64Array(nodes.length), fy = new Float64Array(nodes.length);
  for (let step = 0; step < 110; step++) {
    fx.fill(0); fy.fill(0);
    for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
      const dx = nodes[i].x - nodes[j].x, dy = nodes[i].y - nodes[j].y;
      const d2 = Math.max(36, dx * dx + dy * dy), force = 850 / d2;
      fx[i] += dx * force; fy[i] += dy * force; fx[j] -= dx * force; fy[j] -= dy * force;
    }
    for (const [i, j] of pairs) {
      const dx = nodes[j].x - nodes[i].x, dy = nodes[j].y - nodes[i].y;
      const d = Math.max(1, Math.hypot(dx, dy));
      const force = (d - 55 - Math.sqrt(degree[i] + degree[j]) * 3) * .025 / d;
      fx[i] += dx * force; fy[i] += dy * force; fx[j] -= dx * force; fy[j] -= dy * force;
    }
    const cooling = 1 - step / 130;
    for (let i = 0; i < nodes.length; i++) {
      nodes[i].x += Math.max(-15, Math.min(15, fx[i] - nodes[i].x * .003)) * cooling;
      nodes[i].y += Math.max(-15, Math.min(15, fy[i] - nodes[i].y * .003)) * cooling;
    }
  }
  return { nodes, edges, under: () => '' };
}
