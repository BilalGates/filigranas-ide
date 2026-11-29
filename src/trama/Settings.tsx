import { useEffect, useState, type CSSProperties } from 'react';
import Tools from '../Tools';
import AppUpdates from '../appUpdates';
import UsagePanel from '../Usage';
import { composer as composerApi, jev, skills as skillsApi, tasks as taskApi, type CliUpdate, type ComposerSettings, type ComposerUsage, type JevStatus, type RuleStatus, type SkillInfo, type SkillAssignment, type SkillRole, type Session, type Tool } from '../ipc';
import { setLightTheme, shortcut, useUi } from '../ui';
import { permissionKeysHelp } from '../permissionKeys';
import { useProviderQuota } from '../usageStore';
import { Icon } from './icons';
import { setFieldIntensity, setMotion, useMotion, type Motion } from './motion';
import { Root } from './kit';
import { setComposerSettings, useComposerSettings } from '../composerStore';
import { ExtensionsManager } from './ExtensionsSettings';
import AppearancePicker from '../AppearancePicker';
import InstructionsSettings from './InstructionsSettings';
import { ROLE_NAMES, ROLE_ORDER } from './capabilityLabels';

// Ajustes de Trama v2 con configuración real: cada opción indica dónde está
// definida (global, proyecto o sesión). Lo que no existe en el núcleo no se
// presenta como un control: se explica dónde se gestiona.
type Section = 'instrucciones' | 'modelos' | 'skills' | 'permisos' | 'presupuestos' | 'agentes' | 'compositor' | 'apariencia' | 'actualizaciones' | 'atajos';
const SECS: [Section, string, string][] = [['modelos', 'cube', 'Modelos y herramientas'], ['skills', 'facets', 'Skills y reglas'], ['instrucciones', 'facets', 'Instrucciones de agentes'], ['permisos', 'shield', 'Permisos'], ['presupuestos', 'coin', 'Presupuestos'], ['agentes', 'agent', 'Agentes'], ['compositor', 'wand', 'Compositor inteligente'], ['apariencia', 'sun', 'Movimiento y apariencia'], ['actualizaciones', 'download', 'Actualizaciones'], ['atajos', 'grid', 'Atajos']];
const sc = (k: 'g' | 'p' | 's') => <span className={`scope ${k}`}>{{ g: 'global', p: 'proyecto', s: 'sesión' }[k]}</span>;

