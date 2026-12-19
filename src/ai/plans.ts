// IA Difficile : le plan de jeu de chacun de ses quatre decks, d'après les fiches de stratégie (ce qu'elle
// garde, pose, protège, choisit et attend). Un plan ne fait que pencher les choix de la conduite commune :
// la condition et le coût des effets restent vérifiés (./effects.ts), la recherche d'une victoire passe
// avant lui, et il ne lit que ce qu'un joueur verrait. Un Leader sans plan garde la conduite commune.

import { getCard } from '../cards/cardData';
import { canAttack, justPlayedNoRush } from '../legacy-op/game/reducer';
import type { GameState, PlayerId } from '../legacy-op/game/types';
import { currentPower, hasKeyword, usedThisTurn } from '../legacy-op/rules/cardRules';
import { canFinish, holdValue } from './medium';
import type { DeckPlan } from './planContext';

/**
 * Réglages des plans, mesurés par des parties de la conduite sans simulation contre la conduite commune
 * (1 : règle suivie). Écartés parce qu'ils faisaient perdre : brader les Personnages ramenables de Gunko,
 * choisir la réanimation selon son effet d'arrivée, garder les équipiers de Xebec au prix du reste.
 */
export const PLAN = {
  franky: { stage: 1, hardcast: 1, hold: 1, engines: 0.5, search: 1, family: 1, early: 0.9, ahead: 1.2, life: 1, character: 1 },
  rocks: { discard: 1, xebec: 1, keep: 15, deck: 1, early: 0.8, leader: 1, life: 1, character: 1 },
  gunko: { discard: 1, mulligan: 1, hold: 1, plays: 1, deck: 1, reanimate: 1, protect: 0.35, keyword: 1, targets: 1, search: 1, shamrock: 1.3, leader: 1, life: 1, character: 1 },
  luffy: { discard: 1, combo: 1, hold: 1, ramp: 1, protect: 0.6, search: 1, leader: 1.2, life: 1.2, character: 0.9 },
};

const opponentOf = (p: PlayerId): PlayerId => (p === 'p1' ? 'p2' : 'p1');
const zonesOf = (state: GameState, p: PlayerId) => state.players[p].zones;
const idOf = (state: GameState, uid: string) => state.cards[uid]?.cardId ?? '';
const dataOf = (state: GameState, uid: string) => getCard(idOf(state, uid));
const costOf = (state: GameState, uid: string) => dataOf(state, uid)?.cost ?? 0;
const find = (state: GameState, uids: string[], ...ids: string[]) => uids.filter((u) => ids.includes(idOf(state, u)));
const has = (state: GameState, uids: string[], ...ids: string[]) => uids.some((u) => ids.includes(idOf(state, u)));
const activeDon = (state: GameState, p: PlayerId) => zonesOf(state, p).cost.filter((u) => !state.cards[u].rested).length;
const restedDon = (state: GameState, p: PlayerId) => zonesOf(state, p).cost.filter((u) => state.cards[u].rested).length;
/** Toutes ses DON!! sur le terrain, données ou non. */
function fieldDon(state: GameState, p: PlayerId): number {
  const z = zonesOf(state, p);
  return z.cost.length + [...z.leader, ...z.characters].reduce((s, u) => s + state.cards[u].attachedDon.length, 0);
}
/** Cartes de la main qui peuvent encore attaquer ce tour-ci. */
function ready(state: GameState, me: PlayerId): string[] {
  if (state.turn.activePlayer !== me) return [];
  const calm = { ...state, pending: [], battle: undefined };
  const z = zonesOf(state, me);
  return [...z.leader, ...z.characters].filter((u) => !canAttack(calm, me, u));
}
/** La partie peut se finir ce tour-ci : le plan s'efface. */
const finishing = (state: GameState, me: PlayerId) => state.turn.activePlayer === me && canFinish(state, me, ready(state, me));
/** Rang d'une carte parmi ses exemplaires de la main (0 : le premier). */
const copy = (state: GameState, me: PlayerId, uid: string) => find(state, zonesOf(state, me).hand, idOf(state, uid)).indexOf(uid);
/** La meilleure note d'abord ; à égalité, l'ordre proposé. */
const byScore = (pool: string[], score: (uid: string) => number) => {
  const marks = new Map(pool.map((u) => [u, score(u)]));
  return [...pool].sort((a, b) => marks.get(b)! - marks.get(a)!);
};
/** Ce qu'on défausse : les cartes les moins précieuses à garder, d'après le plan. */
const discards = (state: GameState, step: { kind: string }, pool: string[]) =>
  step.kind === 'trashFromHand' || step.kind === 'handToDeck' ? byScore(pool, (u) => -holdValue(state, u)) : null;
