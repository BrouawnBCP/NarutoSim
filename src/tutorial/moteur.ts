// Tutoriel (chantier F) : déroulé d'une leçon, sans React (testé par src/tutorial/test-tuto.mjs).
// Le joueur n'envoie que les gestes permis par l'étape ; l'étape avance sur le bon geste.

import type { GameAction } from '../game/actions';
import { createSession, dispatch, undo, type Session } from '../game/history';
import type { GameState } from '../game/types';
import type { Ctx, Etape, Lecon } from './lecons';
import { LUI, MOI, uidDe } from './scenario';

export interface Progression {
  session: Session;
  /** Étape en cours (= nombre d'étapes faites). */
  n: number;
  /** Longueur de l'historique avant chacun de tes gestes, pour « Annuler ». */
  points: number[];
}

/** Gestes toujours permis : ils ne changent rien au déroulé. */
const LIBRES: readonly GameAction['type'][] = ['ping', 'chat', 'reorderHand', 'sortHand', 'chooseCards'];

export function ctxDe(s: GameState): Ctx {
  return {
    s,
    u: (p, cardId, zone) => uidDe(s, p, cardId, zone),
    leader: (p) => s.players[p].zones.leader[0],
  };
}

export function debut(lecon: Lecon): Progression {
  return { session: createSession(lecon.depart()), n: 0, points: [] };
}

export const etapeDe = (lecon: Lecon, p: Progression): Etape | undefined => lecon.etapes[p.n];
export const finie = (lecon: Lecon, p: Progression) => p.n >= lecon.etapes.length;

/** L'adversaire par défaut : il passe, choisit au plus simple et finit son tour. */
export function adversaireDefaut(s: GameState): GameAction | null {
  if (s.gameOver) return null;
  const lobby = s.lobby;
  if (!s.turn.firstPlayer) {
    // Il laisse toujours commencer l'autre… sauf s'il gagne les dés : il commence (tu verras les +2 Vies).
    if (lobby.dice && !lobby.startingPlayer && lobby.dice.first === LUI) return { type: 'chooseFirst', player: LUI, first: LUI };
    if (lobby.startingPlayer && lobby.mulligan?.[MOI] && !lobby.mulligan?.[LUI]) return { type: 'mulligan', player: LUI, redraw: false, seed: 7 };
    return null;
  }
  const choix = s.pending?.[0];
  if (choix?.player === LUI) return { type: 'chooseCards', player: LUI, uids: choix.candidates.slice(0, Math.max(choix.min, 0)) };
  if (choix) return null;
  if (s.window?.player === LUI) return { type: 'passResponse', player: LUI };
  if (s.turn.activePlayer === LUI && !s.battle && !s.window && !s.chain.length) return { type: 'endTurn', player: LUI };
  return null;
}

export function actionAdverse(lecon: Lecon, s: GameState): GameAction | null {
  if (s.gameOver) return null;
  return lecon.adversaire?.(ctxDe(s)) ?? adversaireDefaut(s);
}

/** Les étapes « état » sans bouton avancent seules. */
export function suivreEtat(lecon: Lecon, p: Progression): Progression {
  let n = p.n;
  for (;;) {
    const e = lecon.etapes[n];
    if (!e || !e.etat || e.bouton || e.action || e.dom || e.annuler || !e.etat(p.session.state)) break;
    n++;
  }
  return n === p.n ? p : { ...p, n };
}

export function avancer(lecon: Lecon, p: Progression): Progression {
  return suivreEtat(lecon, { ...p, n: p.n + 1 });
}

/** Bouton visible : étape à bouton, dont l'état éventuel est atteint. */
export function boutonPret(e: Etape | undefined, s: GameState): boolean {
  return !!e?.bouton && (!e.etat || e.etat(s));
}

/** Refus du moteur : une entrée « ⚠ » ajoutée au journal par cette action. */
export function refuse(avant: GameState, apres: GameState): boolean {
  const der = apres.log[apres.log.length - 1];
  return apres.log.length > avant.log.length && !!der?.text.startsWith('⚠');
}

/** Ton geste : bloqué s'il n'est pas permis, sinon joué ; l'étape avance si c'est le bon. */
export function jouer(lecon: Lecon, p: Progression, a: GameAction): { p: Progression; bloque: boolean } {
  const e = etapeDe(lecon, p);
  const c = ctxDe(p.session.state);
  const attendu = !!e?.action?.(a, c);
  const permis = LIBRES.includes(a.type) || attendu || !!e?.permis?.(a, c);
  if (!permis) return { p, bloque: true };
  const avant = p.session.state;
  const session = dispatch(p.session, a);
  let q: Progression = { ...p, session, points: [...p.points, p.session.past.length] };
  if (attendu && !!e?.refusAttendu === refuse(avant, session.state)) q = avancer(lecon, q);
  else q = suivreEtat(lecon, q);
  return { p: q, bloque: false };
}

/** Geste de l'adversaire (script ou défaut). */
export function jouerAdverse(lecon: Lecon, p: Progression, a: GameAction): Progression {
  return suivreEtat(lecon, { ...p, session: dispatch(p.session, a) });
}

/** « Annuler » : revient avant ton dernier geste (et les gestes adverses qui ont suivi). */
export function annuler(lecon: Lecon, p: Progression): Progression {
  const points = [...p.points];
  const len = points.pop();
  if (len === undefined) return p;
  let session = p.session;
  while (session.past.length > len) session = undo(session);
  const q = { ...p, session, points };
  return etapeDe(lecon, p)?.annuler ? avancer(lecon, q) : q;
}