export default function Settings({ agentSessions, project, projectName, tools, checking, autoUpdates, onRefreshTools, onLogin, usage, commands }: {
  agentSessions: Session[]; project: string | null; projectName: string | null; tools: Tool[] | null; checking: boolean; autoUpdates: CliUpdate[] | null;
  onRefreshTools: () => void; onLogin: ((command: string) => void) | null; usage: Parameters<typeof UsagePanel>[0]; commands: { id: string; label: string; keys?: string }[];
}) {
  const [sec, setSec] = useState<Section>(() => { try { return (localStorage.getItem('filigranas.ajustes') as Section) || 'skills'; } catch { return 'skills'; } });
  useEffect(() => {
    const open = (event: Event) => {
      const detail = (event as CustomEvent<Section | undefined>).detail;
      const valid = detail && SECS.some(([id]) => id === detail);
      setSec(valid ? detail : 'actualizaciones');
    };
    window.addEventListener('settings-section', open);
    return () => window.removeEventListener('settings-section', open);
  }, []);
  const [projectSkills, setProjectSkills] = useState(false);
  const pick = (s: Section) => { setSec(s); try { localStorage.setItem('filigranas.ajustes', s); } catch { /* */ } };
  return (
    <Root label="Ajustes">
      <div className="set">
        <nav className="snav" aria-label="Secciones de ajustes">
          {SECS.map(([id, ic, l]) => <button key={id} className={sec === id ? 'on' : ''} aria-current={sec === id ? 'page' : undefined} onClick={() => pick(id)}><Icon name={ic} size={15} /><span>{l}</span></button>)}
          {sec === 'skills' && <div className="settings-scope">
            <span className="lab">Ámbito</span>
            <div className="seg" role="group" aria-label="Ámbito de las extensiones">
              <button aria-pressed={!projectSkills || !project} className={!projectSkills || !project ? 'on' : ''} onClick={() => setProjectSkills(false)}>Global</button>
              {project && <button aria-pressed={projectSkills} className={projectSkills ? 'on' : ''} title={projectName ?? undefined} onClick={() => setProjectSkills(true)}>Proyecto</button>}
              {project && <button onClick={() => pick('agentes')}>Sesión</button>}
            </div>
          </div>}
          <p className="sample" style={{ padding: '14px 10px' }}>Cada opción indica dónde está definida. {projectName ? `Proyecto abierto: ${projectName}.` : 'Sin proyecto abierto.'}</p>
        </nav>
        <div className="sbody scr">
          {sec === 'modelos' && <>
            <h2 className="vt">Modelos y herramientas</h2>
            <p className="lead">Filigranas usa las CLI con su sesión habitual; no guarda tokens. El catálogo muestra el estado de las herramientas disponibles. El modelo de cada conversación se elige en su propio selector.</p>
            <Tools tools={tools} checking={checking} hidden={false} onRefresh={onRefreshTools} autoUpdates={autoUpdates} onLogin={onLogin} surface="settings" />
          </>}
          {sec === 'instrucciones' && <InstructionsSettings key={project ?? 'global'} project={project} />}
          {sec === 'skills' && <SkillsSec project={project} scope={projectSkills ? project : null} />}
          {sec === 'permisos' && <>
            <h2 className="vt">Permisos</h2>
            <p className="lead">Publicar, integrar y las acciones de esta lista piden siempre autorización explícita. Lo que pueden hacer los agentes por su cuenta depende del modo de permisos de cada conversación (Solo lectura, Con autorización, Automático o Full control), que se elige en su barra.</p>
            {[['Push a remoto', 'Revisión del destino y los commits antes de publicar'], ['Publicar PR', 'Borrador revisable y prueba explícita'], ['Merge en main', 'Revisión y prueba explícita'], ['Comandos y archivos de los agentes', `Según el modo de la conversación; lo que no se aprueba solo aparece en ella como tarjeta (${permissionKeysHelp(shortcut)})`], ['Encargos de diseño y recuerdos de Brain', 'Se envían o guardan solo con confirmación']].map(([t, d]) => (
              <div key={t} className="srow"><div><div className="t">{t} {sc('g')}</div><div className="d">{d}</div></div><span className="chip"><Icon name="lock" size={11} /> fijo</span></div>
            ))}
          </>}
          {sec === 'presupuestos' && <Budget usage={usage} />}
          {sec === 'agentes' && <Agents key={project} project={project} projectName={projectName} agentSessions={agentSessions} />}
          {sec === 'compositor' && <ComposerSec />}
          {sec === 'apariencia' && <Look />}
          {sec === 'actualizaciones' && <AppUpdates />}
          {sec === 'atajos' && <>
            <h2 className="vt">Atajos de teclado</h2>
            <p className="lead">Todo se puede hacer con el teclado. ⌘K abre la paleta con todas las órdenes.</p>
            {commands.filter((c) => c.keys).map((c) => <div key={c.id} className="srow"><div><div className="t">{c.label}</div></div><span className="kbd">{shortcut(c.keys!)}</span></div>)}
          </>}
        </div>
      </div>
    </Root>
  );
}

const ROLES: [SkillRole, string][] = ROLE_ORDER.map((role) => [role, ROLE_NAMES[role]]);
const SKILL_NAMES: Record<string, string> = {
  implement: 'Implementación', debug: 'Depuración', research: 'Investigación',
  'design-loop': 'Diseño', 'code-review': 'Revisión', 'github-flow': 'GitHub', xcode: 'Xcode',
};

