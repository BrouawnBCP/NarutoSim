// Animation de fin de combat (remplace l'ancienne fenêtre de résultat), déduite du changement d'état :
// l'attaquant s'élance sur sa cible, puis soit une entaille s'ouvre sur la carte touchée (victoire de
// l'attaquant), soit un bouclier apparaît sur la carte qui a bien défendu. Les cartes qui quittent le
// terrain à ce moment (K.O., Vie perdue) attendent la fin de l'impact (`fx.holdUntil`, lu par
// useCardFlights). Purement visuel : ne touche pas à l'état.

import { useLayoutEffect, useRef } from 'react';
import type { GameState } from '../legacy-op/game/types';

/** Les vols de cartes déclenchés par le combat attendent cette date (performance.now()). */
export const fx = { holdUntil: 0, /** L'écran de fin attend cette date (ralenti du dernier coup). */ outroUntil: 0 };

const LUNGE = 760;
const IMPACT = 0.5; // part de l'élan où la carte touche
const HOLD_FLIGHTS = LUNGE * IMPACT + 330;

function slotOf(uid: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-uid="${uid}"]`);
}

function rectOf(uid: string): DOMRect | null {
  const el = slotOf(uid)?.querySelector<HTMLElement>('.card');
  const r = el?.getBoundingClientRect();
  return r && r.width > 0 ? r : null;
}

export function useCombatFx(state: GameState) {
  const rects = useRef(new Map<string, DOMRect>());
  const lastSeq = useRef<number | undefined>(state.lastBattle?.seq);

  useLayoutEffect(() => {
    const b = state.battle;
    // Pendant le combat, on retient où sont les deux cartes (la cible aura peut-être quitté le terrain après).
    if (b) {
      for (const uid of [b.attacker, b.target]) {
        const r = rectOf(uid);
        if (r) rects.current.set(uid, r);
      }
    }
    const lb = state.lastBattle;
    const isNew = lb !== undefined && lb.seq > (lastSeq.current ?? -1);
    lastSeq.current = lb?.seq ?? lastSeq.current;
    if (!lb || !isNew || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const a = rects.current.get(lb.attacker) ?? rectOf(lb.attacker);
    const t = rects.current.get(lb.target) ?? rectOf(lb.target);
    rects.current.clear();
    if (!a || !t) return;

    // Dernier coup de la partie (Leader à 0 de Vie) : ralenti et zoom progressif sur la carte qui encaisse.
    const final = !!state.gameOver && lb.attackerWins && state.players[state.cards[lb.target]?.owner ?? 'p1'].zones.leader.includes(lb.target);
    const slow = final ? SLOW : 1;
    fx.holdUntil = performance.now() + HOLD_FLIGHTS;
    lunge(lb.attacker, a, t, lb.attackerWins, slow);
    let hit = t;
    if (final) {
      hit = zoomIn(lb.target, t, LUNGE * IMPACT * slow);
      fx.outroUntil = performance.now() + OUTRO;
    }
    window.setTimeout(() => (lb.attackerWins ? slash(lb.target, hit, slow) : shield(t)), LUNGE * IMPACT * slow);
  }, [state]);
}

/** Ralenti du dernier coup : durée multipliée par SLOW, puis OUTRO ms avant l'écran de fin (lu par GameOverVersus). */
const SLOW = 3;
const OUTRO = 2600;
const ZOOM = 1.5;

/** Zoom progressif sur la carte qui va encaisser, un peu ramenée vers le centre ; rend sa place à l'impact. */
function zoomIn(uid: string, rect: DOMRect, duration: number): DOMRect {
  const slot = slotOf(uid);
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const tx = (window.innerWidth / 2 - cx) * 0.3;
  const ty = (window.innerHeight / 2 - cy) * 0.3;
  const z = slot?.style.zIndex ?? '';
  if (slot) {
    slot.style.zIndex = '49';
    slot.animate([{ translate: '0px 0px', scale: 1 }, { translate: `${tx}px ${ty}px`, scale: ZOOM }], { duration, easing: 'cubic-bezier(0.4, 0, 0.3, 1)', fill: 'forwards' });
    window.setTimeout(() => {
      slot.getAnimations().forEach((a) => a.cancel());
      slot.style.zIndex = z;
    }, OUTRO + 200);
  }
  // Tout le reste s'assombrit : un trou lumineux autour de la carte (pas de calque au-dessus d'elle).
  const dim = document.createElement('div');
  dim.className = 'fx-outro';
  dim.setAttribute('aria-hidden', 'true');
  dim.style.cssText = `--cx:${cx + tx}px;--cy:${cy + ty}px;--r:${(rect.height * ZOOM) / 2 + 30}px;`;
  document.body.appendChild(dim);
  window.setTimeout(() => dim.remove(), OUTRO + 200);
  const w = rect.width * ZOOM;
  const h = rect.height * ZOOM;
  return new DOMRect(cx + tx - w / 2, cy + ty - h / 2, w, h);
}

/** L'attaquant recule d'un cran, fonce sur la cible, marque une pause à l'impact puis revient. */
function lunge(uid: string, from: DOMRect, to: DOMRect, wins: boolean, slow = 1) {
  const slot = slotOf(uid);
  if (!slot) return;
  const dx = to.left + to.width / 2 - (from.left + from.width / 2);
  const dy = to.top + to.height / 2 - (from.top + from.height / 2);
  const dist = Math.hypot(dx, dy) || 1;
  const ux = dx / dist;
  const uy = dy / dist;
  // S'arrête au contact (bord de la cible), sans la recouvrir tout à fait.
  const reach = Math.max(0, dist - (to.height + from.height) * 0.36);
  const mx = ux * reach;
  const my = uy * reach;
  const z = slot.style.zIndex;
  slot.style.zIndex = '50';
  const anim = slot.animate(
    [
      { translate: '0px 0px', rotate: '0deg', scale: 1, offset: 0 },
      { translate: `${-ux * 12}px ${-uy * 12}px`, rotate: '0deg', scale: 1.04, offset: 0.2, easing: 'cubic-bezier(0.55, 0, 1, 0.45)' },
      { translate: `${mx}px ${my}px`, rotate: '0deg', scale: 1.14, offset: IMPACT },
      { translate: `${mx}px ${my}px`, rotate: wins ? '0deg' : `${ux >= 0 ? -5 : 5}deg`, scale: 1.14, offset: IMPACT + 0.07, easing: 'cubic-bezier(0.3, 0, 0.2, 1)' },
      { translate: '0px 0px', rotate: '0deg', scale: 1, offset: 1 },
    ],
    { duration: LUNGE * slow, easing: 'ease-out' },
  );
  const done = () => {
    slot.style.zIndex = z;
  };
  anim.onfinish = done;
  anim.oncancel = done;
}

function overlay(rect: DOMRect, cls: string, life: number): HTMLElement {
  const el = document.createElement('div');
  el.className = cls;
  el.setAttribute('aria-hidden', 'true');
  el.style.cssText = `left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px;`;
  document.body.appendChild(el);
  window.setTimeout(() => el.remove(), life);
  return el;
}

/** Entaille en diagonale, éclat rouge et étincelles sur la carte touchée ; la carte encaisse (secousse). */
function slash(uid: string, rect: DOMRect, slow = 1) {
  const el = overlay(rect, 'fx-hit', 1100 * slow);
  el.innerHTML = '<span class="fx-flash"></span><span class="fx-gash"></span><span class="fx-gash second"></span>';
  for (let i = 0; i < 9; i++) {
    const spark = document.createElement('i');
    const angle = -38 + (Math.random() - 0.5) * 140;
    spark.style.setProperty('--a', `${angle}deg`);
    spark.style.setProperty('--d', `${30 + Math.random() * 46}px`);
    spark.style.animationDelay = `${Math.random() * 60}ms`;
    el.appendChild(spark);
  }
  // Ralenti : les animations CSS de l'impact (éclat, entaille, étincelles) suivent le même rythme.
  if (slow > 1) el.getAnimations({ subtree: true }).forEach((a) => (a.playbackRate = 1 / slow));
  const slot = slotOf(uid);
  slot?.animate(
    [
      { translate: '0px 0px', offset: 0 },
      { translate: '-6px 2px', offset: 0.15 },
      { translate: '5px -2px', offset: 0.35 },
      { translate: '-3px 1px', offset: 0.6 },
      { translate: '0px 0px', offset: 1 },
    ],
    // Au ralenti la carte est déjà zoomée / déplacée : la secousse s'ajoute au lieu de la remplacer.
    { duration: 380 * slow, easing: 'ease-out', composite: slow > 1 ? 'add' : 'replace' },
  );
}

/** Bouclier qui surgit sur la carte qui a défendu avec succès. */
function shield(rect: DOMRect) {
  const el = overlay(rect, 'fx-shield', 1250);
  el.innerHTML =
    '<span class="fx-ring"></span>' +
    '<svg viewBox="0 0 64 74" aria-hidden="true"><defs><linearGradient id="fxs" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#9be7ff"/><stop offset="1" stop-color="#2a7fd4"/></linearGradient></defs>' +
    '<path d="M32 3 L59 13 V36 C59 53 47 66 32 71 C17 66 5 53 5 36 V13 Z" fill="url(#fxs)" stroke="#e9fbff" stroke-width="3" stroke-linejoin="round"/>' +
    '<path d="M32 12 L51 19 V36 C51 48 43 58 32 62 Z" fill="rgba(255,255,255,0.22)"/>' +
    '<path d="M20 34 L29 43 L45 25" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
}

