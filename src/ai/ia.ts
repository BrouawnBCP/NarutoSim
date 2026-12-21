// IA adverse du Dojo (chantier E) : joue un camp en mode assisté, seulement par des actions que le
// moteur accepte (`checkAction`). Elle ne triche pas : ses coups sont essayés dans des « mondes
// possibles » (`monde`), copies de l'état où l'ordre de son deck et les cartes cachées de
// l'adversaire (main, Soutiens face cachée, deck) sont redistribués au hasard ; elle ne connaît
// que la liste de deck adverse, publique. Elle juge une position par ce qu'un joueur voit.
//
// Niveaux : « facile » (jugement brouillé, finit parfois son tour trop tôt, riposte rarement),
// « normal » (meilleur coup immédiat, sans hasard), « difficile » (prévoit la suite de son tour,
// craint les attaques du tour adverse, garde Chakra et Soutiens pour riposter).

import { newSeed, type GameAction } from '../game/actions';
import { cardDef, isCharacter, isEx } from '../game/catalog';
import { cardRules, requirementsMet, targetCandidates, type TargetSpec } from '../game/effects';
import { currentDmg, currentPower, opponentOf, remainingHp } from '../game/queries';
import { cloneData } from '../game/clone';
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

/** Poids du jugement. `PROFIL_BASE` sert aux niveaux facile et normal ; le difficile a les siens,
 *  réglés par parties IA contre IA (scripts/regler-ia.mjs). */
export interface Profil {
  vie: number;
  main: number;
  mainAdverse: number;
  soutienCache: number;
  chakra: number;
  /** Part de la valeur d'un Personnage incliné perdue (il peut être attaqué) — niveaux simples. */
  risqueIncline: number;
  /** Part du DMG d'un attaquant encore prêt (pendant mon tour) : une attaque à venir. */
  attaquePossible: number;
  /** Valeur d'un Personnage : POW, DMG, HP restants, bonus EX. */
  persoPow: number;
  persoDmg: number;
  persoHp: number;
  persoEx: number;
  // ----- Difficile : le tour adverse -----
  /** Part de la valeur d'un Personnage incliné à la portée d'un attaquant adverse. */
  inclineMenace: number;
  /** Part de la valeur d'un Personnage incliné hors de portée. */
  inclineSur: number;
  /** Vie qui ne survit pas au DMG total adverse du prochain tour. */
  letal: number;
  /** Vie à 2 points ou moins de ce DMG total. */
  presqueLetal: number;
  /** Soutien caché de riposte payable avec les Chakra restants. */
  reserveRiposte: number;
  /** Part de la perte attendue face à un « K.O. all Characters » adverse probable. */
  balayage: number;
  /** Part de la perte attendue d'un attaquant face aux ripostes adverses probables. */
  risqueRiposte: number;
  // ----- Avantage de cartes et ordre des gestes -----
  /** Qualité de la main : part de la valeur des cartes en main (Personnages selon leurs stats,
   *  Soutiens selon leur valeur cachée). Très faible : départage la carte à reposer sans pousser
   *  l'IA à garder ses cartes (à 0.15, elle perdait : 90/200). */
  qualiteMain: number;
  /** Ordre : bonus aux gestes qui piochent, regardent ou filtrent, en phase principale. Principe des
   *  jeux de cartes : chercher l'information avant de s'engager (choisir ses coups sur la main finale). */
  ordreSelection: number;
}

export const PROFIL_BASE: Readonly<Profil> = Object.freeze({
  vie: 10,
  main: 4,
  mainAdverse: 2,
  soutienCache: 5,
  chakra: 3,
  risqueIncline: 0.35,
  attaquePossible: 0.6,
  persoPow: 0.8,
  persoDmg: 4,
  persoHp: 0.3,
  persoEx: 4,
  inclineMenace: 0.8,
  inclineSur: 0.1,
  letal: 400,
  presqueLetal: 60,
  reserveRiposte: 6,
  balayage: 0.6,
  risqueRiposte: 1,
  qualiteMain: 0.01,
  ordreSelection: 3,
});

/** Profil du niveau difficile, trouvé par la recherche de nuit (scripts/nuit-ia.mjs, 21/12, 598 essais,
 *  sans triche) : avec RECHERCHE_DIFFICILE, gagne 122/200 contre le réglage précédent. */