function SkillsSec({ project, scope }: { project: string | null; scope: string | null }) {
  return <>
    <h2 className="vt">Extensiones</h2>
    <p className="lead">Capacidades que reciben los agentes según su rol y el tipo de trabajo. Filigranas resuelve las obligatorias, automáticas y manuales antes de cada turno y registra cuáles se cargaron.</p>
    <ExtensionsManager key={`ext:${scope ?? 'global'}`} project={scope} />
    <h3 className="vt">Métodos internos</h3>
    <p className="mut2">Métodos breves de Filigranas que se inyectan en la skill de cada rol.</p>
    <SkillMatrix key={`scope:${scope ?? 'global'}:${project ?? ''}`} project={scope} rulesProject={project} />
    <div className="srow"><div><div className="t">Reglas del proyecto <span className="mono">AGENTS.md</span> {sc('p')}</div><div className="d">Instrucciones de trabajo del repositorio</div></div><span className="chip"><Icon name="lock" size={11} /> vigente</span></div>
    <div className="srow"><div><div className="t">Políticas y reglas <span className="mono">politicas.md · reglas.md</span> {sc('g')}</div><div className="d">Incluidas en la app; prevalecen sobre skills y extensiones</div></div><span className="chip"><Icon name="lock" size={11} /> vigente</span></div>
  </>;
}

function SkillMatrix({ project, rulesProject }: { project: string | null; rulesProject: string | null }) {
  const [list, setList] = useState<SkillInfo[]>([]);
  const [cells, setCells] = useState<SkillAssignment[] | null>(null);
  const [catalogRole, setCatalogRole] = useState<SkillRole>('senior');
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState('');
  useEffect(() => {
    let active = true;
    Promise.all([skillsApi.list(), skillsApi.assignments(project)]).then(([list, cells]) => {
      if (active) { setList(list); setCells(cells); }
    }, (error) => { if (active) setStatus(String(error)); });
    return () => { active = false; };
  }, [project]);
  const change = async (skill: string, role: SkillRole, enabled: boolean | null) => {
    setSaving(true);
    setStatus('');
    try {
      await skillsApi.setAssignment(project, skill, role, enabled);
      setCells(await skillsApi.assignments(project));
      setStatus(enabled == null ? 'Heredando del ámbito global.' : 'Asignación guardada.');
    } catch (error) {
      setStatus(String(error));
    } finally {
      setSaving(false);
    }
  };
  return <>
    {project && <p className="mut2">Las celdas sin excepción heredan el ajuste global.</p>}
    {cells && <div className="skill-scroll"><table className="mx skill-matrix" aria-label="Asignación de skills por rol">
      <thead><tr><th scope="col">Skill</th>{ROLES.map(([id, name]) => <th key={id} scope="col">{name}</th>)}</tr></thead>
      <tbody>{list.map((skill) => <tr key={skill.name}>
        <th scope="row" title={skill.description}>{SKILL_NAMES[skill.name] ?? skill.name} <span className="mono skill-key">{skill.name}</span></th>
        {ROLES.map(([role, name]) => {
          const cell = cells.find((item) => item.skill === skill.name && item.role === role);
          return <td key={role}><span className="skill-controls">
            <button className={`skill-cell${cell?.enabled ? ' on' : ''}`} disabled={saving || !cell}
              aria-pressed={cell?.enabled ?? false} aria-label={`${skill.name} para ${name}`}
              title={cell?.inherited ? 'Hereda del ámbito global' : undefined}
              onClick={() => void change(skill.name, role, !cell?.enabled)} />
            {project && cell && !cell.inherited && <button className="skill-reset" disabled={saving}
              title="Heredar del ámbito global" aria-label={`Heredar ${skill.name} para ${name}`}
              onClick={() => void change(skill.name, role, null)}><Icon name="close" size={10} /></button>}
          </span></td>;
        })}
      </tr>)}</tbody>
    </table></div>}
    {status && <p className="skill-status mut2" role="status">{status}</p>}
    {cells && <div className="skill-insights">
      <RuleDuplicates project={rulesProject} />
      <section className="pane" aria-label="Catálogo efectivo">
        <div className="row">
          <Icon name="layers" size={14} /><b>Catálogo efectivo</b><span className="grow" />
          <label className="row">Rol <select className="in" aria-label="Rol del catálogo" value={catalogRole} onChange={(event) => setCatalogRole(event.currentTarget.value as SkillRole)}>
            {ROLES.map(([role, name]) => <option key={role} value={role}>{name}</option>)}
          </select></label>
        </div>
        <p className="mut2">Métodos que se inyectan para este rol en su siguiente turno, en Claude, Codex y Antigravity.</p>
        {cells.some((cell) => cell.enabled && cell.role === catalogRole) ? <ul>
          {cells.filter((cell) => cell.enabled && cell.role === catalogRole).map((cell) => <li key={cell.skill}><span className="mono">{cell.skill}</span></li>)}
        </ul> : <p className="mut2">Este rol no tiene métodos habilitados en este ámbito.</p>}
      </section>
    </div>}
  </>;
}

