// Vol des cartes vers les zones sans animation d'arrivée (Vie, défausse, deck, deck DON!!) :
// une copie de la carte glisse de son ancienne place à la nouvelle. Les autres zones ont déjà
// leur propre animation (voir `.card` dans styles.css). Purement visuel : ne touche pas à l'état.

import { useEffect, useLayoutEffect, useRef } from 'react';
import { DON_CARD_ID, type GameState, type PlayerId, type ZoneId } from '../legacy-op/game/types';
import { getCard } from '../cards/cardData';
import { sleeveBackground } from './sleeves';
import { fx } from './useCombatFx';

const FLY_TO: ZoneId[] = ['life', 'trash', 'deck', 'donDeck'];
const MAX_FLIGHTS = 10;
const DURATION = 440;

interface Seen {
  rect: DOMRect;
  node: HTMLElement;
  /** Piles : React réutilise le même élément pour la carte suivante, on garde donc une copie de celle-ci. */
  copy?: HTMLElement;
  /** Main : inclinaison (éventail) et agrandissement (survol) de l'emplacement au moment de la vue. */
  tilt?: number;
  /** Taille propre de la carte (hors rotation), illisible une fois l'élément retiré de la page. */
  w?: number;
  h?: number;
  zoom?: number;
  /** DON!! : rotation (degrés) de la carte au moment de la vue (épuisée = couchée, côté adverse = à l'envers). */
  rot?: number;
}

/** Zone (ou carte porteuse pour une DON!! attachée) de chaque carte de la partie. */
export function locations(state: GameState): Map<string, string> {
  const out = new Map<string, string>();
  for (const p of ['p1', 'p2'] as PlayerId[]) {
    const zones = state.players[p].zones;
    for (const z of Object.keys(zones) as ZoneId[]) for (const uid of zones[z]) out.set(uid, `${p}:${z}`);
  }
  for (const card of Object.values(state.cards)) for (const don of card.attachedDon) out.set(don, `att:${card.uid}`);
  return out;
}

/** Cartes affichées maintenant, avec leur place à l'écran. */
function snapshot(): Map<string, Seen> {
  const out = new Map<string, Seen>();
  document.querySelectorAll<HTMLElement>('[data-uid]').forEach((slot) => {
    const node = slot.querySelector<HTMLElement>('.card');
    if (!node) return;
    const seen: Seen = { rect: node.getBoundingClientRect(), node, w: node.offsetWidth, h: node.offsetHeight, copy: slot.closest('.pile') ? (node.cloneNode(true) as HTMLElement) : undefined };
    if (slot.closest('.hand')) {
      const m = new DOMMatrix(getComputedStyle(slot).transform);
      seen.tilt = Math.atan2(m.b, m.a) * (180 / Math.PI);
      seen.zoom = Math.hypot(m.a, m.b) || 1;
    }
    if (node.classList.contains('don')) {
      const m = new DOMMatrix(getComputedStyle(node).transform);
      seen.rot = Math.atan2(m.b, m.a) * (180 / Math.PI);
    }
    out.set(slot.dataset.uid!, seen);
  });
  document.querySelectorAll<HTMLElement>('[data-don]').forEach((node) => out.set(node.dataset.don!, { rect: node.getBoundingClientRect(), node }));
  return out;
}

