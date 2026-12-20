// IA adverse du Dojo (chantier E) : joue un camp en mode assisté, seulement par des actions que le
// moteur accepte (`checkAction`). Elle ne lit que ce qu'un joueur voit (sa main, la table, les
// compteurs) pour juger une position ; pour comparer ses coups, elle les essaie sur une copie de
// l'état (`applyAction` est pur) et suppose que l'adversaire ne répond pas.
//
// Niveaux : « facile » (jugement brouillé, finit parfois son tour trop tôt, riposte rarement),
// « normal » (meilleur coup immédiat, sans hasard), « difficile » (prévoit la suite de son tour,
// craint les attaques du tour adverse, garde Chakra et Soutiens pour riposter).

import { newSeed, type GameAction } from '../game/actions';
import { cardDef, isCharacter, isEx } from '../game/catalog';
import { cardRules, requirementsMet, targetCandidates, type TargetSpec } from '../game/effects';
import { currentDmg, currentPower, opponentOf, remainingHp } from '../game/queries';
import { applyAction } from '../game/reducer';
import type { GameState, PlayerId } from '../game/types';
import { attackRefusal, availableChakra, checkAction, isOpenState, mayMulligan } from '../rules';

export type NiveauIA = 'facile' | 'normal' | 'difficile';

export const NIVEAUX_IA: readonly { id: NiveauIA; libelle: string; description: string }[] = [
  { id: 'facile', libelle: 'Facile', description: 'Joue vite, oublie parfois ses ripostes.' },
  { id: 'normal', libelle: 'Normal', description: 'Cherche le meilleur coup à chaque geste.' },
  { id: 'difficile', libelle: 'Difficile', description: 'Prévoit son tour et garde de quoi riposter.' },
];

/** Tirage aléatoire remplaçable (tests reproductibles). */
export type Hasard = () => number;

// ---------------------------------------------------------------------------------------------
// Jugement d'une position, du point de vue de `moi` (informations visibles seulement).

const POIDS = {
  vie: 10,
  main: 4,
  mainAdverse: 2,
  soutienCache: 5,
  chakra: 3,
  /** Part de la valeur d'un Personnage incliné de mon côté perdue (il peut être attaqué). */
  risqueIncline: 0.35,
  /** Part du DMG d'un attaquant encore prêt (pendant mon tour) : une attaque à venir. */
  attaquePossible: 0.6,
};

function valeurPerso(state: GameState, uid: string): number {
  const def = cardDef(state.cards[uid].cardId);
  if (!def) return 0;
  return currentPower(state, uid) * 0.8 + currentDmg(state, uid) * 4 + Math.max(0, remainingHp(state, uid)) * 0.3 + (isEx(def) ? 4 : 0);
}

/** Ce Soutien peut-il servir de riposte pendant le tour adverse ? */
function estRiposte(state: GameState, uid: string): boolean {
  const t = cardDef(state.cards[uid].cardId)?.support?.timing;
  return t === 'opponentAttack' || t === 'quick' || t === 'supportActivated';
}

/**
 * Jugement plus fin (niveau difficile), pendant son propre tour : ce que l'adversaire pourra faire
 * au tour suivant (Personnages inclinés à sa portée, Vie en danger), et la riposte gardée en réserve.
 */
function menaces(state: GameState, moi: PlayerId): number {
  const lui = opponentOf(moi);
  const pm = state.players[moi];
  const pl = state.players[lui];
  const prochain = state.turn.number + 1;
  // Attaquants adverses du prochain tour : Leader et Personnages déjà en jeu (redressés au Refresh).
  const attaquants = [...pl.zones.leader, ...pl.zones.characters].filter((u) => state.cards[u].cannotAttackTurn !== prochain);
  const powMax = Math.max(0, ...attaquants.map((u) => currentPower(state, u)));
  const dmgTotal = attaquants.reduce((t, u) => t + currentDmg(state, u), 0);
  let v = 0;
  for (const uid of pm.zones.characters) {
    if (!state.cards[uid].rested) continue;
    const c = valeurPerso(state, uid);
    // Les dégâts s'effacent en fin de tour : il est K.O. si un attaquant a assez de POW contre ses HP.
    const hp = cardDef(state.cards[uid].cardId)?.hp ?? 0;
    v -= powMax >= hp ? c * 0.8 : c * 0.1;
  }
  if (dmgTotal >= pm.life) v -= 400;
  else if (dmgTotal >= pm.life - 2) v -= 60;
  // Riposte en réserve : Soutiens cachés utilisables au tour adverse, payables avec les Chakra restants.
  let chakra = availableChakra(state, moi);
  const couts = pm.zones.support
    .filter((u) => !state.cards[u].faceUp && estRiposte(state, u))
    .map((u) => cardDef(state.cards[u].cardId)?.supportCost ?? 0)
    .sort((a, b) => a - b);
  for (const cout of couts) {
    if (cout > chakra) break;
    chakra -= cout;
    v += 6;
  }
  return v;
}

