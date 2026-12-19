// Ambiance de la partie, déduite du changement d'état (purement visuel, ne touche pas à l'état) :
// - début de tour : bandeau « Tour N » dans la charte Horizon (panneau aux coins coupés, filet doré) ;
// - Leader qui perd de la Vie : il encaisse d'autant plus fort qu'il lui en reste peu (rouge, battement
//   à la dernière) ; qui en gagne : onde lagon.
// Le ralenti de victoire / défaite est dans useCombatFx (il fait corps avec l'animation du dernier coup).

import { useLayoutEffect, useRef } from 'react';
import type { GameState, PlayerId } from '../legacy-op/game/types';
import { fx } from './useCombatFx';

const TURN_LIFE = 1500;
const MAX_LIFE_STEP = 3;

function reduced(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function useAmbiance(state: GameState, me: PlayerId) {
  const prev = useRef<GameState | null>(null);

  useLayoutEffect(() => {
    const before = prev.current;
    prev.current = state;
    if (!before || reduced() || state.seq <= before.seq || state.gameOver) return;
    turnBanner(before, state, me);
    leaderReactions(before, state);
  }, [state, me]);
}

/** Nouveau tour (hors mise en place, annulation ou rembobinage). */
function turnBanner(before: GameState, state: GameState, me: PlayerId) {
  if (state.turn.phase === 'setup' || state.turn.number <= before.turn.number) return;
  const mine = state.turn.activePlayer === me;
  const el = document.createElement('div');
  el.className = `fx-turn ${mine ? 'mine' : 'theirs'}`;
  el.setAttribute('aria-hidden', 'true');
  el.innerHTML =
    '<span class="fx-turn-line"></span>' +
    '<div class="fx-turn-panel"><div class="fx-turn-in">' +
    `<small>Tour</small><b>${state.turn.number}</b><span>${mine ? 'Votre tour' : 'Tour adverse'}</span>` +
    '</div></div>';
  document.body.appendChild(el);
  window.setTimeout(() => el.remove(), TURN_LIFE);
}

function leaderReactions(before: GameState, state: GameState) {
  if (before.turn.phase === 'setup') return;
  for (const p of ['p1', 'p2'] as PlayerId[]) {
    const was = before.players[p].zones.life.length;
    const now = state.players[p].zones.life.length;
    if (was === now || Math.abs(was - now) > MAX_LIFE_STEP) continue;
    const uid = state.players[p].zones.leader[0];
    if (!uid) continue;
    // Après le combat : la carte de Vie vole d'abord, le Leader encaisse ensuite.
    const wait = Math.max(0, fx.holdUntil - performance.now()) + 220;
    window.setTimeout(() => (now < was ? hurt(uid, now) : heal(uid)), wait);
  }
}

function leaderBox(uid: string): { slot: HTMLElement; rect: DOMRect } | null {
  const slot = document.querySelector<HTMLElement>(`[data-uid="${uid}"]`);
  const rect = slot?.querySelector('.card')?.getBoundingClientRect();
  return slot && rect && rect.width > 0 ? { slot, rect } : null;
}

function halo(rect: DOMRect, cls: string, life: number) {
  const el = document.createElement('div');
  el.className = cls;
  el.setAttribute('aria-hidden', 'true');
  el.style.cssText = `left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px;`;
  document.body.appendChild(el);
  window.setTimeout(() => el.remove(), life);
}

/** Le Leader encaisse : secousse et rougeur d'autant plus fortes qu'il reste peu de Vie ; à 1, il bat comme un cœur. */
function hurt(uid: string, left: number) {
  const box = leaderBox(uid);
  if (!box) return;
  const amp = left >= 3 ? 4 : left === 2 ? 7 : 10;
  const tilt = left >= 3 ? 0 : left === 2 ? 1.5 : 2.5;
  box.slot.animate(
    [
      { translate: '0px 0px', rotate: '0deg', offset: 0 },
      { translate: `${-amp}px 2px`, rotate: `${-tilt}deg`, offset: 0.16 },
      { translate: `${amp}px -2px`, rotate: `${tilt}deg`, offset: 0.38 },
      { translate: `${-amp * 0.5}px 1px`, rotate: `${-tilt * 0.5}deg`, offset: 0.62 },
      { translate: '0px 0px', rotate: '0deg', offset: 1 },
    ],
    { duration: 440, easing: 'ease-out' },
  );
  halo(box.rect, `fx-leader-hurt ${left >= 3 ? 'l3' : left === 2 ? 'l2' : 'l1'}`, left === 1 ? 1700 : 900);
}

/** Vie regagnée : une onde lagon passe sur le Leader. */
function heal(uid: string) {
  const box = leaderBox(uid);
  if (box) halo(box.rect, 'fx-leader-heal', 900);
}
