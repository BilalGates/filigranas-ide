import type { ReactNode } from 'react';
import AppearancePicker from '../AppearancePicker';
import { setMx, setPref, usePrefs, type Atmos, type Intensity, type ThemePref } from './prefs';
import { toast } from './toast';
import { useRef } from 'react';
import { CUES, cueTest, soundInit, soundSuspend, soundVolume } from './sound';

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
  const serial = useRef(0);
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
      <h2>Sonido</h2>
      <Row l="Sonido" h="Desactivado por defecto. Nada suena hasta que lo activas; cada evento real suena una sola vez.">
        <Switch val={p.mx.sound} label="Sonido" on={(v) => { setMx({ sound: v }); if (v) { soundInit(); soundVolume(); } else soundSuspend(); }} />
      </Row>
      <Row l="Hitos" h="Permisos pedidos, turnos y tareas terminadas, errores.">
        <Switch val={p.mx.sndHitos} label="Hitos" on={(v) => setMx({ sndHitos: v })} />
      </Row>
      <Row l="Interfaz" h="Navegación entre destinos.">
        <Switch val={p.mx.sndUI} label="Sonidos de interfaz" on={(v) => setMx({ sndUI: v })} />
      </Row>
      <Row l="Volumen">
        <input type="range" min={0} max={1} step={0.05} value={p.mx.vol} aria-label="Volumen" disabled={!p.mx.sound}
          onChange={(e) => { setMx({ vol: Number(e.currentTarget.value) }); soundVolume(); }} />
      </Row>
      <Row l="Probar" h="Escucha cada material.">
        <div className="cl-seg" role="group" aria-label="Probar sonidos" style={{ flexWrap: 'wrap' }}>
          {Object.entries(CUES).filter(([k]) => k !== 'secreto').map(([k, c]) => <button key={k} title={c.d} disabled={!p.mx.sound} onClick={() => { soundInit(); cueTest(k); }}>{c.l}</button>)}
        </div>
      </Row>
      <div className="p4-plate" onClick={() => { serial.current++; if (serial.current === 5) { serial.current = 0; toast('Weniger, aber besser.'); } }}>Filigranas · modelo FG-4 · nº 0332 · diseñado en el telar</div>
      <h2>Atajos</h2>
      <Row l="Destinos"><span className="cl-mono">⌘1 – ⌘4 · ⌘,</span></Row>
      <Row l="Herramientas"><span className="cl-mono">⌘J</span></Row>
      <Row l="Concentración" h="Oculta explorador, Hilos, herramientas y terminales (siguen en marcha)."><span className="cl-mono">⌘⇧J</span></Row>
    </div></div>
  );
}
