import type { ReactNode } from 'react';
import AppearancePicker from '../AppearancePicker';
import { setMx, setPref, usePrefs, type Atmos, type Intensity, type ThemePref } from './prefs';

export function Seg<T extends string>({ name, opts, val, on }: { name: string; opts: [T, string][]; val: T; on: (v: T) => void }) {
  return (
    <div className="cl-seg" role="radiogroup" aria-label={name}>
      {opts.map(([id, l]) => <button key={id} role="radio" aria-checked={id === val} className={id === val ? 'cl-on' : ''} onClick={() => on(id)}>{l}</button>)}
    </div>
  );
}
export const Switch = ({ val, label, on }: { val: boolean; label: string; on: (v: boolean) => void }) =>
  <button className="switch" role="switch" aria-checked={val} aria-label={label} onClick={() => on(!val)} />;
export const Row = ({ l, h, children }: { l: string; h?: ReactNode; children: ReactNode }) =>
  <div className="set-row" data-l={l}><div><div className="cl-l">{l}</div>{h && <div className="cl-h">{h}</div>}</div>{children}</div>;

/** Ajustes de Contraluz. Bloque 2: apariencia; el resto llega en el bloque 7. */
export default function Settings() {
  const p = usePrefs();
  return (
    <div className="cl-home"><div className="set-in">
      <h2>General y apariencia</h2>
      <div className="set-row ap-row" data-l="Interfaz">
        <div><div className="cl-l">Interfaz</div><div className="cl-h">Trama es la estable; Contraluz es experimental. El cambio no reinicia la aplicación ni detiene agentes, terminales o tareas.</div></div>
        <AppearancePicker />
      </div>
      <Row l="Tema" h="Independiente de la interfaz elegida.">
        <Seg<ThemePref> name="Tema" val={p.themePref} on={(v) => setPref('themePref', v)} opts={[['sistema', 'Sistema'], ['claro', 'Claro'], ['oscuro', 'Oscuro']]} />
      </Row>
      <Row l="Calma" h="Sin textura ni movimiento. El estado se sigue leyendo por forma.">
        <Switch val={p.calma} label="Calma" on={(v) => setPref('calma', v)} />
      </Row>
      <Row l="Atmósfera" h="Telar y lanzaderas detrás del vidrio. Una lanzadera por ejecución real.">
        <Seg<Atmos> name="Atmósfera" val={p.atmos} on={(v) => setPref('atmos', v)} opts={[['viva', 'Viva'], ['quieta', 'Quieta'], ['apagada', 'Apagada']]} />
      </Row>
      <Row l="Intensidad del movimiento">
        <Seg<Intensity> name="Intensidad" val={p.mx.intensity} on={(v) => setMx({ intensity: v })} opts={[['sutil', 'Sutil'], ['plena', 'Plena'], ['ceremonia', 'Ceremonia']]} />
      </Row>
      <Row l="Orillo" h="Tres hilos en el canto de la ventana.">
        <Switch val={p.mx.frame} label="Orillo" on={(v) => setMx({ frame: v })} />
      </Row>
      <Row l="Vidrio" h="Translucidez y desenfoque.">
        <Switch val={p.transp} label="Vidrio" on={(v) => setPref('transp', v)} />
      </Row>
      <Row l="Grano" h="Lino y semitono del marco.">
        <Switch val={p.grain} label="Grano" on={(v) => setPref('grain', v)} />
      </Row>
    </div></div>
  );
}
