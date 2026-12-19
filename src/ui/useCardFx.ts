// Petits effets de cartes, déduits du changement d'état (purement visuels, ne touchent pas à l'état) :
// - pose d'un Personnage : rebond à l'atterrissage ;
// - effet qui vise une carte : trait lumineux de la carte source vers chaque cible (même style que la
//   flèche de combat, voir `.battle-arrow` dans horizon.css).

import { useLayoutEffect, useRef } from 'react';
import { DON_CARD_ID, type GameState } from '../legacy-op/game/types';
import { locations } from './useCardFlights';

const FIELD = ['characters', 'leader', 'stage'];
const LINK_LIFE = 900;
const MAX_TARGETS = 4;

interface Before {
  state: GameState;
  loc: Map<string, string>;
  /** Places des cartes pendant qu'un effet est en attente : les cibles peuvent avoir quitté le terrain après. */
  rects: Map<string, DOMRect> | null;
}

function slotRects(): Map<string, DOMRect> {
  const out = new Map<string, DOMRect>();
  document.querySelectorAll<HTMLElement>('[data-uid]').forEach((slot) => {
    const r = (slot.querySelector('.card') ?? slot).getBoundingClientRect();
    if (r.width > 0) out.set(slot.dataset.uid!, r);
  });
  return out;
}

export function useCardFx(state: GameState) {
  const prev = useRef<Before | null>(null);

  useLayoutEffect(() => {
    const loc = locations(state);
    const before = prev.current;
    if (before && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      landings(loc, before);
      targetLinks(state, loc, before);
    }
    prev.current = { state, loc, rects: state.pending[0]?.kind === 'effect' ? slotRects() : null };
  }, [state]);
}

/** Personnage qui arrive sur le terrain (joué, ou revenu d'ailleurs) : il rebondit à l'atterrissage. */
function landings(loc: Map<string, string>, before: Before) {
  const arrived: string[] = [];
  for (const [uid, to] of loc) {
    const from = before.loc.get(uid);
    if (from && from !== to && to.endsWith(':characters') && !from.endsWith(':characters')) arrived.push(uid);
  }
  if (arrived.length === 0 || arrived.length > 4) return;
  for (const uid of arrived) {
    const slot = document.querySelector<HTMLElement>(`[data-uid="${uid}"]`);
    const r = slot?.querySelector('.card')?.getBoundingClientRect();
    if (!slot || !r || r.width === 0) continue;
    // La carte se pose (animation CSS de 0,38 s) : le rebond et l'onde partent à l'impact.
    slot.animate(
      [
        { scale: '1 1', transformOrigin: '50% 100%', offset: 0 },
        { scale: '1.06 0.92', transformOrigin: '50% 100%', offset: 0.3 },
        { scale: '0.985 1.025', transformOrigin: '50% 100%', offset: 0.62 },
        { scale: '1 1', transformOrigin: '50% 100%', offset: 1 },
      ],
      { duration: 420, delay: 300, easing: 'ease-out' },
    );
  }
}

/** Un effet en cours a touché des cartes (déplacées, épuisées, puissance, statut…) : un trait les relie à sa source. */
function targetLinks(state: GameState, loc: Map<string, string>, before: Before) {
  const by = before.state.pending[0];
  if (!by || by.kind !== 'effect' || !before.rects) return;
  const zoneOf = (m: Map<string, string>, uid: string) => m.get(uid)?.split(':')[1] ?? '';
  const hit: string[] = [];
  for (const [uid, card] of Object.entries(state.cards)) {
    const old = before.state.cards[uid];
    if (!old || uid === by.uid || card.cardId === DON_CARD_ID) continue;
    const onField = FIELD.includes(zoneOf(before.loc, uid)) || FIELD.includes(zoneOf(loc, uid));
    if (!onField) continue;
    const changed =
      before.loc.get(uid) !== loc.get(uid) ||
      old.rested !== card.rested ||
      old.powerModifier !== card.powerModifier ||
      (old.powerMods?.length ?? 0) !== (card.powerMods?.length ?? 0) ||
      (old.costMods?.length ?? 0) !== (card.costMods?.length ?? 0) ||
      (old.gainedKeywords?.length ?? 0) !== (card.gainedKeywords?.length ?? 0) ||
      Object.keys(old.statusUntil ?? {}).length !== Object.keys(card.statusUntil ?? {}).length;
    if (changed) hit.push(uid);
  }
  // Aucune cible, ou effet de masse : pas de trait (il ne montrerait plus rien).
  if (hit.length === 0 || hit.length > MAX_TARGETS) return;
  const now = slotRects();
  const src = before.rects.get(by.uid) ?? now.get(by.uid);
  if (!src) return;
  const pts = hit.flatMap((uid) => {
    const to = before.rects?.get(uid) ?? now.get(uid);
    return to ? [{ x1: src.left + src.width / 2, y1: src.top + src.height / 2, x2: to.left + to.width / 2, y2: to.top + to.height / 2 }] : [];
  });
  if (pts.length === 0) return;
  drawLinks(pts);
}

let linkSeq = 0;

function drawLinks(lines: { x1: number; y1: number; x2: number; y2: number }[]) {
  const holder = document.createElement('div');
  holder.innerHTML = `<svg class="battle-arrow target-link" aria-hidden="true">${lines
    .map(({ x1, y1, x2, y2 }) => {
      const id = `target-link-fill-${++linkSeq}`;
      // Même courbe que la flèche de combat (HorizonHud) ; la pointe est plus petite.
      const cx = (x1 + x2) / 2 - (y2 - y1) * 0.18;
      const cy = (y1 + y2) / 2 + (x2 - x1) * 0.18;
      const angle = Math.atan2(y2 - cy, x2 - cx);
      const back = (d: number, a = 0) => `${x2 - d * Math.cos(angle + a)} ${y2 - d * Math.sin(angle + a)}`;
      return (
        `<defs><linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}">` +
        '<stop offset="0" stop-color="#ffb347" stop-opacity="0.1"/><stop offset="1" stop-color="#ff3d1f"/></linearGradient></defs>' +
        `<path class="battle-arrow-line" style="stroke:url(#${id})" d="M${x1} ${y1}Q${cx} ${cy} ${back(22)}"/>` +
        `<path class="battle-arrow-head" d="M${back(2)}L${back(28, 0.5)}L${back(28, -0.5)}Z"/>`
      );
    })
    .join('')}</svg>`;
  const svg = holder.firstElementChild as SVGElement;
  document.body.appendChild(svg);
  window.setTimeout(() => svg.remove(), LINK_LIFE);
}
