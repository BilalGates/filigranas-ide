import { useEffect, useState } from 'react';
type Toast = { id: number; text: string };
let n = 0; const subs = new Set<(t: Toast[]) => void>(); let list: Toast[] = [];
export function toast(text: string) {
  const id = ++n; list = [...list, { id, text }].slice(-3); subs.forEach((f) => f(list));
  window.setTimeout(() => { list = list.filter((t) => t.id !== id); subs.forEach((f) => f(list)); }, 3200);
}
export function useToasts() {
  const [t, set] = useState(list);
  useEffect(() => { subs.add(set); return () => { subs.delete(set); }; }, []);
  return t;
}