function RuleDuplicates({ project }: { project: string | null }) {
  const [status, setStatus] = useState<RuleStatus | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!project) return;
    let active = true;
    skillsApi.ruleStatus(project).then((next) => { if (active) setStatus(next); }, () => { if (active) setError(true); });
    return () => { active = false; };
  }, [project]);
  const text = !project ? 'Abre un proyecto para revisar su AGENTS.md.'
    : error ? 'La comprobación de AGENTS.md no está disponible.'
    : !status ? 'Comprobando AGENTS.md…'
    : !status.agentsFile ? 'Este proyecto aún no tiene AGENTS.md.'
    : status.copiedTrafficRule ? 'AGENTS.md repite las medidas de la norma del semáforo macOS de design-loop.'
    : status.linksTrafficReference ? 'AGENTS.md enlaza la norma del semáforo macOS de design-loop.'
    : 'La frase canónica de medidas vive en la referencia de design-loop.';
  return <section className="pane" aria-label="Duplicidades"><div className="row"><Icon name="warn" size={14} /><b>Duplicidades</b></div><p className="mut2">{text}</p></section>;
}

function Budget({ usage }: { usage: Parameters<typeof UsagePanel>[0] }) {
  const codex = useProviderQuota('codex', null, false), claude = useProviderQuota('claude', null), agy = useProviderQuota('agy', null);
  const [jv, setJv] = useState<JevStatus | null>(null);
  useEffect(() => { jev.status().then(setJv, () => setJv(null)); }, []);
  const q = (label: string, x: ReturnType<typeof useProviderQuota>) => x.windows.length ? x.windows.map((w) => (
    <div key={label + w.label} className="srow"><div><div className="t">Cuota de {label} · {w.label} {sc('g')}</div><div className="d">Informada por la CLI{w.resetsAt ? ` · se renueva ${new Date(w.resetsAt * 1000).toLocaleString('es-ES', { weekday: 'short', hour: '2-digit', minute: '2-digit' })}` : ''}</div></div><span className="mono">{Math.round(w.percent)}% usado</span></div>
  )) : <div className="srow"><div><div className="t">Cuota de {label}</div><div className="d">La CLI no ha informado todavía</div></div><span className="chip dash">desconocida</span></div>;
  return <>
    <h2 className="vt">Presupuestos</h2>
    <p className="lead">Solo se muestran cifras que el sistema conoce. Lo desconocido se indica como tal.</p>
    {q('Claude', claude)}{q('Codex', codex)}{q('Antigravity', agy)}
    <div className="srow"><div><div className="t">Jev {sc('g')}</div><div className="d">{jv ? `Modo ${jv.settings.mode === 'local' ? 'local' : jv.settings.mode === 'shadow' ? 'sombra' : 'activo'} · política ${jv.settings.policy === 'economy' ? 'económica' : jv.settings.policy === 'quality' ? 'calidad' : 'equilibrada'}` : 'Sin estado'}</div></div><span className="chip">en Modelos y herramientas</span></div>
    <div className="tr-settings-card" style={{ marginTop: 14 }}><UsagePanel {...usage} surface="settings" /></div>
  </>;
}