export const PROFIL_DIFFICILE: Readonly<Profil> = Object.freeze({
  vie: 9.474, main: 1.969, mainAdverse: 1.316, soutienCache: 9.328, chakra: 4.701, risqueIncline: 0.35,
  attaquePossible: 0.365, persoPow: 0.746, persoDmg: 4.106, persoHp: 0.306, persoEx: 4, inclineMenace: 0.503,
  inclineSur: 0.082, letal: 646.452, presqueLetal: 65.196, reserveRiposte: 11.308, balayage: 0.6, risqueRiposte: 0.636,
  qualiteMain: 0.01, ordreSelection: 3,
});

/** Profil en vigueur pendant un appel à `choisirAction` (le calcul est synchrone). */
let P: Readonly<Profil> = PROFIL_BASE;

function valeurPerso(state: GameState, uid: string): number {
  const def = cardDef(state.cards[uid].cardId);
  if (!def) return 0;
  return currentPower(state, uid) * P.persoPow + currentDmg(state, uid) * P.persoDmg + Math.max(0, remainingHp(state, uid)) * P.persoHp + (isEx(def) ? P.persoEx : 0);
}

/** Valeur d'une carte en main (avant le facteur `qualiteMain`). */
function valeurEnMain(cardId: string): number {
  const def = cardDef(cardId);
  if (!def) return 0;
  if (isCharacter(def)) return (def.pow ?? 0) * P.persoPow + (def.dmg ?? 0) * P.persoDmg + (def.hp ?? 0) * P.persoHp + (isEx(def) ? P.persoEx : 0);
  return def.support ? P.soutienCache : 0;
}

/** Ops qui piochent, regardent ou filtrent : de l'information avant de s'engager. */
const OPS_SELECTION = new Set(['draw', 'lookTop', 'putBack', 'reveal']);

/** Ce geste de phase principale pioche, regarde ou filtre-t-il ? */
function estSelection(state: GameState, a: GameAction): boolean {
  let effet: { ops: { k: string }[] } | undefined;
  if (a.type === 'activateAbility') effet = cardRules(state.cards[a.uid].cardId).abilities.find((x) => x.trigger === 'activateMain');
  else if (a.type === 'activateSupport') effet = cardRules(state.cards[a.uid].cardId).support;
  return !!effet?.ops.some((o) => OPS_SELECTION.has(o.k));
}

/**
 * Capacité sans coût qui pioche puis repose autant de cartes (Sasuke, Leader) : la main ne perd rien,
 * donc autant choisir ses coups après. Il faut de quoi piocher.
 */
function estFiltrageGratuit(state: GameState, a: GameAction, moi: PlayerId): boolean {
  if (a.type !== 'activateAbility') return false;
  const ab = cardRules(state.cards[a.uid].cardId).abilities.find((x) => x.trigger === 'activateMain');
  if (!ab || ab.cost > 0 || !ab.once) return false;
  const total = (k: 'draw' | 'putBack') => ab.ops.reduce((t, o) => t + (o.k === k ? o.n : 0), 0);
  const pioche = total('draw');
  return pioche > 0 && total('putBack') === pioche && ab.ops.every((o) => o.k === 'draw' || o.k === 'putBack') && state.players[moi].zones.deck.length > pioche;
}

/** Bonus d'ordre d'un geste pendant ma phase principale (0 ailleurs). */
function bonusOrdre(state: GameState, a: GameAction, moi: PlayerId): number {
  if (state.turn.activePlayer !== moi || state.turn.phase !== 'main' || state.window || state.pending?.length) return 0;
  return estSelection(state, a) ? P.ordreSelection : 0;
}

/** Ce Soutien peut-il servir de riposte pendant le tour adverse ? */
function estRiposte(state: GameState, uid: string): boolean {
  const t = cardDef(state.cards[uid].cardId)?.support?.timing;
  return t === 'opponentAttack' || t === 'quick' || t === 'supportActivated';
}

// ----- Cartes cachées de l'adversaire : ce que sa liste de deck (publique) laisse possible -----

/** Familles de Soutiens adverses qui changent mes décisions, reconnues sur le texte analysé. */
type Famille = 'balayage' | 'koIncline' | 'koUn' | 'interruption' | 'renvoi' | 'annulation';

function familles(cardId: string): Famille[] {
  const sup = cardRules(cardId).support;
  const t = cardDef(cardId)?.support?.timing;
  if (!sup || !t) return [];
  const res: Famille[] = [];
  const k = sup.ops.map((o) => o.k);
  if (k.includes('koAll')) res.push('balayage');
  if (k.includes('negateLink') && (t === 'supportActivated' || t === 'quick')) res.push('annulation');
  if (t === 'opponentAttack' || t === 'quick') {
    if (k.includes('koChosen')) res.push(sup.choose?.rested ? 'koIncline' : 'koUn');
    if (k.includes('interrupt')) res.push('interruption');
    if (k.includes('bounceChosen')) res.push('renvoi');
  }
  return res;
}