const isType = (state: GameState, uid: string, type: string) => !!dataOf(state, uid)?.subTypes.includes(type);

// ---------- Franky (vert / violet) : faire tourner ses Terrains ----------

const FRANKY = {
  leader: 'OP18-021',
  sunny: 'OP18-075',
  shark: 'OP18-076',
  horse: 'OP18-077',
  merry: 'OP18-078',
  nami: 'EB02-017',
  iceburg: 'OP18-061',
  robin: 'OP18-031',
  duo: 'EB02-035',
  family: 'OP18-072',
  franky: 'OP18-034',
  luffy9: 'OP18-118',
};

/** DON!! épuisées qu'il y aura à donner : les présentes, celle du Terrain, et le prix des Personnages à poser. */
function donToGive(state: GameState, me: PlayerId): number {
  const spend = zonesOf(state, me).hand.reduce((s, u) => s + (dataOf(state, u)?.category === 'character' ? costOf(state, u) : 0), 0);
  return restedDon(state, me) + 1 + Math.min(Math.max(0, activeDon(state, me) - 1), spend);
}

/** Ce que ce Terrain apporterait s'il arrivait maintenant ; à défaut d'attaque à servir, la défense. */
function stageScore(state: GameState, me: PlayerId, uid: string): number {
  const attackers = ready(state, me);
  const z = zonesOf(state, me);
  const theirs = zonesOf(state, opponentOf(me)).characters;
  const strawHat = (u: string) => isType(state, u, 'Straw Hat Crew');
  switch (idOf(state, uid)) {
    case FRANKY.merry:
      // La DON!! épuisée que le Terrain ajoute à son arrivée s'y donne aussi.
      return attackers.length ? 10 + Math.min(donToGive(state, me), attackers.length, 4) * 14 : 4;
    case FRANKY.sunny:
      return state.turn.activePlayer === me && activeDon(state, me) >= 3 && z.characters.some((u) => state.cards[u].rested && strawHat(u) && currentPower(state, state.cards[u]) <= 7000)
        ? 62
        : 6;
    case FRANKY.horse:
      return theirs.some((u) => state.cards[u].rested) && z.characters.some((u) => strawHat(u) && justPlayedNoRush(state, state.cards[u])) ? 56 : 5;
    case FRANKY.shark:
      return 34 + (z.life.length <= 2 ? 10 : 0) + Math.min(z.characters.length, 2) * 3;
    default:
      return 0;
  }
}

