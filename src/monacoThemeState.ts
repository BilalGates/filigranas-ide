/** Tema de Monaco elegido por la interfaz activa; se lee al crear editores y se aplica a los ya abiertos. */
export type MonacoThemeName = 'filigranas-dark' | 'contraluz-dark' | 'contraluz-light';
let current: MonacoThemeName = 'filigranas-dark';
export const monacoThemeName = () => current;
export const setMonacoThemeName = (name: MonacoThemeName) => { current = name; };
