// Animations de la table « Crépuscule », sans toucher au rendu React :
// - glissement FLIP : une carte dont la place change glisse de l'ancienne position vers la nouvelle
//   (propriétés `translate` / `scale`, qui se composent avec l'inclinaison et l'éventail de la main) ;
// - arrivée depuis une pile : une carte qui sort du deck ou de la défausse part de la pile (pioche) ;
// - départ vers une pile : une copie de la carte glisse jusqu'au deck / à la défausse puis s'efface ;
// - retournement 3D : quand la face montrée change (Chakra, Soutien, carte piochée), l'ancienne face
//   pivote jusqu'à la tranche puis la nouvelle se déplie.
// Les cartes sont repérées par `data-carte` (uid) et leur face par `data-face` (« 1 » recto, « 0 » dos) ;
// les piles par `data-pile="p1|deck"`. Tout est coupé si l'utilisateur demande moins d'animations.

import { useLayoutEffect, useRef, type MutableRefObject, type RefObject } from 'react';
import { findCardLocation } from '../../game/reducer';
import type { GameState } from '../../game/types';
import { DOS } from './cartes';
import { imageDos } from './images';

/** Numéro de la dernière animation lancée sur chaque carte (seule elle remet le z-index). */
const generation = new WeakMap<HTMLElement, number>();

/** Lance `f` à la fin de l'animation, ou au plus tard après sa durée (une page cachée ne joue
 *  pas les animations : les copies du calque ne doivent pas y rester). */
function aLaFin(anim: Animation, duree: number, f: () => void) {
  let fait = false;
  const une = () => {
    if (fait) return;
    fait = true;
    f();
  };
  anim.onfinish = une;
  anim.oncancel = une;
  setTimeout(une, duree + 200);
}

/** Position d'arrivée forcée (centre, en pixels de scène), par exemple le point où la carte a été lâchée. */
export type Departs = MutableRefObject<Map<string, { x: number; y: number }>>;

interface Place {
  x: number;
  y: number;
  w: number;
  h: number;
  face: string | undefined;
}

const PILES = new Set(['deck', 'trash', 'exclusion']);
const COURBE = 'cubic-bezier(.2,.8,.2,1)';
const PERSPECTIVE = 'perspective(700px)';

