import { Component, lazy, Suspense, useEffect, type ReactNode } from 'react';
import App from './App';
import { setAppearance, useAppearance } from './appearance';
import { pushOperationalError } from './trama/notifications';
import { terminalHost } from './terminalHost';
import './appearanceSwitch';

const ContraluzApp = lazy(() => import('./contraluz/ContraluzApp'));

/**
 * Recuperación: si Contraluz falla al dibujarse, se vuelve a Trama sin
 * reiniciar y se avisa. Agentes y terminales siguen en el núcleo.
 */
class ContraluzGuard extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: unknown) {
    console.error('Contraluz falló; se vuelve a Trama', error);
    setAppearance('trama');
    pushOperationalError(`Contraluz falló al dibujarse y se ha vuelto a Trama: ${String(error)}`);
  }
  render() { return this.state.failed ? null : this.props.children; }
}

/** Monta solo la interfaz activa sobre el mismo núcleo. */
export default function Root() {
  const appearance = useAppearance();
  useEffect(() => {
    document.documentElement.dataset.ui = appearance;
    // La interfaz saliente ya se desmontó en este commit.
    terminalHost.endDetach();
  }, [appearance]);
  return appearance === 'contraluz'
    ? <ContraluzGuard><Suspense fallback={<div className="cl-boot" />}><ContraluzApp /></Suspense></ContraluzGuard>
    : <App />;
}