function Agents({ project, projectName, agentSessions }: { project: string | null; projectName: string | null; agentSessions: Session[] }) {
  const [roleBusy, setRoleBusy] = useState<number | null>(null);
  const [roles, setRoles] = useState<Record<number, SkillRole>>({});
  const [limit, setLimit] = useState<number | null>(null);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (project) taskApi.parallelLimit(project).then(setLimit, (e) => setError(String(e))); }, [project]);
  return <>
    <h2 className="vt">Agentes</h2>
    <p className="lead">El Project manager reparte tareas a sesiones de Codex o Claude, cada una con su rama y su worktree cuando trabaja aislada.</p>
    {project ? (
      <div className="srow"><div><div className="t">Tareas en paralelo {sc('p')}</div><div className="d">Cuántas tareas puede ejecutar a la vez el PM de {projectName}</div></div>
        <div className="row"><input className="in" type="number" min={1} max={8} value={limit ?? ''} style={{ width: 70 }} aria-label="Tareas en paralelo" onChange={(e) => { setSaved(false); setLimit(Number(e.currentTarget.value)); }} />
          <button className="btn sm" disabled={limit == null || limit < 1} onClick={() => taskApi.parallelLimit(project, limit).then((v) => { setLimit(v); setSaved(true); }, (e) => setError(String(e)))}>Guardar</button>{saved && <span className="chip mint">guardado</span>}</div></div>
    ) : <p className="mut2">Abre un proyecto para ajustar sus agentes.</p>}
    <div className="srow"><div><div className="t">Modelo y esfuerzo {sc('s')}</div><div className="d">Se eligen en el selector de cada conversación y en Studio para las sesiones de diseño</div></div><span className="chip">en cada sesión</span></div>
    {project && agentSessions.filter((item) => item.project === project).map((session) =>
      <div className="srow" key={session.id}>
        <div><div className="t">{session.name} {sc('s')}</div><div className="d">Rol de skills para esta conversación</div></div>
        <select className="in" aria-label={`Rol de ${session.name}`} value={roles[session.id] ?? session.skillRole ?? 'senior'} disabled={roleBusy != null}
          onChange={async (event) => {
            const role = event.currentTarget.value as SkillRole;
            setRoleBusy(session.id); setError(null);
            try {
              await skillsApi.setSessionRole(project, session.id, role);
              setRoles((current) => ({ ...current, [session.id]: role }));
            } catch (error) { setError(String(error)); }
            finally { setRoleBusy(null); }
          }}>
          {ROLES.filter(([id]) => id !== 'pm').map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </div>)}
    {error && <p className="mut2" role="status">{error}</p>}
  </>;
}