export function evaluer(state: GameState, moi: PlayerId, fin = false): number {
  const lui = opponentOf(moi);
  if (state.gameOver) return state.gameOver.winner === moi ? 100000 : -100000;
  const pm = state.players[moi];
  const pl = state.players[lui];
  let v = (pm.life - pl.life) * POIDS.vie;
  for (const uid of pm.zones.characters) {
    const c = valeurPerso(state, uid);
    v += c - (!fin && state.cards[uid].rested && state.turn.activePlayer === moi ? c * POIDS.risqueIncline : 0);
  }
  for (const uid of pl.zones.characters) v -= valeurPerso(state, uid);
  v += pm.zones.hand.length * POIDS.main - pl.zones.hand.length * POIDS.mainAdverse;
  v += pm.zones.support.filter((u) => !state.cards[u].faceUp).length * POIDS.soutienCache;
  v -= pl.zones.support.filter((u) => !state.cards[u].faceUp).length * POIDS.soutienCache;
  v += availableChakra(state, moi) * POIDS.chakra;
  if (pm.zones.deck.length < 4) v -= (4 - pm.zones.deck.length) * 8;
  // Attaques encore possibles ce tour : un coup de pouce (+POW, [Rush]) qui les rend possibles compte.
  if (state.turn.activePlayer === moi && state.turn.phase === 'main') {
    if (fin) v += menaces(state, moi);
    for (const uid of [...pm.zones.leader, ...pm.zones.characters]) {
      if (!state.cards[uid].rested && attackRefusal({ ...state, battle: undefined, chain: [], window: undefined, pending: undefined }, moi, uid) === null) {
        v += currentDmg(state, uid) * POIDS.vie * POIDS.attaquePossible;
      }
    }
  }
  return v;
}

// ---------------------------------------------------------------------------------------------
// Coups possibles.

/** Sous-ensembles de `liste` de taille `min` à `max` (au plus `plafond`). */
function combinaisons<T>(liste: readonly T[], min: number, max: number, plafond = 40): T[][] {
  const res: T[][] = [];
  const rec = (debut: number, courant: T[]) => {
    if (res.length >= plafond) return;
    if (courant.length >= min) res.push([...courant]);
    if (courant.length === max) return;
    for (let i = debut; i < liste.length; i++) rec(i + 1, [...courant, liste[i]]);
  };
  rec(0, []);
  return res;
}

function ciblesPossibles(state: GameState, spec: TargetSpec | undefined): (string[] | undefined)[] {
  if (!spec) return [undefined];
  const cands = targetCandidates(state, spec);
  return combinaisons(cands, Math.min(spec.min, cands.length), spec.max);
}

function soutiens(state: GameState, moi: PlayerId): GameAction[] {
  const z = state.players[moi].zones;
  const res: GameAction[] = [];
  for (const uid of [...z.hand, ...z.support]) {
    if (!cardDef(state.cards[uid].cardId)?.support) continue;
    for (const targets of ciblesPossibles(state, cardRules(state.cards[uid].cardId).support?.choose)) {
      res.push({ type: 'activateSupport', player: moi, uid, targets });
    }
  }
  return res;
}