function zoneEl(player: string, zone: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-zone="${zone}"][data-owner="${player}"]`);
}

export function useCardFlights(state: GameState) {
  const prev = useRef<{ loc: Map<string, string>; seen: Map<string, Seen> } | null>(null);
  const settle = useRef(0);

  useLayoutEffect(() => {
    const loc = locations(state);
    const before = prev.current;
    if (before && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const moves: { uid: string; from: string; to: string }[] = [];
      for (const [uid, to] of loc) {
        const from = before.loc.get(uid);
        const zone = to.split(':')[1] as ZoneId;
        // Main : seulement depuis une zone cachée (pioche, Vie), la carte se retourne en route.
        const drawn = zone === 'hand' && from !== undefined && /:(deck|life)$/.test(from);
        // DON!! de la zone de coût attachée à une carte : elle voyage jusqu'à sa porteuse.
        const attaching = to.startsWith('att:') && !from?.startsWith('att:') && !!from;
        // DON!! piochée du deck DON!! : elle vole jusqu'à la zone de coût en se retournant.
        const donDrawn = zone === 'cost' && !!from?.endsWith(':donDeck');
        if (from && from !== to && (FLY_TO.includes(zone) || drawn || attaching || donDrawn)) moves.push({ uid, from, to });
      }
      const played = new Set(moves.filter((m) => playedEvent(state, m)).map((m) => m.uid));
      // Beaucoup de cartes d'un coup (mise en place, mélange, annulation…) : pas de vol.
      if (moves.length > 0 && moves.length <= MAX_FLIGHTS) {
        const shown = new Set<string>();
        // Un combat vient d'être résolu : les cartes qui partent attendent la fin de l'impact.
        const hold = Math.max(0, fx.holdUntil - performance.now());
        moves.forEach((m, i) => {
          // Défausse : l'ancienne carte du dessus reste affichée jusqu'à l'arrivée de la nouvelle.
          if (m.to.endsWith(':trash') && !shown.has(m.to)) {
            shown.add(m.to);
            for (const [uid, at] of before.loc) {
              const old = before.seen.get(uid);
              if (at === m.to && old && loc.get(uid) === m.to && !moves.some((o) => o.uid === uid)) keepUnder(old, hold + i * 70 + durationOf(m.from.split(':')[1], 'trash', played.has(m.uid)), !!zoneEl(m.to.split(':')[0], 'trash')?.closest('.mat.theirs'));
            }
          }
          if (m.to.startsWith('att:')) flyDon(m, before.seen, hold + i * 70, i);
          else fly(state, m, before.seen, hold + i * 70, played.has(m.uid));
        });
      }
    }
    // Les animations de vol laissent la mise en page intacte : on mémorise les places d'après.
    const next = { loc, seen: snapshot() };
    prev.current = next;
    // Les cartes qui viennent d'apparaître sont encore en pleine animation de pose (taille nulle) : une fois
    // posées, on remesure, pour que leur vol suivant parte de leur vraie place.
    window.clearTimeout(settle.current);
    settle.current = window.setTimeout(() => {
      if (prev.current === next) next.seen = snapshot();
    }, 650);
  }, [state]);
  useEffect(() => () => window.clearTimeout(settle.current), []);
}

const DON_FLY = 340;
const DON_SLIDE = 280;

/**
 * DON!! attachée : en deux temps, sans jamais disparaître.
 * 1. elle vole de la zone de coût jusqu'au bord de la carte (côté d'où dépassent les DON!!), à la taille et à
 *    l'orientation de la bande finale ;
 * 2. elle glisse sous la carte (et sous les DON!! déjà attachées) jusqu'à sa place : la partie qui passe sous
 *    elles est masquée (clip-path), donc elle disparaît « dessous » exactement comme la vraie bande.
 * La vraie bande reste invisible pendant tout ce temps et prend le relais à l'arrivée, au pixel près :
 * les mesures sont refaites au début de la seconde phase (le Leader flotte, la carte peut bouger).
 */
function flyDon(m: { uid: string; from: string; to: string }, seen: Map<string, Seen>, delay: number, index: number) {
  const dest = document.querySelector<HTMLElement>(`[data-don="${m.uid}"]`);
  const slot = dest?.closest<HTMLElement>('.card-slot');
  const old = seen.get(m.uid);
  // Départ : la DON!! vue dans la zone de coût (si sa mesure est exploitable), sinon la zone elle-même.
  const zoneRect = zoneEl(m.from.split(':')[0], m.from.split(':')[1])?.getBoundingClientRect();
  const start = old && old.rect.width > 0 ? old.rect : zoneRect;
  if (!dest || !slot || !start || start.width === 0) return;
  const w = dest.offsetWidth;
  const h = dest.offsetHeight;
  const r1 = dest.getBoundingClientRect();
  if (!w || !h || r1.width === 0) return;
  const myIndex = parseFloat(dest.style.getPropertyValue('--i')) || 0;

  /** Ce qui recouvre la bande : la carte et les DON!! attachées avant elle (boîte englobante). */
  const occluder = () => {
    const rects = [slot.querySelector<HTMLElement>('.card')?.getBoundingClientRect()];
    slot.querySelectorAll<HTMLElement>('.attached-don').forEach((n) => {
      if (n !== dest && (parseFloat(n.style.getPropertyValue('--i')) || 0) < myIndex) rects.push(n.getBoundingClientRect());
    });
    const rs = rects.filter((r): r is DOMRect => !!r && r.width > 0);
    return {
      left: Math.min(...rs.map((r) => r.left)),
      top: Math.min(...rs.map((r) => r.top)),
      right: Math.max(...rs.map((r) => r.right)),
      bottom: Math.max(...rs.map((r) => r.bottom)),
    };
  };
  const o1 = occluder();
  if (![o1.left, o1.top, o1.right, o1.bottom].every(Number.isFinite)) return;
  const finalCenterY = r1.top + r1.height / 2;
  // Les DON!! dépassent vers le bas (mon côté) ou vers le haut (côté adverse).
  const down = finalCenterY > (o1.top + o1.bottom) / 2;

  const baseLeft = r1.left + r1.width / 2 - w / 2;
  const baseTop = r1.top + r1.height / 2 - h / 2;
  // Point d'attente : la bande entière juste hors du recouvrement, dans l'axe de sa place finale.
  const stageY = (down ? o1.bottom : o1.top - h) - baseTop;

  const angleOf = (el: Element) => {
    const t = new DOMMatrix(getComputedStyle(el).transform);
    return Math.atan2(t.b, t.a) * (180 / Math.PI);
  };
  const destRot = Math.round(angleOf(dest));
  // Rotation de départ ramenée sur le plus court chemin vers celle d'arrivée.
  let diff = (old?.rot ?? destRot) - destRot;
  diff = ((((diff + 180) % 360) + 360) % 360) - 180;
  const startRot = destRot + diff;
  const startScale = old && old.rect.width > 0 && old.w ? old.w / w : 1;
  const sx = start.left + start.width / 2 - (baseLeft + w / 2);
  const sy = start.top + start.height / 2 - (baseTop + h / 2);

  // Visage : la vraie bande clonée (même image, même liseré), sans rien qui la désigne.
  const face = dest.cloneNode(true) as HTMLElement;
  face.removeAttribute('data-don');
  face.removeAttribute('data-target');
  face.className = 'attached-don';
  face.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;transform:none;animation:none;z-index:auto;';
  face.querySelectorAll('img').forEach((img) => (img.loading = 'eager'));
  const holder = document.createElement('div');
  holder.setAttribute('aria-hidden', 'true');
  holder.style.cssText = `position:fixed;left:${baseLeft}px;top:${baseTop}px;width:${w}px;height:${h}px;z-index:${60 - Math.min(index, 9)};pointer-events:none;`;
  const spin = document.createElement('div');
  spin.style.cssText = 'position:absolute;inset:0;';
  spin.appendChild(face);
  holder.appendChild(spin);
  document.body.appendChild(holder);

  // La vraie bande reste cachée jusqu'à l'arrivée.
  const hide = dest.animate([{ opacity: 0 }, { opacity: 0 }], { duration: 1e7 });
  let over = false;
  const finish = () => {
    if (over) return;
    over = true;
    hide.cancel();
    holder.remove();
  };
  window.setTimeout(finish, delay + DON_FLY + DON_SLIDE + 900);

  const shadow = 'drop-shadow(0 8px 10px rgba(0, 0, 0, 0.45))';
  const flyAnim = holder.animate(
    [
      { translate: `${sx}px ${sy}px`, filter: shadow },
      { translate: `0px ${stageY}px`, filter: 'drop-shadow(0 0 0 rgba(0, 0, 0, 0))' },
    ],
    { duration: DON_FLY, delay, easing: 'cubic-bezier(0.3, 0.7, 0.35, 1)', fill: 'both' },
  );
  spin.animate(
    [
      { scale: startScale, rotate: `${startRot}deg` },
      { scale: 1, rotate: `${destRot}deg` },
    ],
    { duration: DON_FLY, delay, easing: 'cubic-bezier(0.3, 0.7, 0.35, 1)', fill: 'both' },
  );
  flyAnim.oncancel = finish;
  flyAnim.onfinish = () => {
    if (over || !dest.isConnected) return finish();
    // Seconde phase : mesures refaites (la carte a pu bouger depuis).
    const r2 = dest.getBoundingClientRect();
    const o2 = occluder();
    if (r2.width === 0 || ![o2.left, o2.top, o2.right, o2.bottom].every(Number.isFinite)) return finish();
    const endX = r2.left + r2.width / 2 - w / 2 - baseLeft;
    const endY = r2.top + r2.height / 2 - h / 2 - baseTop;
    const clamp = (v: number, max: number) => Math.max(0, Math.min(max, v));
    // Polygone « trou » (evenodd) : la boîte entière moins la partie qui passe sous le recouvrement.
    const hole = (top: number) => {
      const x0 = clamp(o2.left - baseLeft, w);
      const x1 = clamp(o2.right - baseLeft, w);
      const y0 = clamp(o2.top - top, h);
      const y1 = clamp(o2.bottom - top, h);
      return `polygon(evenodd, 0px 0px, ${w}px 0px, ${w}px ${h}px, 0px ${h}px, 0px 0px, ${x0}px ${y0}px, ${x1}px ${y0}px, ${x1}px ${y1}px, ${x0}px ${y1}px, ${x0}px ${y0}px)`;
    };
    const slide = holder.animate(
      [
        { translate: `0px ${stageY}px`, clipPath: hole(baseTop + stageY) },
        { translate: `${endX}px ${endY}px`, clipPath: hole(baseTop + endY) },
      ],
      { duration: DON_SLIDE, easing: 'cubic-bezier(0.45, 0, 0.2, 1)', fill: 'both' },
    );
    slide.onfinish = finish;
    slide.oncancel = finish;
  };
}

/** Copie fixe de l'ancienne carte du dessus d'une pile, le temps du vol de la nouvelle. */
function keepUnder(old: Seen, duration: number, theirs: boolean) {
  const r = old.rect;
  if (r.width === 0) return;
  const copy = (old.copy ?? old.node).cloneNode(true) as HTMLElement;
  copy.removeAttribute('aria-label');
  copy.removeAttribute('data-don');
  copy.classList.remove('selected');
  copy.style.animation = 'none';
  copy.style.margin = '0';
  if (theirs) copy.style.transform = 'rotate(180deg)';
  copy.style.width = `${old.node.offsetWidth || r.width}px`;
  copy.style.height = `${old.node.offsetHeight || r.height}px`;
  const holder = document.createElement('div');
  holder.setAttribute('aria-hidden', 'true');
  holder.style.cssText = `position:fixed;left:${r.left + r.width / 2 - old.node.offsetWidth / 2}px;top:${r.top + r.height / 2 - old.node.offsetHeight / 2}px;z-index:59;pointer-events:none;`;
  holder.appendChild(copy);
  document.body.appendChild(holder);
  window.setTimeout(() => holder.remove(), duration);
}

type FlightKind = 'ko' | 'life' | 'event' | 'plain';

/** Événement joué : de la main à la défausse, avec un effet [Main] / [Counter] en attente. */
function playedEvent(state: GameState, m: { uid: string; from: string; to: string }): boolean {
  if (!m.from.endsWith(':hand') || !m.to.endsWith(':trash')) return false;
  const data = getCard(state.cards[m.uid]?.cardId ?? '');
  if (data?.category !== 'event') return false;
  // Joué (et non défaussé) : un effet en attente, ou « joue <nom> » dans les dernières lignes du journal.
  return state.pending.some((p) => p.kind === 'effect' && p.uid === m.uid) || state.log.slice(-3).some((l) => l.text.startsWith(`joue ${data.name}`) || l.text.startsWith(`joue l'Événement Contre ${data.name}`));
}