const franky: DeckPlan = {
  style(state, me) {
    const w = PLAN.franky;
    const total = (p: PlayerId) => zonesOf(state, p).characters.reduce((s, u) => s + (dataOf(state, u)?.power ?? 0), 0);
    const mine = zonesOf(state, me).characters.length;
    // Terrain adverse maîtrisé : place à l'attaque ; avant cela, le développement.
    const ahead = mine >= 2 && total(me) >= total(opponentOf(me)) + 8000;
    return { leader: ahead ? w.ahead : fieldDon(state, me) <= 5 ? w.early : 1, life: w.life, character: w.character };
  },
  hold(state, me, uid, base) {
    if (!PLAN.franky.hold) return base;
    const z = zonesOf(state, me);
    const id = idOf(state, uid);
    if (dataOf(state, uid)?.category === 'stage') {
      // Un Requin de côté pour la défense ; les doublons servent de Contre.
      if (id === FRANKY.shark && copy(state, me, uid) === 0 && !has(state, z.stage, FRANKY.shark)) return base + 14;
      return base - copy(state, me, uid) * 5;
    }
    if (id === FRANKY.luffy9 || id === FRANKY.franky) return base + 8;
    if (id === FRANKY.robin) return base + 6;
    return base;
  },
  board(state, _me, uid, base) {
    const id = idOf(state, uid);
    return base + (id === FRANKY.robin ? 20 : id === FRANKY.duo || id === FRANKY.luffy9 ? 10 : 0) * PLAN.franky.engines;
  },
  play(state, me, uid, value) {
    if (PLAN.franky.hardcast && dataOf(state, uid)?.category === 'stage') return { value: franky.forbid!(state, me, uid) ? 0 : value * 0.5 };
    return { value };
  },
  forbid(state, me, uid) {
    if (!PLAN.franky.hardcast || dataOf(state, uid)?.category !== 'stage') return false;
    const z = zonesOf(state, me);
    const leader = state.cards[z.leader[0]];
    // Le Leader pose le même Terrain pour une seule DON!! ; sinon le dernier reste un Contre.
    if (!usedThisTurn(state, leader, 'Activate: Main') && fieldDon(state, me) >= 1) return true;
    return z.hand.filter((u) => dataOf(state, u)?.category === 'stage').length <= 1 && z.stage.length > 0;
  },
  activate(state, me, uid) {
    // La Franky Family sacrifie un Terrain : seulement un Terrain déjà exploité.
    if (!PLAN.franky.family || idOf(state, uid) !== FRANKY.family) return true;
    const stage = zonesOf(state, me).stage[0];
    return !stage || state.cards[stage].rested || finishing(state, me);
  },
  rank(state, me, step, pool) {
    if (PLAN.franky.stage && step.kind === 'playFromDeck' && pool.every((u) => dataOf(state, u)?.category === 'stage')) {
      return byScore(pool, (u) => stageScore(state, me, u));
    }
    if (PLAN.franky.search && step.kind === 'search') {
      const z = zonesOf(state, me);
      const seen = [...z.hand, ...z.stage, ...z.characters];
      const stages = z.hand.filter((u) => dataOf(state, u)?.category === 'stage').length;
      return byScore(pool, (u) => {
        const id = idOf(state, u);
        const owned = has(state, seen, id) ? -25 : 0;
        if (dataOf(state, u)?.category === 'stage') return (stages < 2 ? 70 : 25) + (id === FRANKY.shark ? 15 : id === FRANKY.merry ? 8 : 0) + owned;
        return 20 + costOf(state, u) * 5 + (id === FRANKY.robin ? 25 : id === FRANKY.franky ? 20 : 0) + owned;
      });
    }
    return pool;
  },
};

// ---------- Rocks (bleu) : piocher, défausser le superflu, poser Xebec avec son équipage ----------

const ROCKS = {
  leader: 'OP17-039',
  buckin: 'OP08-051',
  kyo: 'OP17-045',
  boa: 'EB05-028',
  kaido: 'OP17-042',
  gloriosa: 'OP17-046',
  linlin: 'OP17-049',
  stussy: 'OP17-054',
  shiki: 'OP17-048',
  newgate: 'OP17-040',
  xebec: 'OP17-118',
};

