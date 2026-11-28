import { Component, type ReactNode } from 'react';
import { Icon } from './icons';

type Props = { name: string; resetKey?: string; children: ReactNode };
type State = { error: Error | null; origin: string; scope: string };

const scopeOf = (props: Props) => `${props.name}\u0000${props.resetKey ?? ''}`;

/** Un fallo en un destino no tumba el resto de la app (ni el Workspace montado).
 *  El error pertenece al destino y al proyecto donde ocurrió: al cambiar de
 *  destino (`name`) o de proyecto (`resetKey`) la frontera se restablece. */
export default class Boundary extends Component<Props, State> {
  state: State = { error: null, origin: this.props.name, scope: scopeOf(this.props) };
  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    const scope = scopeOf(props);
    return scope === state.scope ? null : { error: null, origin: props.name, scope };
  }
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error) { console.error(`[trama] ${this.props.name}:`, error); }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <section className="tr-dest" aria-label={this.state.origin}>
        <div className="tr-empty">
          <span className="art"><Icon name="warn" size={40} /></span>
          <h3>{this.state.origin} ha fallado</h3>
          <p className="mono" style={{ fontSize: 12 }}>{this.state.error.message}</p>
          <button className="tr-btn" onClick={() => this.setState({ error: null })}>Reintentar</button>
        </div>
      </section>
    );
  }
}