/** K.O. (Personnage → défausse), Vie perdue (Vie → main / défausse) et Événement joué ont une mise en scène plus longue. */
function flightKind(fromZone: string, toZone: string, event = false): FlightKind {
  if (event) return 'event';
  if (fromZone === 'characters' && toZone === 'trash') return 'ko';
  if (fromZone === 'life' && (toZone === 'hand' || toZone === 'trash')) return 'life';
  return 'plain';
}

function durationOf(fromZone: string, toZone: string, event = false): number {
  const kind = flightKind(fromZone, toZone, event);
  return kind === 'ko' ? 1000 : kind === 'life' ? 820 : kind === 'event' ? 1150 : DURATION;
}

function fly(state: GameState, m: { uid: string; from: string; to: string }, seen: Map<string, Seen>, delay: number, event = false) {
  const [toPlayer, toZone] = m.to.split(':');
  const [fromPlayer, fromZone] = m.from.split(':');
  const card = state.cards[m.uid];
  if (!card) return;

  // Départ : la carte vue précédemment, sinon sa pile / sa porteuse / sa zone.
  const old = seen.get(m.uid);
  let start = old?.rect;
  if (!start && fromPlayer === 'att') start = seen.get(fromZone)?.rect;
  if (!start) start = zoneEl(fromPlayer, fromZone)?.getBoundingClientRect();
  // Plusieurs DON!! piochées d'un coup : seule celle du dessus était affichée, les autres partent de la pile.
  if (fromZone === 'donDeck' && (!old || old.rect.width === 0)) {
    const pile = zoneEl(fromPlayer, fromZone)?.querySelector<HTMLElement>('.card-slot .card')?.getBoundingClientRect();
    if (pile && pile.width > 0) start = pile;
  }

  // Arrivée : la carte elle-même si elle est affichée, sinon sa zone.
  // DON!! attachée : la destination est sa bande sous la carte porteuse.
  const toAtt = toPlayer === 'att';
  const destDon = toAtt ? document.querySelector<HTMLElement>(`[data-don="${m.uid}"]`) : null;
  if (toAtt && !destDon) return;
  const destSlot = toAtt ? null : document.querySelector<HTMLElement>(`[data-uid="${m.uid}"]`);
  const destCard = destSlot?.querySelector<HTMLElement>('.card') ?? null;
  // DON!! posée en zone de coût : le vol remplace le retournement CSS (sinon il se rejouerait à l'arrivée) ;
  // sans lui, la carte à sa place finale se mesure sans la déformation de l'animation de pose.
  const donToCost = card.cardId === DON_CARD_ID && toZone === 'cost';
  if (donToCost && destCard) destCard.style.animation = 'none';
  // Main : on vise l'emplacement (pas la carte, décalée au départ par son animation d'arrivée).
  const end = (destDon ?? (toZone === 'hand' ? destSlot : null) ?? destCard ?? zoneEl(toPlayer, toZone)?.querySelector('.card-slot') ?? zoneEl(toPlayer, toZone))?.getBoundingClientRect();
  if (!start || !end || start.width === 0 || end.width === 0) return;
  // Éventail de la main : l'emplacement final est incliné.
  const handTilt = toZone === 'hand' && destSlot ? Math.round(Math.atan2(new DOMMatrix(getComputedStyle(destSlot).transform).b, new DOMMatrix(getComputedStyle(destSlot).transform).a) * (180 / Math.PI) * 10) / 10 : 0;
  const sx = start.left + start.width / 2;
  const sy = start.top + start.height / 2;
  const dx = end.left + end.width / 2 - sx;
  const dy = end.top + end.height / 2 - sy;
  if (Math.hypot(dx, dy) < 12) return;

  const kind = flightKind(fromZone, toZone, event);
  const flightDuration = durationOf(fromZone, toZone, event);
  const theirsAt = (player: string, zone: string) => !!zoneEl(player, zone)?.closest('.mat.theirs');
  const fromLife = fromZone === 'life';
  const toLife = toZone === 'life';
  const isBack = (n?: HTMLElement | null) => !!n && n.classList.contains('back');
  const oldNode = old ? (old.copy ?? old.node) : undefined;
  const hiddenBefore = oldNode ? isBack(oldNode) : ['deck', 'life', 'donDeck'].includes(fromZone);
  // DON!! qui retourne dans le deck DON!! : toujours son recto, jamais le dos de carte.
  const donReturn = card.cardId === DON_CARD_ID && toZone === 'donDeck';
  const hiddenAfter = donReturn ? false : destCard ? isBack(destCard) : ['deck', 'life', 'donDeck'].includes(toZone);
  // Vie : la carte est couchée. Le fantôme reste portrait et pivote en route (départ ou arrivée couchés).
  const sizeRect = fromLife ? start : null;
  const side = (min: boolean) => (sizeRect ? (min ? Math.min : Math.max)(sizeRect.width, sizeRect.height) : 0);
  const portraitClone = (n?: HTMLElement | null) => {
    if (!n || n.classList.contains('landscape')) return null;
    const c = n.cloneNode(true) as HTMLElement;
    c.removeAttribute('aria-label');
    c.removeAttribute('data-don');
    return c;
  };
  const backFace = () => {
    const b = document.createElement('div');
    b.className = 'card back';
    b.style.background = sleeveBackground(state.players[card.owner].sleeve);
    return b;
  };
  // Le fantôme part à la taille de la carte de départ et grandit / rétrécit en douceur jusqu'à celle d'arrivée.
  const model = old?.node && !old.node.classList.contains('landscape') ? old.node : null;
  const w = sizeRect ? side(true) : model && old?.w ? old.w : start.width;
  const h = sizeRect ? side(false) : model && old?.h ? old.h : start.height;
  // DON!! : l'orientation vient des cartes elles-mêmes (côté adverse à l'envers, épuisée couchée).
  const donAngle = (el?: HTMLElement | null) => {
    const t = new DOMMatrix(getComputedStyle(el as Element).transform);
    return Math.round(Math.atan2(t.b, t.a) * (180 / Math.PI));
  };
  const donFly = card.cardId === DON_CARD_ID && (toZone === 'cost' || toZone === 'donDeck');
  const donTo = donFly && destCard ? donAngle(destCard) : 0;
  let donDiff = (donFly ? (old?.rot ?? donTo) : 0) - donTo;
  donDiff = ((((donDiff + 180) % 360) + 360) % 360) - 180;
  const turnFrom = donFly ? donTo + donDiff : fromLife ? (theirsAt(fromPlayer, 'life') ? -90 : 90) : (old?.tilt ?? 0);
  const zoomFrom = old?.zoom ?? 1;
  const turnTo = donFly ? donTo : toLife ? (theirsAt(toPlayer, 'life') ? -90 : 90) : handTilt;

  // Retournement : la carte passe d'une zone visible à une zone cachée (ou l'inverse) pendant le vol.
  const flipFront = hiddenBefore !== hiddenAfter ? portraitClone(hiddenBefore ? destCard : oldNode) : null;
  let faces: HTMLElement[];
  if (flipFront) {
    faces = hiddenBefore ? [backFace(), flipFront] : [flipFront, backFace()];
  } else if (hiddenBefore && hiddenAfter) {
    faces = [sizeRect ? backFace() : (portraitClone(oldNode) ?? backFace())];
  } else {
    faces = [portraitClone(oldNode) ?? portraitClone(destCard) ?? backFace()];
  }
  for (const f of faces) {
    f.classList.remove('selected');
    f.style.animation = 'none';
    f.style.width = `${w}px`;
    f.style.height = `${h}px`;
    f.style.margin = '0';
  }

  const ghost = document.createElement('div');
  ghost.className = 'card-flight';
  ghost.setAttribute('aria-hidden', 'true');
  ghost.style.cssText = `position:fixed;left:${sx - w / 2}px;top:${sy - h / 2}px;width:${w}px;height:${h}px;z-index:60;pointer-events:none;perspective:900px;`;
  let spinner: HTMLElement | null = null;
  if (faces.length === 2) {
    spinner = document.createElement('div');
    spinner.style.cssText = 'position:absolute;inset:0;transform-style:preserve-3d;';
    faces.forEach((f, i) => {
      f.style.position = 'absolute';
      f.style.left = '0';
      f.style.top = '0';
      f.style.backfaceVisibility = 'hidden';
      if (i === 1) f.style.transform = 'rotateY(180deg)';
      spinner!.appendChild(f);
    });
    ghost.appendChild(spinner);
  } else {
    ghost.appendChild(faces[0]);
  }
  document.body.appendChild(ghost);

  const endW = toLife ? Math.min(end.width, end.height) : destCard && destCard.offsetWidth ? destCard.offsetWidth : end.width;
  const scale = Math.max(0.3, Math.min(3, endW / w));
  const total = flightDuration + delay;
  const easing = 'cubic-bezier(0.25, 0.8, 0.3, 1)';
  // La vraie carte arrive en fin de vol : elle reste invisible pendant le trajet.
  (destSlot ?? destDon)?.animate([{ opacity: 0 }, { opacity: 0 }], { duration: total, fill: 'none' });
  const turnMid = turnFrom + (turnTo - turnFrom) * 0.65;
  const midScale = zoomFrom + (scale - zoomFrom) * 0.5 + 0.08;
  const midPos = `${dx * 0.5}px ${dy * 0.5 - 24}px`;
  const shadow = 'drop-shadow(0 8px 10px rgba(0, 0, 0, 0.45))';
  const gray = `grayscale(1) brightness(0.7) ${shadow}`;
  let frames: Keyframe[];
  if (kind === 'ko') {
    // K.O. : la carte vacille sur place en se ternissant, puis part en défausse.
    const still = { translate: '0px 0px', scale: zoomFrom * 0.96 };
    frames = [
      { opacity: 1, translate: '0px 0px', rotate: `${turnFrom}deg`, scale: zoomFrom, filter: shadow, offset: 0 },
      { opacity: 1, ...still, rotate: '-6deg', filter: `grayscale(0.4) ${shadow}`, offset: 0.09, easing: 'ease-in-out' },
      { opacity: 1, ...still, rotate: '5deg', filter: `grayscale(0.7) brightness(0.85) ${shadow}`, offset: 0.19, easing: 'ease-in-out' },
      { opacity: 1, ...still, rotate: '-4deg', filter: `grayscale(0.9) brightness(0.75) ${shadow}`, offset: 0.29, easing: 'ease-in-out' },
      { opacity: 1, ...still, rotate: '0deg', filter: gray, offset: 0.38, easing: 'ease-in' },
      { opacity: 1, translate: midPos, rotate: `${turnMid}deg`, scale: midScale, filter: gray, offset: 0.7 },
      { opacity: 1, translate: `${dx}px ${dy}px`, rotate: `${turnTo}deg`, scale, filter: gray, offset: 1 },
    ];
  } else if (kind === 'life') {
    // Vie perdue : la carte se soulève, se redresse et se retourne, puis rejoint la main ou la défausse.
    const up = { translate: '0px -26px', rotate: '0deg', scale: zoomFrom * 1.28 };
    frames = [
      { opacity: 1, translate: '0px 0px', rotate: `${turnFrom}deg`, scale: zoomFrom, offset: 0 },
      { opacity: 1, ...up, offset: 0.3, easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)' },
      { opacity: 1, ...up, offset: 0.42 },
      { opacity: 1, translate: midPos, rotate: `${turnTo * 0.5}deg`, scale: midScale, offset: 0.72 },
      { opacity: 1, translate: `${dx}px ${dy}px`, rotate: `${turnTo}deg`, scale, offset: 1 },
    ];
    // La zone de Vie encaisse.
    zoneEl(fromPlayer, 'life')?.animate(
      [{ translate: '0 0' }, { translate: '-5px 2px', offset: 0.2 }, { translate: '4px -2px', offset: 0.45 }, { translate: '-2px 1px', offset: 0.7 }, { translate: '0 0' }],
      { duration: 420, delay, easing: 'ease-out' },
    );
  } else if (kind === 'event') {
    // Événement joué : la carte s'agrandit au centre de l'écran, s'y arrête un instant, puis part en défausse.
    const big = Math.max(1.3, Math.min(2.6, (window.innerHeight * 0.42) / h));
    const still = { translate: `${window.innerWidth / 2 - sx}px ${window.innerHeight / 2 - sy}px`, rotate: '0deg' };
    frames = [
      { opacity: 1, translate: '0px 0px', rotate: `${turnFrom}deg`, scale: zoomFrom, offset: 0, easing: 'cubic-bezier(0.2, 0.8, 0.3, 1.05)' },
      { opacity: 1, ...still, scale: big, offset: 0.3 },
      { opacity: 1, ...still, scale: big * 1.04, offset: 0.64, easing: 'cubic-bezier(0.5, 0, 0.8, 0.4)' },
      { opacity: 1, translate: `${dx}px ${dy}px`, rotate: `${turnTo}deg`, scale, offset: 1 },
    ];
  } else {
    frames = [
      { opacity: 1, translate: '0px 0px', rotate: `${turnFrom}deg`, scale: zoomFrom, offset: 0 },
      { opacity: 1, translate: midPos, rotate: `${turnMid}deg`, scale: midScale, offset: 0.5 },
      { opacity: 1, translate: `${dx}px ${dy}px`, rotate: `${turnTo}deg`, scale, offset: 1 },
    ];
  }
  const isEvent = kind === 'event';
  const anim = ghost.animate(frames, { duration: flightDuration, delay, easing: isEvent ? 'linear' : easing, fill: 'both' });
  const flip = isEvent
    ? [{ rotate: 'y 0deg', offset: 0, easing: 'ease-in-out' }, { rotate: 'y 180deg', offset: 0.3 }, { rotate: 'y 180deg', offset: 1 }]
    : kind === 'life'
      ? [{ rotate: 'y 0deg', offset: 0 }, { rotate: 'y 180deg', offset: 0.5 }, { rotate: 'y 180deg', offset: 1 }]
      : [{ rotate: 'y 0deg' }, { rotate: 'y 180deg' }];
  spinner?.animate(flip, { duration: flightDuration, delay, easing: isEvent ? 'linear' : 'cubic-bezier(0.4, 0, 0.25, 1)', fill: 'both' });
  const done = () => ghost.remove();
  anim.onfinish = done;
  anim.oncancel = done;
}



