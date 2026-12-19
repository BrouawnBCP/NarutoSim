// Le plan de jeu actif pendant que la conduite Difficile réfléchit (voir ./plans.ts). Les niveaux Facile
// et Moyen n'en posent jamais : ./medium.ts et ./effects.ts gardent alors leurs choix habituels.

import type { GameState, Pending, PlayerId } from '../legacy-op/game/types';
import type { EffectStep } from '../legacy-op/rules/cardRules';
import type { StepMove } from '../legacy-op/rules/stepChoices';

export type EffectPending = Extract<Pending, { kind: 'effect' }>;

/** Ce qu'un plan peut changer ; tout ce qu'il laisse de côté suit la conduite commune. */
export interface DeckPlan {
  /** Réglages de ./hardPolicy.ts propres au deck, selon la position. */
  style?(state: GameState, me: PlayerId): PlanStyle;
  /** Main de départ à garder (rien : le jugement commun). */
  mulligan?(state: GameState, me: PlayerId): boolean | undefined;
  /** Prix d'une carte gardée en main : on défausse et on contre avec les moins chères. */
  hold?(state: GameState, me: PlayerId, uid: string, base: number): number;
  /** Valeur d'un de ses Personnages en jeu. */
  board?(state: GameState, me: PlayerId, uid: string, base: number): number;
  /** Part de cette valeur qu'il vaut de dépenser pour le défendre (1 : comme les autres). */
  protect?(state: GameState, me: PlayerId, uid: string): number;
  /** Valeur de poser cette carte ; `late` la repousse après les attaques. */
  play?(state: GameState, me: PlayerId, uid: string, value: number): { value: number; late?: boolean };
  /** Carte à ne pas poser maintenant, même à l'essai. */
  forbid?(state: GameState, me: PlayerId, uid: string): boolean;
  /** Faux : cet [Activate: Main] attend ou ne sert pas. */
  activate?(state: GameState, me: PlayerId, uid: string): boolean;
  /** Effet facultatif qui ne vaut pas son prix. */
  skip?(state: GameState, me: PlayerId, effect: EffectPending): boolean;
  /** Les cartes proposées par une étape d'effet, de la préférée à la moins intéressante. */
  rank?(state: GameState, me: PlayerId, step: EffectStep, pool: string[], effect: EffectPending): string[];
  /** Les réponses d'une étape « au choix » (mots-clés), la préférée d'abord. */
  moves?(state: GameState, me: PlayerId, picked: string[], moves: StepMove[]): StepMove[];
}

export interface PlanStyle {
  /** Facteurs appliqués à la valeur d'une attaque sur le Leader et à celle d'une Vie à défendre. */
  leader?: number;
  life?: number;
  character?: number;
}

let current: { plan: DeckPlan; me: PlayerId } | null = null;

/** Le plan de `owner` s'il est celui qui réfléchit. */
export function activePlan(owner?: PlayerId): DeckPlan | null {
  return current && (!owner || current.me === owner) ? current.plan : null;
}

export function withPlan<T>(plan: DeckPlan | null, me: PlayerId, run: () => T): T {
  const previous = current;
  current = plan ? { plan, me } : null;
  try {
    return run();
  } finally {
    current = previous;
  }
}
