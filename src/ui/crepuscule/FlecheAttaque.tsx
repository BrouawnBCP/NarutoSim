// Flèche d'attaque : arc rouge (courbé comme un arc-en-ciel) de l'attaquant jusqu'à sa cible.
// Elle reste affichée tant que l'attaque attend une riposte, et au moins `DUREE_FLECHE` quand les
// dégâts tombent tout de suite (`state.lastAttack` garde la trace de l'attaque déjà résolue).

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { GameState } from '../../game/types';
import { place } from './animations';

/** Durée d'affichage minimale (ms). */
export const DUREE_FLECHE = 1500;
/** Doit suivre la transition d'opacité de `.crep-fleche` (crepuscule.css). */
const FONDU = 250;

export interface AttaqueMontree {
  attaquant: string;
  cible: string;
  /** Une clé par attaque : la flèche se retrace quand elle change. */
  cle: string;
}

interface Trace {
  cle: string;
  corps: string;
  pointe: string;
  x: number;
  y: number;
}

type Point = { x: number; y: number };

/** Arc de `a` à `b`, bombé vers le haut (vers la droite si l'attaque est toute droite). */
function tracer(a: Point, b: Point): Omit<Trace, 'cle'> {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l = Math.hypot(dx, dy) || 1;
  let nx = -dy / l;
  let ny = dx / l;
  if (Math.abs(dx) < 2 ? nx < 0 : ny > 0) {
    nx = -nx;
    ny = -ny;
  }
  // Le sommet de la courbe est à mi-hauteur du point de contrôle.
  const bombe = Math.min(190, Math.max(70, l * 0.5));
  const c = { x: (a.x + b.x) / 2 + nx * bombe, y: (a.y + b.y) / 2 + ny * bombe };
  // Direction d'arrivée : tangente de la courbe au bout.
  const t = Math.hypot(b.x - c.x, b.y - c.y) || 1;
  const u = { x: (b.x - c.x) / t, y: (b.y - c.y) / t };
  const base = { x: b.x - u.x * 30, y: b.y - u.y * 30 };
  const creux = { x: b.x - u.x * 22, y: b.y - u.y * 22 };
  const n = (v: number) => v.toFixed(1);
  const p = (x: number, y: number) => `${n(x)} ${n(y)}`;
  return {
    x: a.x,
    y: a.y,
    corps: `M ${p(a.x, a.y)} Q ${p(c.x, c.y)} ${p(creux.x, creux.y)}`,
    pointe: `M ${p(b.x, b.y)} L ${p(base.x - u.y * 17, base.y + u.x * 17)} L ${p(creux.x, creux.y)} L ${p(base.x + u.y * 17, base.y - u.x * 17)} Z`,
  };
}

/** `locale` : attaque du bac à sable (résolue à la main, hors moteur) ; `tenue` : elle attend une riposte. */
export function FlecheAttaque({ state, locale, tenue }: { state: GameState; locale: AttaqueMontree | null; tenue: boolean }) {
  const svg = useRef<SVGSVGElement>(null);
  const places = useRef(new Map<string, Point>());
  const [eclair, setEclair] = useState<AttaqueMontree | null>(null);
  const [trace, setTrace] = useState<Trace | null>(null);

  // Nouvelle attaque du moteur (pas à la reprise d'une partie, ni après Annuler).
  const derniere = state.lastAttack;
  const seq = derniere?.seq ?? -1;
  const vu = useRef(seq);
  useLayoutEffect(() => {
    if (derniere && seq > vu.current) setEclair({ attaquant: derniere.attacker, cible: derniere.target, cle: `m${seq}` });
    else if (seq < vu.current) setEclair(null);
    vu.current = seq;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seq]);
  const cleLocale = locale?.cle;
  useLayoutEffect(() => {
    if (locale) setEclair(locale);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cleLocale]);
  useEffect(() => {
    if (!eclair) return;
    const t = window.setTimeout(() => setEclair(null), DUREE_FLECHE);
    return () => window.clearTimeout(t);
  }, [eclair]);

  const b = state.battle;
  const montree: AttaqueMontree | null = b ? { attaquant: b.attacker, cible: b.target, cle: `m${seq}` } : tenue && locale ? locale : eclair;

  // Après chaque rendu : places des Leaders et Personnages. Une carte mise K.O. garde sa dernière place,
  // pour que la flèche la montre encore.
  useLayoutEffect(() => {
    const racine = svg.current?.parentElement;
    if (!racine) return;
    racine.querySelectorAll<HTMLElement>('[data-drop$="|characters"] [data-carte], [data-drop$="|leader"][data-carte]').forEach((el) => {
      const p = place(el, racine);
      if (p) places.current.set(el.dataset.carte!, { x: p.x, y: p.y });
    });
    if (!montree) return;
    const de = places.current.get(montree.attaquant);
    const vers = places.current.get(montree.cible);
    if (!de || !vers) return;
    const t = { cle: montree.cle, ...tracer(de, vers) };
    if (!trace || trace.cle !== t.cle || trace.corps !== t.corps) setTrace(t);
  });

  // La flèche s'efface en fondu, puis quitte la page.
  const visible = !!montree;
  useEffect(() => {
    if (visible) return;
    const t = window.setTimeout(() => setTrace(null), FONDU);
    return () => window.clearTimeout(t);
  }, [visible]);

  return (
    <svg ref={svg} className="crep-fleche" aria-hidden="true" width="1280" height="720" viewBox="0 0 1280 720" style={{ opacity: visible ? 1 : 0 }}>
      {trace && (
        <g key={trace.cle}>
          <circle cx={trace.x} cy={trace.y} r="9" fill="#e3231b" stroke="#fff4de" strokeWidth="3" />
          <path className="crep-fleche-corps" pathLength={1} d={trace.corps} stroke="#fff4de" strokeWidth="15" />
          <path className="crep-fleche-corps" pathLength={1} d={trace.corps} stroke="#e3231b" strokeWidth="9" />
          <path className="crep-fleche-pointe" d={trace.pointe} fill="#e3231b" stroke="#fff4de" strokeWidth="3" strokeLinejoin="round" />
        </g>
      )}
    </svg>
  );
}
