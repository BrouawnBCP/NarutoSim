// Fait jouer l'IA (toujours p2) : une action après l'autre, au rythme choisi.
// Le niveau Difficile réfléchit dans un fil à part (./hard.worker.ts) pour ne pas figer la page.

import { useEffect, useState } from 'react';
import type { GameAction } from '../legacy-op/game/actions';
import type { GameState } from '../legacy-op/game/types';
import { chooseAction, hasChoice, type AiLevel } from './player';
import { thinkHard } from './thinker';

export type AiSpeed = 'slow' | 'normal' | 'fast';

export const AI_SPEEDS: readonly { id: AiSpeed; label: string; delay: number }[] = [
  { id: 'slow', label: 'IA lente', delay: 2200 },
  { id: 'normal', label: 'IA normale', delay: 1100 },
  { id: 'fast', label: 'IA rapide', delay: 400 },
];

/** Niveaux proposés ; `player` : nom de l'adversaire à la table. */
export const AI_LEVELS: readonly { id: AiLevel; label: string; player: string; hint: string }[] = [
  {
    id: 'easy',
    label: 'Facile',
    player: 'IA (Facile)',
    hint: "Niveau Facile. L'IA utilise les effets de ses cartes, avec des choix simples.",
  },
  {
    id: 'medium',
    label: 'Moyen',
    player: 'IA (Moyen)',
    hint: "Niveau Moyen. L'IA choisit ses cibles, répartit ses DON!! et garde ses Contres pour les moments utiles.",
  },
  {
    id: 'hard',
    label: 'Difficile',
    player: 'IA (Difficile)',
    hint: "Niveau Difficile. Avant de jouer, l'IA simule la suite de la partie en imaginant les cartes cachées. Elle réfléchit un peu plus longtemps.",
  },
];

const LEVEL_KEY = 'opsimu.aiLevel';

/** Le dernier niveau choisi, retenu dans le navigateur. */
export function useAiLevel(): [AiLevel, (level: AiLevel) => void] {
  const [level, setLevel] = useState<AiLevel>(() => {
    try {
      const raw = localStorage.getItem(LEVEL_KEY);
      return AI_LEVELS.find((l) => l.id === raw)?.id ?? 'easy';
    } catch {
      return 'easy';
    }
  });
  return [
    level,
    (next) => {
      setLevel(next);
      try {
        localStorage.setItem(LEVEL_KEY, next);
      } catch {
        // Stockage interdit : le niveau n'est pas retenu.
      }
    },
  ];
}

/** Le gagnant des dés ne choisit qu'une fois les dés montrés à l'écran. */
const DICE_MS = 4500;

const SPEED_KEY = 'opsimu.aiSpeed';

function savedSpeed(): AiSpeed {
  try {
    const raw = localStorage.getItem(SPEED_KEY);
    return AI_SPEEDS.find((s) => s.id === raw)?.id ?? 'normal';
  } catch {
    return 'normal';
  }
}

export function useAiSpeed(): [AiSpeed, (speed: AiSpeed) => void] {
  const [speed, setSpeed] = useState(savedSpeed);
  return [
    speed,
    (next) => {
      setSpeed(next);
      try {
        localStorage.setItem(SPEED_KEY, next);
      } catch {
        // Stockage interdit : le rythme n'est pas retenu.
      }
    },
  ];
}

export function useAiOpponent(
  active: boolean,
  state: GameState,
  level: AiLevel,
  speed: AiSpeed,
  apply: (action: GameAction) => void,
): void {
  useEffect(() => {
    if (!active) return;
    const thinking = level === 'hard';
    const quick = thinking ? null : chooseAction(state, 'p2', level);
    if (thinking ? !hasChoice(state, 'p2', level) : !quick) return;
    const pause = AI_SPEEDS.find((s) => s.id === speed)!.delay;
    const started = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Le temps de réflexion compte dans l'attente avant de jouer.
    const play = (action: GameAction) => {
      const delay = action.type === 'chooseFirst' ? DICE_MS : pause;
      // Un minuteur (et non requestAnimationFrame) : l'IA joue aussi quand l'onglet est caché.
      timer = setTimeout(() => apply('at' in action ? { ...action, at: Date.now() } : action), Math.max(0, delay - (Date.now() - started)));
    };
    const cancel = quick ? (play(quick), undefined) : thinkHard(state, play);
    return () => {
      cancel?.();
      clearTimeout(timer);
    };
  }, [active, state, level, speed, apply]);
}