/** Ce qu'apporterait cet équipier posé gratuitement par Xebec, vu la table. */
function pieceValue(state: GameState, me: PlayerId, uid: string): number {
  const them = zonesOf(state, opponentOf(me));
  const z = zonesOf(state, me);
  const id = idOf(state, uid);
  const under = (cost: number) => them.characters.some((u) => costOf(state, u) <= cost);
  let value = 6 + costOf(state, uid) * 7 + (dataOf(state, uid)?.power ?? 0) / 400;
  if (id === ROCKS.gloriosa) value += under(5) ? 40 : 6;
  if (id === ROCKS.stussy) value += under(6) ? 22 : 0;
  if (id === ROCKS.linlin) value += 22;
  if (id === ROCKS.newgate) value += 14;
  if (id === ROCKS.shiki) value += them.characters.some((u) => state.cards[u].rested) ? 22 : 8;
  if (id === ROCKS.kaido) value += them.characters.length && z.hand.filter((u) => u !== uid && isType(state, u, 'Rocks Pirates')).length >= 3 ? 20 : 4;
  if (id === ROCKS.boa) value += them.hand.length >= 9 ? 30 : 0;
  if (hasKeyword(state, state.cards[uid], 'Blocker') && z.life.length <= 2) value += 15;
  return value;
}

/** Équipiers de la main que Xebec peut poser. */
const crew = (state: GameState, me: PlayerId) =>
  zonesOf(state, me).hand.filter((u) => dataOf(state, u)?.category === 'character' && idOf(state, u) !== ROCKS.xebec && isType(state, u, 'Rocks Pirates') && costOf(state, u) <= 9);

/** Les deux (au plus) meilleurs à poser ensemble : noms différents, 9 de coût en tout. */
function bestCrew(state: GameState, me: PlayerId, pool: string[], taken: string[] = []): { value: number; uids: string[] } {
  let best = { value: 0, uids: [] as string[] };
  const spent = taken.reduce((s, u) => s + costOf(state, u), 0);
  const names = new Set(taken.map((u) => dataOf(state, u)?.name));
  const fit = pool.filter((u) => !taken.includes(u) && costOf(state, u) <= 9 - spent && !names.has(dataOf(state, u)?.name));
  const values = new Map(fit.map((u) => [u, pieceValue(state, me, u)]));
  for (let i = 0; i < fit.length; i++) {
    const a = fit[i];
    if (values.get(a)! > best.value) best = { value: values.get(a)!, uids: [a] };
    if (taken.length) continue;
    for (const b of fit.slice(i + 1)) {
      if (costOf(state, a) + costOf(state, b) > 9 || dataOf(state, a)?.name === dataOf(state, b)?.name) continue;
      const value = values.get(a)! + values.get(b)!;
      if (value > best.value) best = { value, uids: [a, b] };
    }
  }
  return best;
}

const rocks: DeckPlan = {
  style(state, me) {
    const w = PLAN.rocks;
    // Les premières Vies se laissent prendre : les cartes servent à se développer.
    const early = zonesOf(state, me).life.length >= 4 && fieldDon(state, me) <= 6;
    return { leader: w.leader, life: early ? w.early : w.life, character: w.character };
  },
  hold(state, me, uid, base) {
    // Le premier Xebec 10 se garde pour son tour.
    return idOf(state, uid) === ROCKS.xebec && copy(state, me, uid) === 0 ? base + PLAN.rocks.keep : base;
  },
  board(state, _me, uid, base) {
    return base + (idOf(state, uid) === ROCKS.kyo ? 10 : 0);
  },
  play(state, me, uid, value) {
    if (!PLAN.rocks.xebec || idOf(state, uid) !== ROCKS.xebec) return { value };
    if (rocks.forbid!(state, me, uid)) return { value: 0 };
    const best = bestCrew(state, me, crew(state, me));
    return { value: best.uids.length ? value - 20 + best.value * 0.7 : value * 0.25 };
  },
  forbid(state, me, uid) {
    // Sans personne à emmener, Xebec attend (sauf s'il faut un corps).
    if (!PLAN.rocks.xebec || idOf(state, uid) !== ROCKS.xebec) return false;
    return !crew(state, me).length && zonesOf(state, me).life.length > 1;
  },
  skip(state, me, effect) {
    // Deck presque vide : ne plus piocher avec le Leader.
    return !!PLAN.rocks.deck && idOf(state, effect.uid) === ROCKS.leader && zonesOf(state, me).deck.length <= 5;
  },
  rank(state, me, step, pool, effect) {
    if (PLAN.rocks.discard && discards(state, step, pool)) return discards(state, step, pool)!;
    if (PLAN.rocks.xebec && step.kind === 'playFromDeck' && idOf(state, effect.uid) === ROCKS.xebec) {
      const first = bestCrew(state, me, pool).uids;
      return byScore(pool, (u) => (first.includes(u) ? 1000 : 0) + pieceValue(state, me, u));
    }
    return pool;
  },
};

