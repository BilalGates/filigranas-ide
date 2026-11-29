import { lazy, Suspense, useEffect } from 'react';
import App from './App';
import { useAppearance } from './appearance';
import { terminalHost } from './terminalHost';
import './appearanceSwitch';

const ContraluzApp = lazy(() => import('./contraluz/ContraluzApp'));

/** Monta solo la interfaz activa sobre el mismo núcleo. */
export default function Root() {
  const appearance = useAppearance();
  useEffect(() => {
    document.documentElement.dataset.ui = appearance;
    // La interfaz saliente ya se desmontó en este commit.
    terminalHost.endDetach();
  }, [appearance]);
  return appearance === 'contraluz'
    ? <Suspense fallback={<div className="cl-boot" />}><ContraluzApp /></Suspense>
    : <App />;
}