export function mouvementReduit(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

/** Centre et taille de mise en page (sans les transformations) d'un élément, en pixels de scène. */
export function place(el: HTMLElement, racine: HTMLElement): Place | null {
  let x = 0;
  let y = 0;
  let n: HTMLElement | null = el;
  while (n && n !== racine) {
    x += n.offsetLeft;
    y += n.offsetTop;
    n = n.offsetParent as HTMLElement | null;
  }
  if (n !== racine) return null;
  for (let p = el.parentElement; p && p !== racine; p = p.parentElement) {
    x -= p.scrollLeft;
    y -= p.scrollTop;
  }
  return { x: x + el.offsetWidth / 2, y: y + el.offsetHeight / 2, w: el.offsetWidth, h: el.offsetHeight, face: el.dataset.face };
}

function transformDe(el: HTMLElement): string {
  const t = getComputedStyle(el).transform;
  return t && t !== 'none' ? t : '';
}

/** Copie inerte d'une carte (pour les fantômes et l'ancienne face d'un retournement). */
function copie(el: HTMLElement): HTMLElement {
  const c = el.cloneNode(true) as HTMLElement;
  for (const n of [c, ...Array.from(c.querySelectorAll<HTMLElement>('*'))]) {
    for (const a of Array.from(n.attributes)) if (a.name.startsWith('data-')) n.removeAttribute(a.name);
  }
  c.classList.remove('crep-main-carte');
  return c;
}

/** Dos générique, quand l'ancienne face n'est pas connue (carte qui sort du deck). */
function dosGenerique(w: number, h: number): HTMLElement {
  const d = document.createElement('div');
  Object.assign(d.style, {
    width: `${w}px`, height: `${h}px`, boxSizing: 'border-box', borderRadius: '8px', background: DOS, border: '3px solid #fff4de',
    overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#f08a2c', fontSize: '24px',
  });
  const img = imageDos();
  if (img) {
    const i = document.createElement('img');
    i.src = img;
    Object.assign(i.style, { width: '100%', height: '100%', objectFit: 'cover', display: 'block' });
    d.appendChild(i);
  } else d.textContent = '◎';
  return d;
}

/** Pose un élément du calque centré sur `p`, à la taille de `p`. */
function poser(el: HTMLElement, p: Place) {
  Object.assign(el.style, {
    position: 'absolute', left: `${p.x - p.w / 2}px`, top: `${p.y - p.h / 2}px`, width: `${p.w}px`, height: `${p.h}px`,
    margin: '0', pointerEvents: 'none', boxSizing: 'border-box',
  });
}

export function useAnimationsCartes(racine: RefObject<HTMLElement>, calque: RefObject<HTMLElement>, state: GameState, departs: Departs) {
  const avant = useRef(new Map<string, Place>());
  const copies = useRef(new Map<string, HTMLElement>());
  const etatAvant = useRef(state);

  useLayoutEffect(() => {
    const root = racine.current;
    const layer = calque.current;
    if (!root || !layer) return;
    const changement = etatAvant.current !== state;
    const ancien = etatAvant.current;
    const elements = new Map<string, HTMLElement>();
    const maintenant = new Map<string, Place>();
    root.querySelectorAll<HTMLElement>('[data-carte]').forEach((el) => {
      const uid = el.dataset.carte!;
      const p = place(el, root);
      // Si une carte est montrée deux fois (main + panneau du mulligan), la dernière l'emporte.
      if (p) {
        elements.set(uid, el);
        maintenant.set(uid, p);
      }
    });

    // Un lâcher sans changement d'état (carte lâchée hors zone) anime quand même le retour.
    if ((changement || departs.current.size > 0) && !mouvementReduit()) {
      const pile = (joueur: string, zone: string): Place | null => {
        const el = root.querySelector<HTMLElement>(`[data-pile="${joueur}|${zone === 'exclusion' ? 'trash' : zone}"]`);
        return el ? place(el, root) : null;
      };
      const deZone = (uid: string) => {
        const a = findCardLocation(ancien, uid);
        const b = findCardLocation(state, uid);
        return { a, b, change: !!b && (!a || a.zone !== b.zone || a.player !== b.player) };
      };

      for (const [uid, p] of maintenant) {
        const el = elements.get(uid)!;
        const lache = departs.current.get(uid);
        let de: Place | null = avant.current.get(uid) ?? null;
        let faceAvant = de?.face;
        let vieille: HTMLElement | null = copies.current.get(uid) ?? null;
        if (lache) de = { ...p, x: lache.x, y: lache.y, w: p.w };
        else if (!de) {
          const { a, change } = deZone(uid);
          if (a && change && PILES.has(a.zone)) {
            de = pile(a.player, a.zone);
            faceAvant = a.zone === 'deck' ? '0' : '1';
            vieille = null;
          }
        }
        if (!de) continue;
        const dx = de.x - p.x;
        const dy = de.y - p.y;
        const bouge = Math.abs(dx) > 1 || Math.abs(dy) > 1;
        const s = de.w > 0 && p.w > 0 ? de.w / p.w : 1;
        const tourne = faceAvant !== undefined && p.face !== undefined && faceAvant !== p.face;
        if (!bouge && !tourne) continue;
        const duree = Math.max(bouge ? Math.min(520, 280 + Math.hypot(dx, dy) * 0.3) : 0, tourne ? 460 : 0);
        const glisse: Keyframe[] = [{ translate: `${dx}px ${dy}px`, scale: `${s}` }, { translate: '0px 0px', scale: '1' }];
        const options: KeyframeAnimationOptions = { duration: duree, easing: COURBE };

        for (const a of el.getAnimations()) if (a.id === 'crep') a.cancel();
        // Au-dessus des autres cartes pendant le trajet (les tuiles sont des éléments flex ou positionnés).
        const tour = (generation.get(el) ?? 0) + 1;
        generation.set(el, tour);
        el.style.zIndex = '30';
        const fin = () => {
          if (generation.get(el) === tour) el.style.zIndex = '';
        };
        if (bouge) aLaFin(el.animate(glisse, { ...options, id: 'crep' }), duree, fin);
        if (tourne) {
          // La nouvelle face reste sur la tranche pendant la première moitié, puis se déplie.
          const base = transformDe(el);
          const anim = el.animate(
            [
              { transform: `${PERSPECTIVE} ${base} rotateY(90deg)`, opacity: 0, offset: 0 },
              { transform: `${PERSPECTIVE} ${base} rotateY(90deg)`, opacity: 0, offset: 0.5 },
              { transform: `${PERSPECTIVE} ${base} rotateY(90deg)`, opacity: 1, offset: 0.501 },
              { transform: `${PERSPECTIVE} ${base} rotateY(0deg)`, opacity: 1, offset: 1 },
            ],
            { duration: duree, easing: 'linear', id: 'crep' },
          );
          if (!bouge) aLaFin(anim, duree, fin);
          // L'ancienne face, dans le calque, pivote jusqu'à la tranche en suivant le glissement.
          const ancienne = vieille ? copie(vieille) : dosGenerique(p.w, p.h);
          poser(ancienne, p);
          ancienne.style.transform = 'none';
          layer.appendChild(ancienne);
          if (bouge) ancienne.animate(glisse, options);
          const a2 = ancienne.animate(
            [
              { transform: `${PERSPECTIVE} ${base} rotateY(0deg)`, opacity: 1, offset: 0 },
              { transform: `${PERSPECTIVE} ${base} rotateY(-90deg)`, opacity: 1, offset: 0.5 },
              { transform: `${PERSPECTIVE} ${base} rotateY(-90deg)`, opacity: 0, offset: 0.501 },
              { transform: `${PERSPECTIVE} ${base} rotateY(-90deg)`, opacity: 0, offset: 1 },
            ],
            { duration: duree, easing: 'linear', fill: 'forwards' },
          );
          aLaFin(a2, duree, () => ancienne.remove());
        }
      }

      // Cartes parties vers une pile : une copie glisse jusqu'à la pile et s'efface.
      for (const [uid, de] of avant.current) {
        if (maintenant.has(uid)) continue;
        const { b, change } = deZone(uid);
        const vieille = copies.current.get(uid);
        if (!b || !change || !PILES.has(b.zone) || !vieille) continue;
        const vers = pile(b.player, b.zone);
        if (!vers) continue;
        const fantome = copie(vieille);
        poser(fantome, de);
        fantome.style.zIndex = '60';
        layer.appendChild(fantome);
        const dist = Math.hypot(vers.x - de.x, vers.y - de.y);
        const duree = Math.min(560, 300 + dist * 0.3);
        const anim = fantome.animate(
          [
            { translate: '0px 0px', scale: '1', opacity: 1 },
            { translate: `${vers.x - de.x}px ${vers.y - de.y}px`, scale: `${vers.w / de.w}`, opacity: 1, offset: 0.85 },
            { translate: `${vers.x - de.x}px ${vers.y - de.y}px`, scale: `${vers.w / de.w}`, opacity: 0 },
          ],
          { duration: duree, easing: COURBE, fill: 'forwards' },
        );
        aLaFin(anim, duree, () => fantome.remove());
      }
    }

    departs.current.clear();
    avant.current = maintenant;
    if (changement || copies.current.size === 0) {
      // Copie de l'apparence actuelle de chaque carte, pour son prochain départ ou retournement.
      const c = new Map<string, HTMLElement>();
      for (const [uid, el] of elements) c.set(uid, el.cloneNode(true) as HTMLElement);
      copies.current = c;
    }
    etatAvant.current = state;
  });
}
