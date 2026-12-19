// Écoute du clavier et de la souris en partie. La plupart des raccourcis « cliquent » le bouton
// marqué `data-shortcut="…"` : ils suivent ainsi exactement les mêmes règles qu'à la souris.

import { useEffect, useRef } from 'react';
import { actionFor, keyBinding, mouseBinding, useShortcuts } from './shortcuts';

/** Actions sans bouton visible à l'écran, faites par l'appelant. */
export type ShortcutHandlers = Record<string, () => boolean>;

/** Boutons rangés dans le menu Réglages (fermé) : cliquables même cachés. */
const HIDDEN_OK = ['fullscreen', 'music'];

/** Clique le dernier bouton affiché portant ce nom (le dernier de la page est celui du dessus). */
export function clickShortcut(name: string): boolean {
  const all = [...document.querySelectorAll<HTMLButtonElement>(`[data-shortcut~="${name}"]`)];
  const target = all.filter((el) => !el.disabled && (HIDDEN_OK.includes(name) || el.getClientRects().length > 0)).pop();
  target?.click();
  return !!target;
}

export function useGameShortcuts(active: boolean, handlers: ShortcutHandlers): void {
  const prefs = useShortcuts();
  // Valeurs à jour par référence : l'écouteur n'est posé qu'une fois.
  const latest = useRef({ prefs, handlers });
  latest.current = { prefs, handlers };

  useEffect(() => {
    if (!active) return;
    /** Jamais avec une fenêtre ouverte (confirmation, rapport de bug…). */
    const blocked = () => !!document.querySelector('dialog[open], .reconnect-overlay');
    const run = (action: string): boolean => latest.current.handlers[action]?.() ?? clickShortcut(action);

    const onKey = (e: KeyboardEvent) => {
      // Jamais pendant une saisie (chat, recherche…).
      const el = (e.target as HTMLElement | null) ?? document.activeElement;
      if (el instanceof HTMLElement && (el.isContentEditable || el.closest('input, textarea, select, dialog, [contenteditable]'))) return;
      if (blocked() || e.repeat) return;
      const binding = keyBinding(e);
      const action = binding && actionFor(latest.current.prefs, binding);
      if (!action) return;
      // Navigation au clavier : Entrée garde son effet sur le bouton qui a le focus visible.
      if (binding === 'Enter' && el instanceof HTMLElement && el.matches('button:focus-visible')) return;
      // Échap ferme d'abord le menu du clic droit ou des réglages (ils ont leur propre écoute).
      if (binding === 'Escape' && document.querySelector('.context-menu, .settings-menu:not([hidden])')) return;
      // Espace ne doit ni faire défiler ni actionner le bouton qui a le focus.
      if (run(action) || binding === 'Space') e.preventDefault();
    };

    const bound = (e: MouseEvent) => {
      const binding = mouseBinding(e);
      const action = binding && actionFor(latest.current.prefs, binding);
      return action && !blocked() ? action : null;
    };
    const onMouseDown = (e: MouseEvent) => {
      const action = bound(e);
      if (!action) return;
      e.preventDefault();
      run(action);
    };
    // Boutons latéraux : sans cela, le navigateur reviendrait à la page précédente.
    const swallow = (e: MouseEvent) => {
      if (bound(e)) e.preventDefault();
    };

    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onMouseDown, true);
    window.addEventListener('mouseup', swallow, true);
    window.addEventListener('auxclick', swallow, true);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onMouseDown, true);
      window.removeEventListener('mouseup', swallow, true);
      window.removeEventListener('auxclick', swallow, true);
    };
  }, [active]);
}