/**
 * Cartes encore inconnues de l'adversaire (main, Soutiens cachés, deck) d'après sa liste de deck,
 * moins ce qui est visible. Null si la liste n'est pas connue (partie sans avant-partie).
 */
function inconnuesAdverses(state: GameState, lui: PlayerId): string[] | null {
  const liste = state.lobby?.decks?.[lui]?.deck;
  if (!liste) return null;
  const reste = [...liste];
  const z = state.players[lui].zones;
  for (const uid of [...z.characters, ...z.trash, ...z.exclusion, ...z.support]) {
    const c = state.cards[uid];
    if (!c.faceUp && z.support.includes(uid)) continue;
    const i = reste.indexOf(c.cardId);
    if (i >= 0) reste.splice(i, 1);
  }
  return reste;
}

/** Probabilité qu'au moins une des `n` cartes cachées soit de cette famille. */
function probaFamille(inconnues: readonly string[], famille: Famille, n: number): number {
  if (!inconnues.length || n <= 0) return 0;
  const m = inconnues.filter((id) => familles(id).includes(famille)).length;
  if (!m) return 0;
  let pasUne = 1;
  for (let i = 0; i < n; i++) pasUne *= Math.max(0, (inconnues.length - m - i) / (inconnues.length - i));
  return 1 - pasUne;
}

/** Coût le plus bas d'un Soutien de cette famille dans la liste adverse. */
function coutFamille(inconnues: readonly string[], famille: Famille): number {
  const couts = inconnues.filter((id) => familles(id).includes(famille)).map((id) => cardDef(id)?.supportCost ?? 0);
  return couts.length ? Math.min(...couts) : Infinity;
}

/**
 * Perte attendue d'une attaque (niveau difficile) : ripostes adverses probables d'après ses Soutiens
 * cachés et ses Chakra (K.O. de l'attaquant incliné ou d'un de mes Personnages, attaque interrompue).
 */
function risqueAttaque(state: GameState, moi: PlayerId, attacker: string): number {
  const lui = opponentOf(moi);
  const inconnues = inconnuesAdverses(state, lui);
  if (!inconnues) return 0;
  const caches = state.players[lui].zones.support.filter((u) => !state.cards[u].faceUp).length;
  const chakra = availableChakra(state, lui);
  const proba = (f: Famille) => (coutFamille(inconnues, f) <= chakra ? probaFamille(inconnues, f, caches) : 0);
  const mesPersos = state.players[moi].zones.characters;
  let v = 0;
  if (mesPersos.includes(attacker)) {
    v += proba('koIncline') * valeurPerso(state, attacker);
    v += proba('renvoi') * valeurPerso(state, attacker) * 0.5;
  }
  const nonEx = mesPersos.filter((u) => !isEx(cardDef(state.cards[u].cardId))).map((u) => valeurPerso(state, u));
  if (nonEx.length) v += proba('koUn') * Math.max(...nonEx) * 0.5;
  v += proba('interruption') * currentDmg(state, attacker) * P.vie * 0.5;
  return v * P.risqueRiposte;
}

/** Probabilité que l'adversaire annule le Soutien que je viens d'activer (Kakashi, Shisui…). */
function probaAnnulation(state: GameState, moi: PlayerId): number {
  const lui = opponentOf(moi);
  if (state.window?.player !== lui || state.window.kind !== 'support') return 0;
  const inconnues = inconnuesAdverses(state, lui);
  if (!inconnues || coutFamille(inconnues, 'annulation') > availableChakra(state, lui)) return 0;
  const caches = state.players[lui].zones.support.filter((u) => !state.cards[u].faceUp).length;
  return probaFamille(inconnues, 'annulation', caches);
}

/**
 * Jugement plus fin (niveau difficile), pendant son propre tour : ce que l'adversaire pourra faire
 * au tour suivant (Personnages inclinés à sa portée, Vie en danger, « K.O. all »), et la riposte
 * gardée en réserve.
 */
