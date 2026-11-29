import { useState, type ReactElement } from 'react';
import { useAppearance, type Appearance } from './appearance';
import { requestAppearance } from './appearanceSwitch';
import './appearancePicker.css';

/** Miniatura de Trama: barra lateral, conversación y panel derecho. */
function TramaThumb() {
  return (
    <svg viewBox="0 0 160 100" aria-hidden="true">
      <rect x="0.5" y="0.5" width="159" height="99" rx="7" className="ap-frame" />
      <rect x="1" y="1" width="38" height="98" rx="6" className="ap-side" />
      <circle cx="8" cy="8" r="2" className="ap-dot r" /><circle cx="14" cy="8" r="2" className="ap-dot y" /><circle cx="20" cy="8" r="2" className="ap-dot g" />
      {[22, 32, 42, 52, 62].map((y, i) => <rect key={y} x="7" y={y} width={i === 1 ? 26 : 20} height="4" rx="2" className={i === 1 ? 'ap-ink on' : 'ap-ink'} />)}
      <rect x="45" y="12" width="70" height="6" rx="3" className="ap-ink" />
      {[26, 40, 54].map((y) => <rect key={y} x="45" y={y} width="62" height="10" rx="3" className="ap-card" />)}
      <rect x="45" y="80" width="70" height="12" rx="4" className="ap-card strong" />
      <rect x="121" y="10" width="33" height="82" rx="4" className="ap-card" />
      <path d="M125 30h25M125 38h18M125 46h22" className="ap-line" />
    </svg>
  );
}

/** Miniatura de Contraluz: riel con placa, vidrio sobre el telar y orillo. */
function ContraluzThumb() {
  return (
    <svg viewBox="0 0 160 100" aria-hidden="true">
      <defs>
        <radialGradient id="ap-glow" cx="78%" cy="22%" r="70%">
          <stop offset="0" className="ap-glow-a" /><stop offset="1" className="ap-glow-b" />
        </radialGradient>
      </defs>
      <rect x="0.5" y="0.5" width="159" height="99" rx="9" fill="url(#ap-glow)" className="ap-frame" />
      <path d="M8 96C40 70 80 88 152 60M8 86C52 64 94 80 152 48" className="ap-thread" />
      <rect x="7" y="7" width="146" height="86" rx="8" className="ap-glass" />
      <rect x="12" y="20" width="14" height="66" rx="5" className="ap-rail" />
      {[28, 40, 52, 64].map((y, i) => <rect key={y} x="15" y={y} width="8" height="8" rx="2.5" className={i === 1 ? 'ap-ink on' : 'ap-ink'} />)}
      <circle cx="16" cy="13" r="1.8" className="ap-dot r" /><circle cx="21" cy="13" r="1.8" className="ap-dot y" /><circle cx="26" cy="13" r="1.8" className="ap-dot g" />
      <rect x="32" y="22" width="84" height="5" rx="2.5" className="ap-ink" />
      <rect x="32" y="34" width="72" height="9" rx="4" className="ap-card" />
      <rect x="44" y="48" width="72" height="9" rx="4" className="ap-card" />
      <rect x="32" y="72" width="84" height="14" rx="6" className="ap-card strong" />
      <rect x="121" y="22" width="27" height="64" rx="5" className="ap-card" />
      <path d="M8 93h144" className="ap-selvage" />
    </svg>
  );
}

const OPTIONS: { id: Appearance; name: string; desc: string; Thumb: () => ReactElement }[] = [
  { id: 'trama', name: 'Trama', desc: 'Interfaz actual y estable.', Thumb: TramaThumb },
  { id: 'contraluz', name: 'Contraluz', desc: 'Experimental · Resonancia.', Thumb: ContraluzThumb },
];

/**
 * Selector de interfaz con miniaturas. El cambio no reinicia la aplicación:
 * agentes, terminales y tareas siguen en marcha y el contexto se conserva.
 */
export default function AppearancePicker({ className = '' }: { className?: string }) {
  const appearance = useAppearance();
  const [blocked, setBlocked] = useState<string[]>([]);
  const choose = (id: Appearance) => {
    if (id === appearance) return;
    setBlocked(requestAppearance(id));
  };
  return (
    <div className={`ap-picker ${className}`}>
      <div className="ap-options" role="radiogroup" aria-label="Interfaz">
        {OPTIONS.map(({ id, name, desc, Thumb }) => (
          <button key={id} type="button" role="radio" aria-checked={appearance === id} className={`ap-option ap-${id}`} onClick={() => choose(id)}>
            <span className="ap-thumb"><Thumb /></span>
            <span className="ap-name">{name}{id === 'trama' && <small> · predeterminada</small>}</span>
            <span className="ap-desc">{desc}</span>
          </button>
        ))}
      </div>
      {blocked.length > 0 && (
        <p className="ap-blocked" role="alert">No se cambió de interfaz: {blocked.join(' ')}</p>
      )}
    </div>
  );
}