function ComposerSec() {
  const saved = useComposerSettings();
  const [draft, setDraft] = useState<ComposerSettings | null>(null);
  const [usage, setUsage] = useState<ComposerUsage | null>(null);
  const [jv, setJv] = useState<JevStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  useEffect(() => {
    composerApi.usage().then(setUsage, () => setUsage(null));
    jev.status().then(setJv, () => setJv(null));
  }, []);
  const value = draft ?? saved;
  if (!value) return <><h2 className="vt">Compositor inteligente</h2><p className="mut2">Cargando…</p></>;
  const save = (next: ComposerSettings) => {
    setDraft(next); setError(null); setDone(false);
    composerApi.configure(next).then((stored) => { setComposerSettings(stored); setDraft(null); setDone(true); }, (e) => setError(String(e)));
  };
  const seg = (label: string, on: boolean, change: (v: boolean) => void, disabled = false, labels: [string, string] = ['Activado', 'Desactivado']) => (
    <div className="seg" role="radiogroup" aria-label={label}>
      {([[true, labels[0]], [false, labels[1]]] as [boolean, string][]).map(([v, l]) => <button key={l} className={on === v ? 'on' : ''} role="radio" aria-checked={on === v} disabled={disabled} onClick={() => on !== v && change(v)}>{l}</button>)}
    </div>
  );
  const off = !value.enabled;
  const jevReady = !!jv && jv.settings.mode !== 'local';
  return <>
    <h2 className="vt">Compositor inteligente</h2>
    <p className="lead">Propone el siguiente mensaje en gris dentro del compositor (Tab acepta, Escape descarta) y puede mejorar un prompt escrito. Nunca envía nada ni sustituye un borrador. Aceptar una sugerencia no autoriza push, merge, publicación ni permisos.</p>
    <div className="srow"><div><div className="t">Compositor inteligente {sc('g')}</div><div className="d">Desactivado, el compositor funciona exactamente como antes</div></div>{seg('Compositor inteligente', value.enabled, (v) => save({ ...value, enabled: v }))}</div>
    <div className="srow"><div><div className="t">Sugerencias automáticas {sc('g')}</div><div className="d">Al terminar cada respuesta, según el plan, las auditorías, el CI, los bloqueos y los cambios del proyecto</div></div>{seg('Sugerencias automáticas', value.suggestions, (v) => save({ ...value, suggestions: v }), off)}</div>
    <div className="srow"><div><div className="t">Retomar conversaciones {sc('g')}</div><div className="d">Sugerir cómo continuar al abrir una conversación anterior</div></div>{seg('Retomar conversaciones', value.resume, (v) => save({ ...value, resume: v }), off || !value.suggestions)}</div>
    <div className="srow"><div><div className="t">Generación {sc('g')}</div><div className="d">Solo local: reglas sobre el estado de Flow y Entrega, sin llamadas a modelos. Con IA: un modelo ligero redacta cuando hace falta y permite mejorar prompts</div></div>{seg('Generación', value.ai, (v) => save({ ...value, ai: v }), off, ['Con IA', 'Solo local'])}</div>
    <div className="srow"><div><div className="t">Clasificar con Jev {sc('g')}</div><div className="d">{jevReady ? 'Envía a TypeSafe solo señales categóricas (sin texto, rutas ni código) con tu credencial personal' : 'Requiere activar Jev en Modelos y herramientas'}</div></div>{seg('Clasificar con Jev', value.jev, (v) => save({ ...value, jev: v }), off || (!jevReady && !value.jev))}</div>
    <div className="srow"><div><div className="t">Proveedor y modelo {sc('g')}</div><div className="d">Automático usa Codex si ya está en marcha y si no Claude (Haiku). Antigravity no ofrece aún turnos efímeros sin sesión visible</div></div>
      <div className="row">
        <select className="in" aria-label="Proveedor del compositor" value={value.provider} disabled={off || !value.ai} onChange={(e) => save({ ...value, provider: e.currentTarget.value as ComposerSettings['provider'] })}>
          <option value="auto">Automático</option><option value="claude">Claude</option><option value="codex">Codex</option>
        </select>
        <input className="in" style={{ width: 150 }} aria-label="Modelo del compositor" placeholder={value.provider === 'codex' ? 'mini del catálogo' : 'haiku'} disabled={off || !value.ai || value.provider === 'auto'}
          value={value.model ?? ''} onChange={(e) => setDraft({ ...value, model: e.currentTarget.value || null })} onBlur={() => draft && save(value)} />
      </div></div>
    <div className="srow"><div><div className="t">Límite diario {sc('g')}</div><div className="d">Llamadas a modelos por día para sugerencias y mejoras. Al alcanzarlo solo quedan las reglas locales</div></div>
      <input className="in" type="number" min={1} max={200} style={{ width: 70 }} aria-label="Límite diario del compositor" disabled={off} value={value.dailyLimit}
        onChange={(e) => setDraft({ ...value, dailyLimit: Number(e.currentTarget.value) })} onBlur={() => draft && save(value)} /></div>
    <div className="srow"><div><div className="t">Consumo de hoy {sc('g')}</div><div className="d">Contado aparte de las sesiones principales{usage?.providers.length ? ` · ${usage.providers.map(([p, n]) => `${p} ${n}`).join(' · ')}` : ''}</div></div>
      <span className="mono">{usage ? `${usage.calls}/${usage.limit} llamadas · ${usage.inputTokens + usage.outputTokens} tokens${usage.costUsd != null ? ` · ${usage.costUsd.toFixed(4)} USD` : ''} · ${usage.local} locales` : 'desconocido'}</span></div>
    {error && <p className="mut2" role="alert">{error}</p>}
    {done && <p className="mut2" role="status">Guardado.</p>}
  </>;
}