/** Actions candidates de `moi` (non vérifiées). */
function candidats(state: GameState, moi: PlayerId): GameAction[] {
  const choix = state.pending?.[0];
  if (choix) {
    if (choix.player !== moi) return [];
    return combinaisons(choix.candidates, Math.min(choix.min, choix.candidates.length), choix.max).map((uids) => ({ type: 'chooseCards', player: moi, uids }));
  }
  if (state.window) {
    if (state.window.player !== moi) return [];
    return [{ type: 'passResponse', player: moi }, ...soutiens(state, moi)];
  }
  if (state.turn.activePlayer !== moi || state.turn.phase !== 'main' || !isOpenState(state)) return [];
  const z = state.players[moi].zones;
  const lui = opponentOf(moi);
  const res: GameAction[] = [{ type: 'endTurn', player: moi }];
  for (const uid of z.hand) {
    const def = cardDef(state.cards[uid].cardId);
    if (!isCharacter(def)) continue;
    if (isEx(def)) {
      const reqs = cardRules(def!.id).requirements;
      if (reqs) {
        const n = reqs.reduce((t, r) => t + r.count, 0);
        for (const sacrifices of combinaisons(z.characters, n, n)) {
          if (requirementsMet(state, moi, reqs, sacrifices)) res.push({ type: 'summonEx', player: moi, uid, sacrifices });
        }
      }
    } else {
      res.push({ type: 'normalSummon', player: moi, uid });
    }
    if (def?.support) res.push({ type: 'setSupport', player: moi, uid });
  }
  res.push(...soutiens(state, moi));
  for (const uid of [...z.leader, ...z.characters]) {
    const ab = cardRules(state.cards[uid].cardId).abilities.find((a) => a.trigger === 'activateMain');
    if (ab) for (const targets of ciblesPossibles(state, ab.choose)) res.push({ type: 'activateAbility', player: moi, uid, targets });
  }
  const cibles = [...state.players[lui].zones.leader, ...state.players[lui].zones.characters];
  for (const attacker of [...z.leader, ...z.characters]) {
    if (attackRefusal(state, moi, attacker)) continue;
    for (const target of cibles) res.push({ type: 'declareAttack', player: moi, attacker, target });
  }
  res.push({ type: 'recovery', player: moi });
  return res;
}

/** Actions permises maintenant à `moi` par le moteur. */
export function actionsLegales(state: GameState, moi: PlayerId): GameAction[] {
  return candidats(state, moi).filter((a) => checkAction(state, a) === null);
}

// ---------------------------------------------------------------------------------------------
// Essai d'un coup sur une copie.

/** Le moteur a-t-il refusé l'action (entrée « ⚠ » ajoutée au journal) ? */
function refuse(avant: GameState, apres: GameState): boolean {
  return apres.log.length > avant.log.length && apres.log[apres.log.length - 1].text.startsWith('⚠');
}

/**
 * Suite d'un coup jusqu'au calme : l'adversaire ne répond pas, `moi` non plus après coup ; les choix
 * en attente prennent le plus de cartes permis (au premier niveau, `moi` choisit au mieux).
 */
function jusquAuCalme(state: GameState, moi: PlayerId, profondeur: number, fin: boolean): GameState {
  let s = state;
  for (let i = 0; i < 30 && !s.gameOver; i++) {
    const choix = s.pending?.[0];
    if (choix) {
      let uids = choix.candidates.slice(0, choix.max);
      if (choix.player === moi && profondeur === 0) {
        const meilleur = meilleurCoup(s, moi, 1, () => 0.5, 0, fin);
        if (meilleur?.type === 'chooseCards') uids = meilleur.uids;
      }
      const suivant = applyAction(s, { type: 'chooseCards', player: choix.player, uids });
      if (refuse(s, suivant)) break;
      s = suivant;
    } else if (s.window) {
      s = applyAction(s, { type: 'passResponse', player: s.window.player });
    } else break;
  }
  return s;
}

/** Gestes de la phase principale que le niveau difficile prolonge jusqu'à la fin du tour. */
const GESTES_DU_TOUR: readonly GameAction['type'][] = ['normalSummon', 'summonEx', 'setSupport', 'activateSupport', 'activateAbility', 'declareAttack', 'recovery'];

/**
 * Niveau difficile : après le coup essayé, la suite du tour jouée au mieux immédiat (quelques gestes) ;
 * la note est la meilleure position atteinte en chemin (on peut toujours s'arrêter).
 */