function menaces(state: GameState, moi: PlayerId): number {
  const lui = opponentOf(moi);
  const pm = state.players[moi];
  const pl = state.players[lui];
  const prochain = state.turn.number + 1;
  // Attaquants adverses du prochain tour : Leader et Personnages déjà en jeu (redressés au Refresh).
  const attaquants = [...pl.zones.leader, ...pl.zones.characters].filter((u) => state.cards[u].cannotAttackTurn !== prochain);
  const powMax = Math.max(0, ...attaquants.map((u) => currentPower(state, u) - state.cards[u].powerModifier));
  const dmgTotal = attaquants.reduce((t, u) => t + currentDmg(state, u) - (state.cards[u].dmgModifier ?? 0), 0);
  let v = 0;
  for (const uid of pm.zones.characters) {
    if (!state.cards[uid].rested) continue;
    const c = valeurPerso(state, uid);
    // Les dégâts s'effacent en fin de tour : il est K.O. si un attaquant a assez de POW contre ses HP.
    const hp = cardDef(state.cards[uid].cardId)?.hp ?? 0;
    v -= powMax >= hp ? c * P.inclineMenace : c * P.inclineSur;
  }
  if (dmgTotal >= pm.life) v -= P.letal;
  else if (dmgTotal >= pm.life - 2) v -= P.presqueLetal;
  // Riposte en réserve : Soutiens cachés utilisables au tour adverse, payables avec les Chakra restants.
  let chakra = availableChakra(state, moi);
  const couts = pm.zones.support
    .filter((u) => !state.cards[u].faceUp && estRiposte(state, u))
    .map((u) => cardDef(state.cards[u].cardId)?.supportCost ?? 0)
    .sort((a, b) => a - b);
  for (const cout of couts) {
    if (cout > chakra) break;
    chakra -= cout;
    v += P.reserveRiposte;
  }
  // « K.O. all Characters » probable au tour adverse (main + 2 pioches + Soutiens cachés) : il ne
  // le jouera que si j'ai plus à perdre que lui.
  const inconnues = inconnuesAdverses(state, lui);
  if (inconnues) {
    const n = pl.zones.hand.length + 2 + pl.zones.support.filter((u) => !state.cards[u].faceUp).length;
    const p = probaFamille(inconnues, 'balayage', n);
    if (p > 0) {
      const mien = pm.zones.characters.reduce((t, u) => t + valeurPerso(state, u), 0);
      const sien = pl.zones.characters.reduce((t, u) => t + valeurPerso(state, u), 0);
      v -= p * Math.max(0, mien - sien) * P.balayage;
    }
  }
  return v;
}

