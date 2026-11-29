// Monaco pesa: se carga la primera vez que se abre un archivo o un diff.
type MonacoModule = typeof import('./monaco');

let loading: Promise<MonacoModule> | null = null;
let instance: MonacoModule | null = null;
export const loadMonaco = () => (loading ??= import('./monaco').then((m) => (instance = m)));
/** El módulo si ya se cargó; nunca lo carga. */
export const monacoIfLoaded = () => instance;

export const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