function suiteDuTour(state: GameState, moi: PlayerId): number {
  let s = state;
  let note = evaluer(s, moi, true);
  for (let i = 0; i < 3; i++) {
    if (s.gameOver || s.turn.activePlayer !== moi || !isOpenState(s)) break;
    const a = meilleurCoup(s, moi, 1, () => 0.5, 0, true);
    if (!a || a.type === 'endTurn') break;
    const apres = applyAction(s, a);
    if (refuse(s, apres)) break;
    s = jusquAuCalme(apres, moi, 1, true);
    note = Math.max(note, evaluer(s, moi, true));
  }
  return note;
}

function noteCoup(state: GameState, a: GameAction, moi: PlayerId, profondeur: number, fin: boolean): number {
  if (a.type === 'endTurn' || a.type === 'passResponse') {
    // Ne rien faire : la position telle quelle (après résolution, pour une riposte refusée).
    return evaluer(a.type === 'passResponse' ? jusquAuCalme(applyAction(state, a), moi, 1, fin) : state, moi, fin);
  }
  const apres = applyAction(state, a);
  if (refuse(state, apres)) return -Infinity;
  const calme = jusquAuCalme(apres, moi, profondeur, fin);
  if (fin && profondeur === 0 && GESTES_DU_TOUR.includes(a.type)) return suiteDuTour(calme, moi);
  return evaluer(calme, moi, fin);
}

/** Meilleur coup de `moi`, ou null s'il n'a rien à faire. `bruit` : écart aléatoire ajouté aux notes. */
function meilleurCoup(state: GameState, moi: PlayerId, profondeur: number, hasard: Hasard, bruit: number, fin = false): GameAction | null {
  const legales = actionsLegales(state, moi);
  if (!legales.length) return null;
  let meilleur: GameAction | null = null;
  let note = -Infinity;
  for (const a of legales) {
    let n = noteCoup(state, a, moi, profondeur, fin);
    // Préférer ne rien faire à égalité (évite de dépenser pour rien) ; un peu de hasard au niveau facile.
    if (a.type === 'endTurn' || a.type === 'passResponse') n += 0.5;
    n += (hasard() - 0.5) * 2 * bruit;
    if (n > note) {
      note = n;
      meilleur = a;
    }
  }
  return meilleur;
}

// ---------------------------------------------------------------------------------------------
// Point d'entrée.

/** Main jouable : au moins 2 Personnages qui apparaissent normalement. */
function bonneMain(state: GameState, moi: PlayerId): boolean {
  const n = state.players[moi].zones.hand.filter((u) => {
    const def = cardDef(state.cards[u].cardId);
    return isCharacter(def) && !isEx(def);
  }).length;
  return n >= 2;
}

/**
 * Prochaine action de l'IA qui joue `moi`, ou null si ce n'est pas à elle d'agir (tour adverse sans
 * fenêtre de réponse, choix qui revient à l'adversaire, partie finie, dés pas encore lancés).
 */
export function choisirAction(state: GameState, moi: PlayerId, niveau: NiveauIA = 'normal', hasard: Hasard = Math.random): GameAction | null {
  if (state.gameOver) return null;
  const lobby = state.lobby;
  // Avant-partie (salle à deux) : premier joueur, puis mulligan.
  if (lobby?.dice && !state.turn.firstPlayer) {
    if (!lobby.startingPlayer) return lobby.dice.first === moi ? { type: 'chooseFirst', player: moi, first: moi } : null;
    if (lobby.mulligan?.[moi]) return null;
    const redraw = mayMulligan(state, moi) && !bonneMain(state, moi);
    return { type: 'mulligan', player: moi, redraw, seed: newSeed() };
  }
  if (!state.turn.firstPlayer) return null;
  const facile = niveau === 'facile';
  // Facile : finit parfois son tour sans tout jouer, riposte une fois sur deux.
  if (facile && isOpenState(state) && state.turn.activePlayer === moi && state.turn.phase === 'main' && hasard() < 0.05) {
    return { type: 'endTurn', player: moi, at: Date.now() };
  }
  if (facile && state.window?.player === moi && hasard() < 0.5) return { type: 'passResponse', player: moi };
  const coup = meilleurCoup(state, moi, 0, hasard, facile ? 6 : 0, niveau === 'difficile');
  if (coup?.type === 'endTurn') return { ...coup, at: Date.now() };
  return coup;
}