// ---------- Gunko (violet / noir) : la Trash comme seconde main, Shamrock au plus tôt ----------

const GUNKO = {
  leader: 'OP18-060',
  gunko: 'OP18-084',
  cerberus: 'OP18-085',
  violet: 'OP18-064',
  black: 'OP18-083',
  sommers: 'OP18-088',
  shamrock: 'OP18-119',
  sleeptids: 'OP18-093',
  late: 'OP18-095',
  abyss: 'OP18-097',
};

/** Personnages qui reviennent d'eux-mêmes après un K.O. */
const REVIVES = [GUNKO.violet, GUNKO.black, GUNKO.sommers, GUNKO.shamrock];

const onBoard = (state: GameState, me: PlayerId, id: string) => has(state, [...zonesOf(state, me).characters, ...zonesOf(state, me).stage], id);

const gunko: DeckPlan = {
  style(state, me) {
    const w = PLAN.gunko;
    return { leader: onBoard(state, me, GUNKO.shamrock) ? w.shamrock : w.leader, life: w.life, character: w.character };
  },
  mulligan(state, me) {
    if (!PLAN.gunko.mulligan) return undefined;
    const hand = zonesOf(state, me).hand;
    if (!has(state, hand, GUNKO.shamrock, GUNKO.abyss, GUNKO.gunko, GUNKO.late)) return false;
    return has(state, hand, GUNKO.gunko, GUNKO.late) && hand.filter((u) => costOf(state, u) >= 8).length <= 2 ? true : undefined;
  },
  hold(state, me, uid, base) {
    if (!PLAN.gunko.hold) return base;
    const z = zonesOf(state, me);
    const id = idOf(state, uid);
    const rank = copy(state, me, uid);
    if (id === GUNKO.shamrock) return onBoard(state, me, id) || rank > 0 ? base : base + 60;
    if (id === GUNKO.abyss) return z.stage.length || rank > 0 ? base - 8 : base + 30;
    if (id === GUNKO.cerberus) return rank === 0 && (onBoard(state, me, GUNKO.shamrock) || has(state, z.hand, GUNKO.shamrock)) ? base + 18 : base;
    return base;
  },
  board(state, _me, uid, base) {
    const id = idOf(state, uid);
    return base + (id === GUNKO.gunko ? 20 : id === GUNKO.shamrock ? 25 : 0);
  },
  protect(state, _me, uid) {
    return REVIVES.includes(idOf(state, uid)) ? PLAN.gunko.protect : 1;
  },
  play(state, me, uid, value) {
    if (!PLAN.gunko.plays) return { value };
    if (gunko.forbid!(state, me, uid)) return { value: 0 };
    const id = idOf(state, uid);
    if (id === GUNKO.shamrock && !onBoard(state, me, id)) return { value: value + 45 };
    if (id === GUNKO.abyss) return { value: value + 20 };
    return { value };
  },
  forbid(state, me, uid) {
    const id = idOf(state, uid);
    const z = zonesOf(state, me);
    // Deck presque vide : plus de recherche ni de meule.
    if (PLAN.gunko.deck && z.deck.length <= 6 && [GUNKO.gunko, GUNKO.late, GUNKO.abyss].includes(id)) return true;
    // Cerberus attend Shamrock (en jeu, ou jouable ce tour-ci).
    if (!PLAN.gunko.plays || id !== GUNKO.cerberus || onBoard(state, me, GUNKO.shamrock)) return false;
    const price = 8 - (has(state, z.stage, GUNKO.abyss) ? 1 : 0) + 1;
    return !(has(state, z.hand, GUNKO.shamrock) && activeDon(state, me) >= price) && z.life.length > 1;
  },
  skip(state, me, effect) {
    if (!PLAN.gunko.reanimate || effect.timing !== 'On K.O.' || !REVIVES.includes(idOf(state, effect.uid))) return false;
    const z = zonesOf(state, me);
    const id = idOf(state, effect.uid);
    // Revenir fait piocher deux cartes avec le Leader.
    if (z.deck.length <= 3) return true;
    // Une DON!! de moins retarderait Shamrock.
    if (id === GUNKO.violet) return has(state, z.hand, GUNKO.shamrock) && !onBoard(state, me, GUNKO.shamrock) && fieldDon(state, me) <= 7;
    // « Défausser 2 cartes » : jamais Shamrock ni le Terrain encore à poser.
    const spare = z.hand.filter((u) => !(idOf(state, u) === GUNKO.shamrock && !onBoard(state, me, GUNKO.shamrock) && copy(state, me, u) === 0) && !(idOf(state, u) === GUNKO.abyss && !z.stage.length));
    return id !== GUNKO.shamrock && spare.length < 2;
  },
  rank(state, me, step, pool) {
    if (PLAN.gunko.discard && discards(state, step, pool)) return discards(state, step, pool)!;
    const z = zonesOf(state, me);
    if (PLAN.gunko.targets && step.kind === 'status' && step.side === 'opponent') return byScore(pool, (u) => currentPower(state, state.cards[u]));
    if (PLAN.gunko.search && step.kind === 'search') {
      return byScore(pool, (u) => {
        const id = idOf(state, u);
        const owned = has(state, [...z.hand, ...z.characters], id) ? -30 : 0;
        return (id === GUNKO.shamrock ? 90 : id === GUNKO.gunko ? 30 : 20 + costOf(state, u)) + owned;
      });
    }
    return pool;
  },
  moves(state, me, picked, moves) {
    if (!PLAN.gunko.keyword) return moves;
    const them = zonesOf(state, opponentOf(me));
    const fresh = picked.some((u) => justPlayedNoRush(state, state.cards[u]));
    const blocker = them.characters.some((u) => !state.cards[u].rested && hasKeyword(state, state.cards[u], 'Blocker'));
    const order = fresh ? ['Rush', 'Unblockable', 'Banish'] : blocker || !them.life.length ? ['Unblockable', 'Banish', 'Rush'] : ['Banish', 'Unblockable', 'Rush'];
    const rank = (m: (typeof moves)[number]) => (m.ops[0]?.op === 'keyword' ? order.indexOf(m.ops[0].keywords[0]) : order.length);
    return [...moves].sort((a, b) => rank(a) - rank(b));
  },
};

