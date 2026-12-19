import { useEffect, useRef, useState, type ReactNode } from 'react';

/**
 * Menu « ⚙ Réglages » de la barre du haut, en partie. Son contenu reste monté même fermé
 * (le lecteur de musique y garde son état) : il est seulement masqué.
 */
export function GameSettings({ children }: { children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    // Phase de capture : le clic ferme le menu même si l'élément visé arrête la propagation.
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('keydown', escape);
    return () => {
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('keydown', escape);
    };
  }, [open]);

  return (
    <div className="game-settings" ref={root}>
      <button className={open ? 'on' : undefined} onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        ⚙ Réglages
      </button>
      <div className="settings-menu" hidden={!open}>
        {children(() => setOpen(false))}
      </div>
    </div>
  );
}