export function evaluer(state: GameState, moi: PlayerId, fin = false): number {
  const lui = opponentOf(moi);
  if (state.gameOver) return state.gameOver.winner === moi ? 100000 : -100000;
  const pm = state.players[moi];
  const pl = state.players[lui];
  let v = (pm.life - pl.life) * P.vie;
  for (const uid of pm.zones.characters) {
    const c = valeurPerso(state, uid);
    v += c - (!fin && state.cards[uid].rested && state.turn.activePlayer === moi ? c * P.risqueIncline : 0);
  }
  for (const uid of pl.zones.characters) v -= valeurPerso(state, uid);
  v += pm.zones.hand.length * P.main - pl.zones.hand.length * P.mainAdverse;
  if (P.qualiteMain) for (const uid of pm.zones.hand) v += valeurEnMain(state.cards[uid].cardId) * P.qualiteMain;
  v += pm.zones.support.filter((u) => !state.cards[u].faceUp).length * P.soutienCache;
  v -= pl.zones.support.filter((u) => !state.cards[u].faceUp).length * P.soutienCache;
  v += availableChakra(state, moi) * P.chakra;
  if (pm.zones.deck.length < 4) v -= (4 - pm.zones.deck.length) * 8;
  // Attaques encore possibles ce tour : un coup de pouce (+POW, [Rush]) qui les rend possibles compte.
  if (state.turn.activePlayer === moi && state.turn.phase === 'main') {
    if (fin) v += menaces(state, moi);
    for (const uid of [...pm.zones.leader, ...pm.zones.characters]) {
      if (!state.cards[uid].rested && attackRefusal({ ...state, battle: undefined, chain: [], window: undefined, pending: undefined }, moi, uid) === null) {
        v += currentDmg(state, uid) * P.vie * P.attaquePossible;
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

// ----- Mondes possibles : l'IA ne voit pas ce qui est caché -----

/**
 * Une copie de l'état où ce que `moi` ne voit pas est redistribué au hasard : l'ordre de son deck, et
 * les cartes de l'adversaire en main, en Soutien face cachée et dans son deck (mêmes cartes au total :
 * sa liste de deck est publique). Les cartes d'un choix en attente, que `moi` voit, restent en place.
 */
function monde(state: GameState, moi: PlayerId, hasard: Hasard): GameState {
  const s = cloneData(state);
  const fixes = new Set((state.pending ?? []).flatMap((c) => c.candidates));
  const redistribuer = (uids: string[]) => {
    const libres = uids.filter((u) => !fixes.has(u));
    const ids = libres.map((u) => s.cards[u].cardId);
    for (let i = ids.length - 1; i > 0; i--) {
      const k = Math.floor(hasard() * (i + 1));
      [ids[i], ids[k]] = [ids[k], ids[i]];
    }
    libres.forEach((u, i) => (s.cards[u].cardId = ids[i]));
  };
  redistribuer([...s.players[moi].zones.deck]);
  const z = s.players[opponentOf(moi)].zones;
  redistribuer([...z.hand, ...z.support.filter((u) => !s.cards[u].faceUp), ...z.deck]);
  return s;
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
        // Difficile, pendant son tour : la carte à garder ou à reposer se juge sur la suite du tour.
        const prevoir = fin && R.choixPrevus && s.turn.activePlayer === moi;
        const meilleur = meilleurCoup(s, moi, prevoir ? 0 : 1, () => 0.5, 0, fin);
        if (meilleur?.type === 'chooseCards') uids = meilleur.uids;
      }
      const suivant = applyAction(s, { type: 'chooseCards', player: choix.player, uids });
      if (refuse(s, suivant)) break;
      s = suivant;
    } else if (s.window) {
      // Difficile, si réglé : l'adversaire répond avec les cartes qu'on lui prête dans ce monde.
      const qui = s.window.player;
      let a: GameAction | null = null;
      if (fin && profondeur === 0 && qui !== moi && R.reponsesAdverses) a = meilleurCoup(s, qui, 1, () => 0.5, 0, false);
      const suivant = applyAction(s, a ?? { type: 'passResponse', player: qui });
      s = refuse(s, suivant) ? applyAction(s, { type: 'passResponse', player: qui }) : suivant;
    } else break;
  }
  return s;
}

/** Gestes de la phase principale que le niveau difficile prolonge jusqu'à la fin du tour. */
const GESTES_DU_TOUR: readonly GameAction['type'][] = ['normalSummon', 'summonEx', 'setSupport', 'activateSupport', 'activateAbility', 'declareAttack', 'recovery', 'chooseCards'];

/**
 * Niveau difficile : après le coup essayé, la suite du tour jouée au mieux immédiat (quelques gestes).
 * Renvoie la meilleure note atteinte en chemin (on peut toujours s'arrêter) et la position de fin de
 * tour correspondante.
 */
function suiteDuTour(state: GameState, moi: PlayerId): { note: number; fin: GameState } {
  let s = state;
  let note = evaluer(s, moi, true);
  let fin = s;
  for (let i = 0; i < R.profondeurTour; i++) {
    if (s.gameOver || s.turn.activePlayer !== moi || !isOpenState(s)) break;
    const a = meilleurCoup(s, moi, 1, () => 0.5, 0, true);
    if (!a || a.type === 'endTurn') break;
    const apres = applyAction(s, a);
    if (refuse(s, apres)) break;
    s = jusquAuCalme(apres, moi, 1, true);
    const n = evaluer(s, moi, true);
    if (n > note) {
      note = n;
      fin = s;
    }
  }
  return { note, fin };
}

/** Note d'un coup ; `fin` : la position de fin de tour prévue (niveau difficile, phase principale). */
function essai(state: GameState, a: GameAction, moi: PlayerId, profondeur: number, fin: boolean): { note: number; finTour: GameState } {
  if (a.type === 'endTurn' || a.type === 'passResponse') {
    // Ne rien faire : la position telle quelle (après résolution, pour une riposte refusée).
    const s = a.type === 'passResponse' ? jusquAuCalme(applyAction(state, a), moi, 1, fin) : state;
    return { note: evaluer(s, moi, fin), finTour: s };
  }
  const apres = applyAction(state, a);
  if (refuse(state, apres)) return { note: -Infinity, finTour: state };
  let risque = fin && a.type === 'declareAttack' ? risqueAttaque(state, moi, a.attacker) : 0;
  // Soutien activé : l'adversaire peut l'annuler (Kakashi, Shisui…) ; on pèse les deux suites.
  if (fin && a.type === 'activateSupport') {
    const p = probaAnnulation(apres, moi);
    if (p > 0) {
      const annule = cloneData(apres);
      const lien = annule.chain[annule.chain.length - 1];
      if (lien) lien.negated = true;
      const avec = evaluer(jusquAuCalme(apres, moi, 1, fin), moi, fin);
      const sans = evaluer(jusquAuCalme(annule, moi, 1, fin), moi, fin);
      risque += p * Math.max(0, avec - sans);
    }
  }
  const calme = jusquAuCalme(apres, moi, profondeur, fin);
  if (fin && profondeur === 0 && GESTES_DU_TOUR.includes(a.type) && (a.type !== 'chooseCards' || R.choixPrevus)) {
    const suite = suiteDuTour(calme, moi);
    return { note: suite.note - risque, finTour: suite.fin };
  }
  return { note: evaluer(calme, moi, fin) - risque, finTour: calme };
}

function noteCoup(state: GameState, a: GameAction, moi: PlayerId, profondeur: number, fin: boolean): number {
  return essai(state, a, moi, profondeur, fin).note;
}

/** Meilleur coup de `moi` dans cette position, ou null s'il n'a rien à faire. `bruit` : écart aléatoire. */
function meilleurCoup(state: GameState, moi: PlayerId, profondeur: number, hasard: Hasard, bruit: number, fin = false): GameAction | null {
  const legales = actionsLegales(state, moi);
  if (!legales.length) return null;
  let meilleur: GameAction | null = null;
  let note = -Infinity;
  for (const a of legales) {
    let n = noteCoup(state, a, moi, profondeur, fin);
    // Préférer ne rien faire à égalité (évite de dépenser pour rien) ; un peu de hasard au niveau facile.
    if (a.type === 'endTurn' || a.type === 'passResponse') n += 0.5;
    n += bonusOrdre(state, a, moi);
    n += (hasard() - 0.5) * 2 * bruit;
    if (n > note) {
      note = n;
      meilleur = a;
    }
  }
  return meilleur;
}

/**
 * Tour suivant de l'adversaire joué dans un monde possible (avec les cartes qu'on lui y prête), mes
 * réponses comprises, jusqu'au début de mon prochain tour.
 */
function tourAdverse(state: GameState, moi: PlayerId): GameState {
  let s = applyAction(state, { type: 'endTurn', player: moi });
  for (let i = 0; i < 60 && !s.gameOver; i++) {
    if (s.turn.activePlayer === moi && isOpenState(s)) break;
    const qui = s.pending?.[0]?.player ?? s.window?.player ?? s.turn.activePlayer;
    const a = meilleurCoup(s, qui, 1, () => 0.5, 0, false);
    if (!a) break;
    const apres = applyAction(s, a);
    if (refuse(s, apres)) break;
    s = apres;
  }
  return s;
}

/** Réglages de la recherche (niveau difficile ; réglés par scripts/nuit-ia.mjs). */
export interface Recherche {
  /** Mondes possibles tirés pour noter chaque coup. */
  mondes: number;
  /** Meilleurs plans prolongés par le tour adverse simulé (0 = aucun). */
  plans: number;
  /** Gestes prévus après le coup essayé, dans le même tour. */
  profondeurTour: number;
  /** Part de la note du tour en cours gardée à côté de celle d'après le tour adverse. */
  poidsCourant: number;
  /** L'adversaire répond (riposte, annulation) avec les cartes qu'on lui prête dans chaque monde. */
  reponsesAdverses: boolean;
  /** Mulligan si la main a moins de ce nombre de Personnages qui apparaissent normalement. */
  mulliganMin: number;
  /** Les choix de cartes de son tour (carte reposée sur le deck…) sont jugés sur la suite du tour. */
  choixPrevus: boolean;
  /** Un filtrage gratuit (piocher puis reposer) se fait avant tout autre geste du tour. */
  filtrageDabord: boolean;
  // ----- Plan de tour -----
  /** Une victoire prévue est rejouée dans ce nombre de mondes où l'adversaire riposte (0 = non). */
  mondesLetal: number;
  /** Part de ces mondes à gagner pour se lancer sans autre réflexion. */
  seuilLetal: number;
  /** L'objectif du tour (gagner, défendre, avantage, construire) ajuste les poids du jugement. */
  objectifs: boolean;
}

export const RECHERCHE_DIFFICILE: Readonly<Recherche> = Object.freeze({
  mondes: 2,
  plans: 6,
  profondeurTour: 5,
  poidsCourant: 0.373,
  reponsesAdverses: false,
  mulliganMin: 2,
  choixPrevus: true,
  filtrageDabord: true,
  mondesLetal: 6,
  seuilLetal: 0.5,
  objectifs: true,
});

const RECHERCHE_SIMPLE: Readonly<Recherche> = Object.freeze({ ...RECHERCHE_DIFFICILE, mondes: 1, plans: 0, reponsesAdverses: false, mondesLetal: 0, objectifs: false });

/** Recherche en vigueur pendant un appel à `choisirAction`. */
let R: Readonly<Recherche> = RECHERCHE_SIMPLE;

// ---------------------------------------------------------------------------------------------
// Chemin de pensée du niveau difficile. Avant chaque geste de son tour, dans cet ordre :
//   1. s'informer (filtrage gratuit) ;
//   2. mesurer le danger et choisir l'objectif du tour, qui ajuste le jugement ;
//   3. comparer les coups possibles, chacun prolongé jusqu'à la fin du tour ;
//   4. une victoire en vue : vérifier qu'elle tient malgré les ripostes, et se lancer ;
//   5. sinon départager les meilleurs coups sur le tour adverse simulé.
// Le chemin est refait à chaque geste : garder le plan du geste d'avant, à la lettre (181/400) ou
// par un simple avantage (gain des étapes 2 et 4 annulé), faisait perdre des parties.

export type Objectif = 'gagner' | 'defendre' | 'avantage' | 'construire';

/** DMG total que `p` peut infliger au plus à son prochain tour avec ce qu'il a déjà en jeu. */
function dmgEnJeu(state: GameState, p: PlayerId): number {
  const z = state.players[p].zones;
  return [...z.leader, ...z.characters].reduce((t, u) => t + currentDmg(state, u) - (state.cards[u].dmgModifier ?? 0), 0);
}

/** Objectif du tour, d'après le danger immédiat, la course à la Vie et le terrain. */
export function objectifDuTour(state: GameState, moi: PlayerId): Objectif {
  const lui = opponentOf(moi);
  const danger = dmgEnJeu(state, lui) / Math.max(1, state.players[moi].life);
  const pression = dmgEnJeu(state, moi) / Math.max(1, state.players[lui].life);
  if (pression >= 0.6 && pression >= danger) return 'gagner';
  if (danger >= 0.6) return 'defendre';
  const terrain = (p: PlayerId) => state.players[p].zones.characters.reduce((t, u) => t + valeurPerso(state, u), 0);
  return terrain(lui) > terrain(moi) ? 'avantage' : 'construire';
}

/** Ce que chaque objectif change au jugement (facteurs sur les poids). */
const AJUSTEMENTS: Readonly<Record<Objectif, Partial<Record<keyof Profil, number>>>> = {
  gagner: { vie: 1.25, attaquePossible: 1.2, reserveRiposte: 0.8 },
  defendre: { reserveRiposte: 1.3, soutienCache: 1.15, inclineMenace: 1.3, presqueLetal: 1.5 },
  avantage: { main: 1.25, mainAdverse: 1.25, persoDmg: 1.15, persoPow: 1.15 },
  construire: { soutienCache: 1.1, persoDmg: 1.1, main: 1.1 },
};

function profilPour(objectif: Objectif, base: Readonly<Profil>): Readonly<Profil> {
  const res: Profil = { ...base };
  for (const [k, f] of Object.entries(AJUSTEMENTS[objectif]) as [keyof Profil, number][]) res[k] = base[k] * f;
  return res;
}

/** Le geste `a` puis le reste du tour, l'adversaire ripostant avec les cartes prêtées dans ce monde. */
function tourAvecRipostes(state: GameState, a: GameAction, moi: PlayerId): GameState {
  let s = applyAction(state, a);
  for (let i = 0; i < 60 && !s.gameOver; i++) {
    const qui = s.pending?.[0]?.player ?? s.window?.player ?? s.turn.activePlayer;
    const suite = meilleurCoup(s, qui, 1, () => 0.5, 0, qui === moi);
    if (!suite || suite.type === 'endTurn') break;
    const apres = applyAction(s, suite);
    if (refuse(s, apres)) break;
    s = apres;
  }
  return s;
}

/** Au-delà : la note vient d'une partie gagnée dans au moins un des mondes essayés. */
const NOTE_VICTOIRE = 20000;

/**
 * Décision au sommet : chaque coup permis est noté dans quelques mondes possibles (moyenne) ; au
 * niveau difficile, pendant sa phase principale, les meilleurs plans sont prolongés par le tour
 * adverse joué dans chaque monde, et départagés sur la position au début de son prochain tour.
 */
function decider(state: GameState, moi: PlayerId, niveau: NiveauIA, hasard: Hasard): GameAction | null {
  const legales = actionsLegales(state, moi);
  if (!legales.length) return null;
  if (legales.length === 1) return legales[0];
  // S'informer avant de s'engager : un filtrage gratuit passe avant tout autre geste du tour.
  if (niveau !== 'facile' && R.filtrageDabord) {
    const gratuit = legales.find((a) => estFiltrageGratuit(state, a, moi));
    if (gratuit) return gratuit;
  }
  const principale = state.turn.activePlayer === moi && isOpenState(state) && state.turn.phase === 'main';
  if (principale && R.objectifs) {
    P = profilPour(objectifDuTour(state, moi), P);
  }
  const { mondes: nm, plans } = R;
  const fin = niveau === 'difficile';
  const bruit = niveau === 'facile' ? 6 : 0;
  const mondes = Array.from({ length: nm }, () => monde(state, moi, hasard));
  const notes = legales.map((a) => {
    const essais = mondes.map((w) => essai(w, a, moi, 0, fin));
    let n = essais.reduce((t, e) => t + e.note, 0) / essais.length;
    if (a.type === 'endTurn' || a.type === 'passResponse') n += 0.5;
    n += bonusOrdre(state, a, moi);
    n += (hasard() - 0.5) * 2 * bruit;
    return { a, n, fins: essais.map((e) => e.finTour) };
  });
  notes.sort((x, y) => y.n - x.n);
  if (!plans || !principale) return notes[0].a;
  if (notes[0].n >= NOTE_VICTOIRE) {
    if (!R.mondesLetal) {
      if (notes[0].n >= 50000) return notes[0].a;
    } else {
      // Victoire en vue : tient-elle si l'adversaire riposte ? On garde la ligne la plus sûre.
      const essaisLetal = Array.from({ length: R.mondesLetal }, () => monde(state, moi, hasard));
      let sure = notes[0];
      let gagnes = -1;
      for (const r of notes.filter((x) => x.n >= NOTE_VICTOIRE).slice(0, 5)) {
        const fins = essaisLetal.map((w) => tourAvecRipostes(w, r.a, moi));
        const g = fins.filter((f) => f.gameOver?.winner === moi).length;
        if (g > gagnes) [sure, gagnes] = [r, g];
        // Pas sûre : la ligne est jugée sur ce qu'il reste une fois les ripostes passées.
        r.fins = fins;
        r.n = fins.reduce((t, f) => t + Math.max(-1000, Math.min(1000, evaluer(f, moi, true))), 0) / fins.length;
      }
      if (gagnes >= R.seuilLetal * R.mondesLetal) return sure.a;
      notes.sort((x, y) => y.n - x.n);
    }
  }
  // Plans retenus : les meilleurs, et toujours « finir le tour maintenant » pour comparaison.
  const retenus = notes.slice(0, plans);
  const fin0 = notes.find((x) => x.a.type === 'endTurn');
  if (fin0 && !retenus.includes(fin0)) retenus.push(fin0);
  let meilleur = retenus[0];
  let note = -Infinity;
  for (const r of retenus) {
    if (r.n === -Infinity) continue;
    const apres = r.fins.map((f) => evaluer(tourAdverse(f, moi), moi, false));
    // La note du tour en cours compte encore un peu (le monde tiré au hasard est bruité).
    const n = apres.reduce((t, v) => t + v, 0) / apres.length + R.poidsCourant * r.n + (r.a.type === 'endTurn' ? 0.5 : 0) + bonusOrdre(state, r.a, moi);
    if (n > note) {
      note = n;
      meilleur = r;
    }
  }
  return meilleur.a;
}

// ---------------------------------------------------------------------------------------------
// Point d'entrée.

/** Main jouable : au moins 2 Personnages qui apparaissent normalement. */
function bonneMain(state: GameState, moi: PlayerId): boolean {
  const n = state.players[moi].zones.hand.filter((u) => {
    const def = cardDef(state.cards[u].cardId);
    return isCharacter(def) && !isEx(def);
  }).length;
  return n >= R.mulliganMin;
}

/**
 * Prochaine action de l'IA qui joue `moi`, ou null si ce n'est pas à elle d'agir (tour adverse sans
 * fenêtre de réponse, choix qui revient à l'adversaire, partie finie, dés pas encore lancés).
 */
export function choisirAction(
  state: GameState,
  moi: PlayerId,
  niveau: NiveauIA = 'normal',
  hasard: Hasard = Math.random,
  options: { profil?: Readonly<Profil>; recherche?: Partial<Recherche> } = {},
): GameAction | null {
  const avant = [P, R] as const;
  const difficile = niveau === 'difficile';
  P = options.profil ?? (difficile ? PROFIL_DIFFICILE : PROFIL_BASE);
  R = { ...(difficile ? RECHERCHE_DIFFICILE : RECHERCHE_SIMPLE), ...options.recherche };
  try {
    return choisirAvecProfil(state, moi, niveau, hasard);
  } finally {
    [P, R] = avant;
  }
}

function choisirAvecProfil(state: GameState, moi: PlayerId, niveau: NiveauIA, hasard: Hasard): GameAction | null {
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
  const coup = decider(state, moi, niveau, hasard);
  if (coup?.type === 'endTurn') return { ...coup, at: Date.now() };
  return coup;
}
