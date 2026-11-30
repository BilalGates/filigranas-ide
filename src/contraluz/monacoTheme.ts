import { useEffect } from 'react';
import { monacoIfLoaded } from '../monacoLoader';
import { setMonacoThemeName } from '../monacoThemeState';

/**
 * Tema de Monaco de Contraluz mientras está montada; al salir vuelve el de
 * Trama. No carga Monaco: los editores nuevos nacen con el tema vigente y los
 * ya abiertos cambian sin perder modelo, deshacer ni worker.
 */
export function useMonacoTheme(dark: boolean) {
  useEffect(() => {
    setMonacoThemeName(dark ? 'contraluz-dark' : 'contraluz-light');
    monacoIfLoaded()?.applyMonacoTheme();
  }, [dark]);
  useEffect(() => () => { setMonacoThemeName('filigranas-dark'); monacoIfLoaded()?.applyMonacoTheme(); }, []);
}
