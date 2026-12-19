// Point d'entrée de l'automatisation des règles (étapes 3 et 4 de la feuille de route).
//
// Aujourd'hui : mode bac à sable, toute action est acceptée.
// Plus tard :
//   - validateAction refusera les actions illégales (phase, coût, limite de 5 Personnages…)
//   - deriveActions déclenchera les actions automatiques (Refresh, pioche, +2 DON!!,
//     effets de cartes scriptées).

import type { GameAction } from '../game/actions';
import type { GameState, PlayerId } from '../game/types';

export type RulesMode = 'sandbox' | 'assisted';

export type Validation = { ok: true } | { ok: false; reason: string };

export function validateAction(
  _state: GameState,
  _actor: PlayerId,
  _action: GameAction,
  mode: RulesMode,
): Validation {
  if (mode === 'sandbox') return { ok: true };
  // TODO : règles de structure (phases, DON!!, combat, Vie).
  return { ok: true };
}

/** Actions déclenchées automatiquement après une action. Vide en mode bac à sable. */
export function deriveActions(_state: GameState, _action: GameAction, _mode: RulesMode): GameAction[] {
  return [];
}