function Look() {
  const m = useMotion();
  const { light } = useUi();
  const ST: [string, string, string][] = [['idle', 'Reposo', 'Sin movimiento. El campo se queda quieto y el bucle se detiene.'], ['thinking', 'Razonamiento', 'Respiración profunda; la luz se difunde despacio.'], ['working', 'Ejecución', 'Halo que gira y energía que fluye hacia la tarea.'], ['waiting', 'Espera de permiso', 'Doble latido ámbar, focalizado en quien espera.'], ['blocked', 'Bloqueo', 'Quieto, contorno discontinuo.'], ['done', 'Finalización', 'Onda de resolución y reposo estable.']];
  return <>
    <h2 className="vt">Movimiento y apariencia</h2>
    <p className="lead">El movimiento siempre comunica un estado real. Puedes reducirlo sin perder información: el estado se sigue leyendo por forma y color.</p>
    <div className="srow ap-row"><div><div className="t">Interfaz</div><div className="d">Trama es la estable. Contraluz es experimental. El cambio no reinicia la aplicación ni detiene agentes, terminales o tareas, y no depende del tema.</div></div>
      <AppearancePicker /></div>
    <div className="srow"><div><div className="t">Movimiento {sc('g')}</div><div className="d">{m.systemReduced ? 'El sistema pide movimiento reducido: se respeta siempre.' : 'Completo, sin ambiente (estados animados, fondo quieto) o reducido.'}</div></div>
      <div className="seg" role="radiogroup" aria-label="Movimiento">{([['completo', 'Completo'], ['sin-ambiente', 'Sin ambiente'], ['reducido', 'Reducido']] as [Motion, string][]).map(([id, l]) => <button key={id} className={m.motion === id ? 'on' : ''} role="radio" aria-checked={m.motion === id} onClick={() => setMotion(id)}>{l}</button>)}</div></div>
    <div className="motiongrid">{ST.map(([st, t, d]) => (
      <div key={st} className="mstate"><div className="mdemo"><span className={`ag st-${st}`} style={{ '--h': '#b09cff', '--s': '26px' } as CSSProperties}><i /></span><svg width="70" height="26" aria-hidden="true"><path className={`ge ${st === 'working' ? 'e-exec' : st === 'blocked' ? 'e-block' : st === 'done' ? 'e-done' : st === 'waiting' ? 'e-wait' : 'e-dep'} lg`} d="M2 13H68" style={st === 'working' ? { stroke: '#b09cff' } : undefined} /></svg></div><b>{t}</b><p>{d}</p></div>
    ))}</div>
    <div className="srow"><div><div className="t">Intensidad del campo ambiental {sc('g')}</div><div className="d">Luz de actividad tras el vidrio</div></div><input type="range" min={0} max={1.6} step={0.1} value={m.intensity} onChange={(e) => setFieldIntensity(Number(e.currentTarget.value))} aria-label="Intensidad del campo" disabled={m.motion !== 'completo' || m.systemReduced} /></div>
    <div className="srow"><div><div className="t">Tema {sc('g')}</div><div className="d">Oscuro o claro ({shortcut('⌘⇧L')})</div></div>
      <div className="seg" role="radiogroup" aria-label="Tema">{[['oscuro', 'Oscuro'], ['claro', 'Claro']].map(([id, l]) => <button key={id} className={(light ? 'claro' : 'oscuro') === id ? 'on' : ''} role="radio" aria-checked={(light ? 'claro' : 'oscuro') === id} onClick={() => setLightTheme(id === 'claro')}>{l}</button>)}</div></div>
    <div className="srow"><div><div className="t">Tipografía</div><div className="d">Libre Caslon Condensed en títulos y encabezados · Bricolage Grotesque en la interfaz (13 px base, 14 px lectura) · JetBrains Mono en las vistas de Trama · Iosevka en el editor y el terminal</div></div><span className="mono">Caslon · Bricolage · Mono</span></div>
  </>;
}
