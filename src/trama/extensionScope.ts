export type ExtensionTab = 'catalogo' | 'matriz' | 'contexto' | 'registro';

/** Alcance real de cada vista de Extensiones (F19, D05). */
export const TAB_SCOPE: Record<ExtensionTab, 'global' | 'project'> = {
  catalogo: 'global', contexto: 'global', registro: 'global', matriz: 'project',
};

/**
 * Aviso que se muestra antes de actuar cuando el ámbito elegido es Proyecto pero la
 * vista solo admite acciones comunes a todos los proyectos. `null` si no hay discrepancia.
 */
export function extensionScopeNotice(tab: ExtensionTab, project: string | null): string | null {
  if (!project || TAB_SCOPE[tab] === 'project') return null;
  return 'Ámbito global: instalar, habilitar, desinstalar, aprobar permisos y el contexto afectan a todos los proyectos. Solo «Asignación por rol» se ajusta para este proyecto.';
}

/** Sufijo para las acciones globales cuando el usuario está en ámbito de proyecto. */
export const GLOBAL_ACTION_HINT = 'en todos los proyectos';