// ---------- Luffy (rouge / violet) : accélérer, presser le Leader, puis le tour supplémentaire ----------

const LUFFY = {
  leader: 'ST10-002',
  robin: 'EB05-033',
  yamato: 'OP17-074',
  juurou: 'OP05-067',
  bentham: 'EB01-061',
  zoro: 'EB04-007',
  roger: 'P-107',
  luffy10: 'OP05-119',
};

/**
 * Le tour supplémentaire vaut-il de rendre ses autres Personnages au deck ? Oui si Nico Robin peut
 * rendre les DON!! derrière (l'adversaire en a 8 ou plus), si ses Vies sont presque parties, ou s'il y a
 * peu à perdre.
 */
export function comboWorth(state: GameState, me: PlayerId): boolean {
  const z = zonesOf(state, me);
  const them = opponentOf(me);
  if (has(state, z.hand, LUFFY.robin) && fieldDon(state, them) >= 8) return true;
  if (zonesOf(state, them).life.length <= 1) return true;
  return z.characters.reduce((s, u) => s + 10 + costOf(state, u) * 7, 0) <= 40;
}

/** Luffy 10 est en main, ses 10 DON!! sont là et le combo vaut la peine : le tour s'organise autour. */
function comboNow(state: GameState, me: PlayerId): boolean {
  const z = zonesOf(state, me);
  return state.turn.activePlayer === me && has(state, z.hand, LUFFY.luffy10) && activeDon(state, me) >= 10 && comboWorth(state, me);
}

