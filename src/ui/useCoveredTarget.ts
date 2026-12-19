// Tutoriel : la carte à toucher est sous la fenêtre d'effet (surtout sur téléphone) : montrer
// « Réduire », puis, la cible choisie, la pastille qui rouvre la fenêtre.

import { useEffect, useState } from 'react';

export type Detour = 'reduce' | 'reopen' | null;

const BAR = '.tutorial .effect-bar';

export const DETOUR_CSS: Record<Exclude<Detour, null>, string> = {
  reduce: `${BAR} .effect-toggles .link:last-child`,
  reopen: '.tutorial .opponent-effect-mini.own-effect',
};

function detourFor(selector: string): Detour {
  const bar = document.querySelector<HTMLElement>(BAR);
  if (!bar) return null;
  // Fenêtre réduite : la rouvrir une fois la cible choisie ou l'effet prêt à être terminé.
  if (bar.hidden) return document.querySelector(`.tutorial .card[data-target='picked'], ${BAR}[data-tuto-ready]`) ? 'reopen' : null;
  // Effet appliqué : il ne reste qu'à le terminer, dans la fenêtre.
  if (bar.dataset.tutoReady) return null;
  const cover = bar.getBoundingClientRect();
  const covered = [...document.querySelectorAll(selector)].some((el) => {
    if (!el.matches('.card')) return false;
    const box = el.getBoundingClientRect();
    const x = box.left + box.width / 2;
    const y = box.top + box.height / 2;
    return x > cover.left && x < cover.right && y > cover.top && y < cover.bottom;
  });
  return covered ? 'reduce' : null;
}

/** `selector` : ce que l'étape veut montrer (vide : rien). */
export function useCoveredTarget(selector: string): Detour {
  const [detour, setDetour] = useState<Detour>(null);
  useEffect(() => {
    if (!selector) return setDetour(null);
    const check = () => setDetour(detourFor(selector));
    check();
    const timer = window.setInterval(check, 200);
    return () => window.clearInterval(timer);
  }, [selector]);
  return selector ? detour : null;
}