const luffy: DeckPlan = {
  style() {
    const w = PLAN.luffy;
    return { leader: w.leader, life: w.life, character: w.character };
  },
  hold(state, me, uid, base) {
    if (!PLAN.luffy.hold) return base;
    const z = zonesOf(state, me);
    const id = idOf(state, uid);
    const rank = copy(state, me, uid);
    if (id === LUFFY.luffy10) return base + (rank === 0 ? 50 : -8);
    if (id === LUFFY.robin) return rank > 0 ? base : base + (has(state, z.hand, LUFFY.luffy10) || fieldDon(state, me) >= 6 ? 40 : 10);
    if (id === LUFFY.zoro && !has(state, z.characters, id)) return base + (rank === 0 ? 18 : 0);
    return base;
  },
  protect() {
    return PLAN.luffy.protect;
  },
  play(state, me, uid, value) {
    const id = idOf(state, uid);
    const w = PLAN.luffy;
    if (w.combo && id === LUFFY.luffy10 && activeDon(state, me) >= 10) {
      // Après les attaques : les autres Personnages quittent le terrain.
      return comboNow(state, me) ? { value: 500, late: true } : { value: 0 };
    }
    // Quand sa condition est remplie (après Luffy 10 surtout), elle rend 4 DON!!.
    if (w.combo && id === LUFFY.robin && fieldDon(state, opponentOf(me)) - fieldDon(state, me) >= 6) return { value: value + 90 };
    if (w.ramp && fieldDon(state, me) <= 7 && [LUFFY.bentham, LUFFY.yamato].includes(id)) return { value: value + 15 };
    if (w.ramp && id === LUFFY.zoro && !has(state, zonesOf(state, me).characters, id)) return { value: value + 22 };
    return { value };
  },
  forbid(state, me, uid) {
    if (!PLAN.luffy.combo) return false;
    // Les attaques d'abord : les autres Personnages quittent le terrain.
    return idOf(state, uid) === LUFFY.luffy10 && zonesOf(state, me).characters.some((u) => !canAttack(state, me, u));
  },
  activate(state, me, uid) {
    // L'effet du Leader attend d'être à 0 DON!!, après Luffy 10.
    return !(PLAN.luffy.combo && idOf(state, uid) === LUFFY.leader && comboNow(state, me));
  },
  rank(state, me, step, pool) {
    if (PLAN.luffy.discard && discards(state, step, pool)) return discards(state, step, pool)!;
    if (!PLAN.luffy.search || step.kind !== 'search') return pool;
    const z = zonesOf(state, me);
    const don = fieldDon(state, me);
    return byScore(pool, (u) => {
      const id = idOf(state, u);
      const owned = has(state, [...z.hand, ...z.characters], id) ? -35 : 0;
      if (id === LUFFY.luffy10) return 70 + (don >= 6 ? 25 : 0) + owned;
      if (id === LUFFY.zoro) return 75 + owned;
      if (id === LUFFY.robin) return 55 + (don >= 6 ? 25 : 0) + owned;
      if (id === LUFFY.bentham || id === LUFFY.yamato) return (don <= 6 ? 65 : 25) + owned;
      return 20 + costOf(state, u) + owned;
    });
  },
};

const PLANS: Record<string, DeckPlan> = {
  [FRANKY.leader]: franky,
  [ROCKS.leader]: rocks,
  [GUNKO.leader]: gunko,
  [LUFFY.leader]: luffy,
};

/** Le plan du deck de `me`, reconnu à son Leader. */
export function planFor(state: GameState, me: PlayerId): DeckPlan | null {
  return PLANS[idOf(state, zonesOf(state, me).leader[0])] ?? null;
}
