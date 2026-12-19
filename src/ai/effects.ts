// IA adverse : résolution des effets de cartes (choix simples, communs aux niveaux).
// Les coups possibles viennent de rules/stepChoices.ts, comme pour l'assistant du joueur.
// Pour savoir si un effet vaut son coût, l'IA le déroule sur une copie de la partie et s'arrête à la
// première étape utile : elle ne regarde jamais ce qu'une carte cachée y révélerait.

import { getCard } from '../cards/cardData';
import type { GameAction } from '../legacy-op/game/actions';
import { cloneData, sameData } from '../game/clone';
import { applyAction, canAttack, isFirstTurnOf, opponentAttackEffects } from '../legacy-op/game/reducer';
import type { GameState, Pending, PlayerId } from '../legacy-op/game/types';
import {
  counterValue,
  currentCost,
  currentPower,
  effectText,
  hasKeyword,
  hasTiming,
  isOncePerTurn,
  liveStep,
  mainText,
  matchesFilter,
  missingDon,
  parseChoice,
  parseEffect,
  parseRevealFromHand,
  replacementsFor,
  timingRestriction,
  usedThisTurn,
  type EffectStep,
  type Keyword,
} from '../legacy-op/rules/cardRules';
import { checkCondition } from '../legacy-op/rules/passives';
import { defaultReturnDon, effectParts, mandatoryPending, returnDonGroups, stepBlock, stepChoices } from '../legacy-op/rules/stepChoices';
import { activePlan } from './planContext';

type Effect = Extract<Pending, { kind: 'effect' }>;
type Apply = Extract<GameAction, { type: 'applyEffect' }>;

const dataOf = (state: GameState, uid: string) => getCard(state.cards[uid]?.cardId ?? '');

/** Valeur d'une carte pour savoir laquelle prendre ou sacrifier : le coût d'abord, puis le Contre. */
export const worth = (state: GameState, uid: string) =>
  (dataOf(state, uid)?.cost ?? 0) * 10000 + counterValue(state, state.cards[uid]);

/**
 * Le moteur accepte l'action : elle change la table sans avertissement (⚠). Pour l'IA, une étape d'effet
 * doit en plus être permise (condition remplie, coût payé, ordre du texte) : le moteur, lui, laisse le
 * joueur résoudre à la main.
 */
export function accepted(state: GameState, action: GameAction): boolean {
  const pending = state.pending[0];
  if (action.type === 'applyEffect' && action.step !== undefined && pending?.kind === 'effect' && stepBlock(state, pending, action.step) !== null) return false;
  const next = applyAction(state, action);
  if (next.log.some((entry) => entry.seq === next.seq && entry.text.startsWith('⚠'))) return false;
  return !sameData({ ...next, seq: state.seq }, state);
}

/** Les étapes payées hors de celles que l'assistant reconnaît sont notées à partir de ce numéro. */
const EXTRA_COST = 900;

/** Coût que l'assistant ne propose pas comme étape (le joueur le paie à la main). */
type ExtraCost = { kind: 'returnDon' | 'returnActiveDon' | 'restDon'; count: number } | { kind: 'reveal'; text: string } | { kind: 'unknown'; text: string };

export interface ReadEffect {
  text: string;
  /** Étapes reconnues avec leur numéro (0…, 100… pour l'option choisie, 200… pour « Then, … »). */
  steps: { index: number; step: EffectStep }[];
  /** Les premières étapes qui forment le coût. */
  costSteps: number;
  extra: ExtraCost[];
}

/** Coûts écrits avant les deux-points et sans étape correspondante : « DON!! 2 » (signe perdu), « (1): », « reveal 3 … ». */
/** L'assistant propose désormais ces coûts comme étapes : ils ne sont ajoutés ici que si l'étape manque (lecture ratée). */
function extraCosts(text: string, cost: EffectStep[]): ExtraCost[] {
  const paren = /^(?:\s*\[[^\]]+\])*\s*\((\d+)\)\s*:/.exec(text);
  if (paren) return cost.some((s) => s.kind === 'restDon') ? [] : [{ kind: 'restDon', count: Number(paren[1]) }];
  const clause = /^(?:\s*\[[^\]]+\])*\s*((?:DON!!\s*[-−]?\d+|You may )[^:]*?):/i.exec(text)?.[1];
  if (!clause) return [];
  const extra: ExtraCost[] = [];
  const don = /DON!!\s*[-−]?\s*(\d+)(?!\s*(?:card|of))/i.exec(clause);
  if (don && /^DON!!/i.test(clause) && !cost.some((s) => s.kind === 'returnDon' && !s.active)) extra.push({ kind: 'returnDon', count: Number(don[1]) });
  // « You may return 2 of your active DON!! cards to your DON!! deck: » (Luffy EB02-061).
  const active = /\breturn (\d+) of your active DON!! cards? to your DON!! deck/i.exec(clause);
  if (active && !cost.some((s) => s.kind === 'returnDon' && s.active)) extra.push({ kind: 'returnActiveDon', count: Number(active[1]) });
  if (/\breveal \d+ /i.test(clause) && !cost.some((s) => s.kind === 'revealHand')) extra.push({ kind: 'reveal', text: clause });
  if (!cost.length && !extra.length) extra.push({ kind: 'unknown', text: clause });
  return extra;
}

export function readEffect(state: GameState, effect: Effect): ReadEffect {
  const { text, before, steps, costSteps } = effectParts(state, effect);
  return { text, steps, costSteps, extra: extraCosts(before, steps.slice(0, costSteps).map((s) => s.step)) };
}
// ---------- Choix des cibles ----------

/** Étapes dont les cibles utiles sont les cartes adverses. */
function targetsOpponent(step: EffectStep): boolean {
  switch (step.kind) {
    case 'koOpponent':
    case 'restOpponent':
    case 'noRefreshOpponent':
    case 'powerOpponent':
    case 'powerZero':
    case 'costZero':
    case 'giveOppDon':
    case 'copyPower':
    case 'pickOpponentTrash':
      return true;
    case 'bounceOpponent':
    case 'trashCharacter':
    case 'bottomDeck':
      return !step.own;
    case 'status':
    case 'costMod':
      return step.side === 'opponent';
    case 'basePower':
      return step.target === 'opponent';
    case 'fieldToLife':
      return !step.own;
    case 'onTargets':
      return step.then === 'ko' || step.then === 'bottom' || step.then === 'noRefresh' || step.then === 'power' || step.then === 'bounce';
    default:
      return false;
  }
}

/** Les cartes proposées, de la préférée à la moins intéressante (les choix absurdes sont retirés). */
function preferred(state: GameState, me: PlayerId, step: EffectStep, pool: string[]): string[] {
  const card = (u: string) => state.cards[u];
  const best = (a: string, b: string) => worth(state, b) - worth(state, a);
  // « place 1 Stage … at the bottom of the owner's deck » : à défaut d'un Terrain adverse, le sien.
  const ownStageOnly = step.kind === 'bottomDeck' && step.stage && pool.every((u) => card(u).owner === me);
  if (targetsOpponent(step) && !ownStageOnly) {
    // Plafond de puissance : la plus forte d'abord, la seconde cible d'une paire a un plafond plus bas.
    const power = (u: string) =>
      step.kind === 'status' && step.basePower ? dataOf(state, u)?.power ?? 0 : currentPower(state, card(u));
    const byPower = step.kind === 'status' && step.maxPower !== undefined;
    return pool
      .filter((u) => card(u).owner !== me)
      // Épuiser une carte déjà épuisée, ou interdire deux fois la même chose, ne sert à rien.
      .filter((u) => step.kind !== 'restOpponent' || !card(u).rested)
      .filter((u) => step.kind !== 'status' || !card(u).statuses?.includes(step.status))
      .sort((a, b) => (byPower ? power(b) - power(a) : 0) || currentCost(state, card(b)) - currentCost(state, card(a)) || currentPower(state, card(b)) - currentPower(state, card(a)));
  }
  switch (step.kind) {
    // Ce qu'on paie ou ce qu'on perd : le moins utile.
    case 'trashFromHand':
    case 'trashToDeck':
    case 'handRedraw':
    case 'handToDeck':
    case 'trashCharacter':
    case 'bottomDeck':
    case 'koOwn':
    case 'restOwn':
    case 'lifeToDeck':
    case 'life':
    case 'bounceOpponent':
      return [...pool].sort((a, b) => -best(a, b));
    // Bonus pour ses cartes : d'abord celle qui combat, puis celles qui peuvent encore agir.
    case 'powerOwn':
    case 'giveDon':
    case 'keywordOwn':
    case 'unblockableSelect':
    case 'status':
    case 'costMod':
    case 'moveDon':
    case 'giveAnyDon':
    case 'setActive':
    case 'changeTarget':
    case 'swapPower':
    case 'onTargets': {
      const battle = state.battle;
      const score = (u: string) =>
        (battle && (battle.target === u || battle.attacker === u) ? 1e7 : 0) +
        (card(u).rested ? 0 : 1e6) +
        currentPower(state, card(u));
      return pool.filter((u) => card(u).owner === me).sort((a, b) => score(b) - score(a));
    }
    // Ce qu'on gagne : la meilleure carte.
    default:
      return [...pool].sort(best);
  }
}

/** Nombre de cartes qu'un coût exige (une étape ordinaire se contente d'une seule). */
function required(step: EffectStep): number {
  switch (step.kind) {
    case 'trashFromHand':
    case 'trashToDeck':
    case 'returnDon':
    case 'revealHand':
    case 'handToDeck':
    case 'returnGivenDon':
      return step.count;
    case 'restOwn':
      return step.self ? 0 : step.count;
    case 'koOwn':
      return step.upTo ? 1 : step.count;
    default:
      return 1;
  }
}

/** Une DON!! donnée ne sert qu'à une carte qui peut encore attaquer ce tour-ci, ou à un effet [DON!! xN]. */
function usesDon(state: GameState, me: PlayerId, uid: string): boolean {
  const needed = Number(/\[DON!!\s*x(\d+)\]/i.exec(dataOf(state, uid)?.text ?? '')?.[1] ?? 0);
  // L'effet en cours bloquerait toute attaque : on regarde la table sans lui.
  return state.cards[uid].attachedDon.length < needed || !canAttack({ ...state, pending: [], battle: undefined }, me, uid);
}

/** L'[Activate: Main] de ce Terrain servirait-il s'il arrivait maintenant ? */
function usefulOnceInPlay(state: GameState, me: PlayerId, uid: string): boolean {
  const data = dataOf(state, uid);
  if (!hasTiming(data, 'Activate: Main')) return false;
  const next = cloneData(state);
  const zones = next.players[me].zones;
  for (const zone of [zones.hand, zones.trash, zones.deck]) {
    const at = zone.indexOf(uid);
    if (at >= 0) zone.splice(at, 1);
  }
  zones.stage = [uid];
  next.cards[uid].rested = false;
  delete next.cards[uid].usedOnce;
  next.pending = [];
  // La DON!! qu'ajoute son [On Play] sera là pour payer ou à donner.
  for (const step of parseEffect(effectText(data, 'On Play') ?? '')) {
    const don = step.kind === 'addDon' && !step.opponent ? zones.donDeck.shift() : undefined;
    if (!don) continue;
    next.cards[don].rested = true;
    zones.cost.push(don);
  }
  return leadsToUsefulEffect(next, me, { type: 'activateEffect', player: me, uid, timing: 'Activate: Main' }, uid);
}

/**
 * Le Terrain en jeu a-t-il encore quelque chose à donner ? Un effet de défense non utilisé, oui. Un
 * [Activate: Main] : tant qu'une carte peut attaquer (il servira après les cartes posées) ou qu'il est
 * utile maintenant.
 */
function stageToExploit(state: GameState, me: PlayerId, current: string): boolean {
  if (state.cards[current].rested) return false;
  const data = dataOf(state, current);
  if (hasTiming(data, "On Your Opponent's Attack")) return true;
  if (!hasTiming(data, 'Activate: Main')) return false;
  const calm = { ...state, pending: [], battle: undefined };
  const zones = state.players[me].zones;
  return (
    [...zones.leader, ...zones.characters].some((u) => !canAttack(calm, me, u)) ||
    leadsToUsefulEffect(calm, me, { type: 'activateEffect', player: me, uid: current, timing: 'Activate: Main' }, current)
  );
}

/**
 * Poser ce Terrain apporte-t-il quelque chose ? Celui en jeu n'est jamais écarté tant que son effet
 * reste à utiliser ; sinon le nouveau doit servir tout de suite ou défendre au tour adverse.
 */
export function worthPlayingStage(state: GameState, me: PlayerId, uid: string): boolean {
  const current = state.players[me].zones.stage[0];
  if (!current) return true;
  if (stageToExploit(state, me, current)) return false;
  return hasTiming(dataOf(state, uid), "On Your Opponent's Attack") || usefulOnceInPlay(state, me, uid);
}

/** L'[On Play] de ce Personnage ferait-il quelque chose maintenant ? */
export function onPlayWorks(state: GameState, me: PlayerId, uid: string): boolean {
  const text = effectText(dataOf(state, uid), 'On Play') ?? '';
  // Une recherche sans condition sert toujours ; la dérouler reviendrait à regarder le dessus du deck.
  if (/^(?:\s*\[[^\]]+\])*\s*(?:Look at|Draw)\b/i.test(text)) return true;
  const action: GameAction = { type: 'playCard', player: me, uid };
  // Plateau plein : le moteur demande d'abord qui part, l'effet est jugé utile.
  if (state.players[me].zones.characters.length >= 5) return true;
  return leadsToUsefulEffect(state, me, action, uid);
}

/** Les [On Play] qui font la valeur de leur carte : retirer ou gêner une carte, en faire venir d'autres. */
const KEY_ON_PLAY = /opponent's[^.]*Characters?|K\.O\.|\bplay (?:up to )?\d|place (?:up to )?\d[^.]*Character|opponent has \d+ or more cards|from your trash to your hand|add up to [2-9] DON/i;

/**
 * Personnage à garder en main : son [On Play] ne ferait rien maintenant. Sauf s'il faut un corps en
 * urgence (Vie basse, et Bloqueur ou plateau vide) ou s'il attaque dès son arrivée.
 */
export function keepForLater(state: GameState, me: PlayerId, uid: string): boolean {
  const data = dataOf(state, uid);
  if (data?.category !== 'character' || !KEY_ON_PLAY.test(effectText(data, 'On Play') ?? '')) return false;
  const card = state.cards[uid];
  const zones = state.players[me].zones;
  if (hasKeyword(state, card, 'Rush') || hasKeyword(state, card, 'Rush: Character')) return false;
  if (zones.life.length <= 2 && (hasKeyword(state, card, 'Blocker') || !zones.characters.length)) return false;
  return !onPlayWorks(state, me, uid);
}

/** Un mot-clé ne vaut son coût que s'il apporte quelque chose à une carte qui peut encore s'en servir. */
function gainsKeyword(state: GameState, op: Apply['op']): boolean {
  if (op.op !== 'keyword') return true;
  return op.uids.some((u) =>
    op.keywords.some((keyword) => {
      const card = state.cards[u];
      if (card.rested || hasKeyword(state, card, keyword as Keyword)) return false;
      // [Rush] ne sert qu'à une carte arrivée ce tour-ci, et à rien au premier tour (aucune attaque).
      return !keyword.startsWith('Rush') || (card.playedTurn === state.turn.number && !isFirstTurnOf(state, card.owner));
    }),
  );
}

/** Les coups de l'IA pour une étape, avec ses cibles choisies. */
function stepActions(state: GameState, me: PlayerId, effect: Effect, step: EffectStep, index: number, asCost: boolean): Apply[] {
  const seed = state.seq * 7919 + index;
  const zones = state.players[me].zones;
  if (step.kind === 'addDon' && !step.opponent && zones.donDeck.length === 0) return [];
  // « Donner une DON!! épuisée » sans en avoir : le moteur marquerait l'étape faite sans rien donner.
  if (step.kind === 'giveDon' && !zones.cost.some((u) => state.cards[u].rested !== !!step.active)) return [];
  // Cartes visées d'un coup : seulement si l'effet y gagne.
  const ask = (picked: string[]) => stepChoices(state, me, effect.uid, step, { picked, seed, cost: 4 });
  const empty = ask([]);
  let picked: string[] = [];
  if (step.kind === 'returnDon' && !step.opponent) {
    const groups = returnDonGroups(state, me).filter((g) => !step.active || g.key === 'active');
    const split = defaultReturnDon(groups, step.count);
    picked = groups.flatMap((g) => g.uids.slice(0, split[g.key] ?? 0));
  } else if (empty.max > 0) {
    const givesDon = step.kind === 'giveDon' || step.kind === 'moveDon';
    const usual = preferred(state, me, step, empty.pool);
    const pool = (activePlan(me)?.rank?.(state, me, step, usual, effect) ?? usual).filter((uid) => {
      // Donner une DON!! en coût se paie même si la carte qui la reçoit n'en profite pas.
      if (givesDon && !(step.kind === 'giveDon' && step.cost)) return usesDon(state, me, uid);
      if (step.kind !== 'playFromDeck') return true;
      const data = dataOf(state, uid);
      // Un Événement sans effet [Main] « joué » par un effet partirait à la défausse pour rien.
      if (data?.category === 'event') return !!mainText(data);
      return data?.category !== 'stage' || worthPlayingStage(state, me, uid);
    });
    for (const uid of pool) {
      if (picked.length >= empty.max) break;
      if (ask(picked).canPick(uid)) picked.push(uid);
    }
  }
  const choices = ask(picked);
  if (choices.max > 0) {
    // Une recherche dans le deck peut ne rien prendre ; les autres étapes demandent une cible.
    const mayBeEmpty = !asCost && (step.kind === 'search' || (step.kind === 'playFromDeck' && (step.from ?? 'deck').startsWith('deck')));
    const needed = asCost ? required(step) : step.kind === 'returnDon' ? step.count : 1;
    if (!mayBeEmpty && picked.length < needed) return [];
  }
  // « Give this Character … DON!! » : sans cible à choisir, même exigence.
  if (step.kind === 'giveDon' && step.self && !usesDon(state, me, effect.uid)) return [];
  let moves = choices.moves.filter((m) => m.enabled && m.ops.length > 0 && gainsKeyword(state, m.ops[0]));
  if (step.kind === 'keywordOwn' && step.choice) {
    // [Rush] pour une carte qui vient d'arriver, sinon le dernier mot-clé proposé.
    const fresh = picked.some((u) => state.cards[u].playedTurn === state.turn.number);
    moves = [...moves].sort((a, b) => {
      const rush = (m: typeof a) => (m.ops[0].op === 'keyword' && m.ops[0].keywords.includes('Rush') ? 1 : 0);
      return fresh ? rush(b) - rush(a) : rush(a) - rush(b);
    });
  }
  moves = activePlan(me)?.moves?.(state, me, picked, moves) ?? moves;
  // Le moteur marque l'étape « faite » à la première opération : une cible à la fois suffit.
  return moves.map((m) => ({ type: 'applyEffect', player: me, op: m.ops[0], step: index }));
}

/** Paiement d'un coût sans étape ; null si l'IA ne sait pas ou ne peut pas le payer. */
function extraCostAction(state: GameState, me: PlayerId, cost: ExtraCost, index: number): GameAction | null {
  const zones = state.players[me].zones;
  const apply = (op: Apply['op']): GameAction => ({ type: 'applyEffect', player: me, op, step: index });
  if (cost.kind === 'returnDon') {
    const groups = returnDonGroups(state, me);
    const split = defaultReturnDon(groups, cost.count);
    const uids = groups.flatMap((g) => g.uids.slice(0, split[g.key] ?? 0));
    return uids.length === cost.count ? apply({ op: 'returnDon', count: cost.count, uids }) : null;
  }
  if (cost.kind === 'returnActiveDon') {
    const uids = zones.cost.filter((u) => !state.cards[u].rested).slice(0, cost.count);
    return uids.length === cost.count ? apply({ op: 'returnDon', count: cost.count, uids }) : null;
  }
  if (cost.kind === 'restDon') {
    const active = zones.cost.filter((u) => !state.cards[u].rested).length;
    return active >= cost.count ? apply({ op: 'restDon', count: cost.count }) : null;
  }
  if (cost.kind === 'reveal') {
    const reveal = parseRevealFromHand(cost.text);
    if (!reveal) return null;
    const uids = zones.hand.filter((u) => matchesFilter(dataOf(state, u), reveal.filter)).slice(0, reveal.count);
    return uids.length === reveal.count ? apply({ op: 'reveal', uids }) : null;
  }
  return null;
}

// ---------- Résolution ----------

/** Actions envisagées pour son effet en attente (`check` : vérifier d'abord qu'il vaut son coût). */
export function effectActions(state: GameState, me: PlayerId, check = true): GameAction[] {
  const effect = state.pending[0];
  if (effect?.kind !== 'effect' || effect.player !== me) return [];
  const card = state.cards[effect.uid];
  const finish: GameAction = { type: 'finishEffect', player: me };
  const { text, steps, costSteps, extra } = readEffect(state, effect);
  const done = effect.done ?? [];
  const restriction = timingRestriction(getCard(card.cardId), effect.timing);
  const myTurn = state.turn.activePlayer === me;
  if ((restriction === 'yourTurn' && !myTurn) || (restriction === 'opponentsTurn' && myTurn)) return [finish];
  // « If …, » en tête : fausse (ou illisible), l'IA ne paie rien et ne fait rien.
  const { lead } = effectParts(state, effect);
  if (lead && !effect.done?.some((i) => i >= costSteps && i < EXTRA_COST) && checkCondition(lead, state, card) !== true) return [finish];

  // « You may rest this Stage » d'un [On Your Opponent's Attack] : le moteur l'a épuisée à l'activation.
  const restedToPay = effect.timing === "On Your Opponent's Attack" && card.rested;
  const unpaid = steps.filter(
    ({ index, step }) => index < costSteps && !done.includes(index) && !(step.kind === 'restOwn' && step.self && restedToPay),
  );
  const unpaidExtra = extra.map((cost, k) => ({ cost, index: EXTRA_COST + k })).filter(({ index }) => !done.includes(index));
  // Un effet qu'elle a choisi d'activer, et dont rien n'est encore obtenu, ne s'abandonne pas en route.
  const voluntary = effect.timing === 'Activate: Main' && !done.some((i) => i >= costSteps && i < EXTRA_COST);
  const orFinish = (moves: GameAction[]) => (voluntary && moves.some((a) => accepted(state, a)) ? moves : [...moves, finish]);
  if (unpaid.length || unpaidExtra.length) {
    // Avant de payer quoi que ce soit : l'effet doit pouvoir aboutir.
    if (check && done.length === 0 && (activePlan(me)?.skip?.(state, me, effect) || !isUseful(state, me))) return [finish];
    if (unpaidExtra.length) {
      const pay = extraCostAction(state, me, unpaidExtra[0].cost, unpaidExtra[0].index);
      return pay ? orFinish([pay]) : [finish];
    }
    const { index, step } = unpaid[0];
    return orFinish(stepActions(state, me, effect, step, index, true));
  }

  const actions: GameAction[] = [];
  const counts = { trashed: effect.trashed, ko: effect.ko, placed: effect.placed, rested: effect.restedDon };
  const body = (from: number) => {
    for (const { index, step } of steps) {
      if (index < costSteps || index < from || index >= from + 100 || done.includes(index)) continue;
      // Une condition que le jeu ne sait pas vérifier compte comme fausse : pas de triche.
      const started = !!step.cond && step.cond === lead && done.some((i) => i >= costSteps && i < EXTRA_COST);
      if (step.cond && !started && checkCondition(step.cond, state, card) !== true) continue;
      if (stepBlock(state, effect, index) !== null) continue;
      actions.push(...stepActions(state, me, effect, liveStep(step, state, me, counts), index, false));
    }
  };
  body(0);
  const choice = parseChoice(text);
  if (choice && effect.choice === undefined) {
    if (choice.chooser === 'opponent') actions.push({ type: 'requestOptionChoice', player: me, options: choice.options });
    else {
      // La première option où il y a quelque chose à faire.
      const order = choice.options.map((_, i) => i);
      const useful = (i: number) => parseEffect(choice.options[i]).some((step) => stepActions(state, me, effect, step, 100, false).length > 0);
      order.sort((a, b) => Number(useful(b)) - Number(useful(a)));
      actions.push(...order.map((index): GameAction => ({ type: 'chooseOption', player: me, index })));
    }
  }
  body(100);
  body(200);
  // Piocher ou défausser n'est pas facultatif : pas d'abandon tant que c'est faisable.
  if (mandatoryPending(state, effect) && actions.some((a) => accepted(state, a))) return actions;
  return orFinish(actions);
}

/** L'effet en attente fait-il au moins une chose, une fois son coût payé ? */
export function isUseful(state: GameState, me: PlayerId): boolean {
  let current = state;
  for (let i = 0; i < 12; i++) {
    const effect = current.pending[0];
    if (effect?.kind !== 'effect' || effect.player !== me) return false;
    const { costSteps } = readEffect(current, effect);
    const action = effectActions(current, me, false).find((a) => accepted(current, a));
    if (!action || action.type === 'finishEffect') return false;
    if (action.type !== 'applyEffect') return true;
    if (action.step !== undefined && action.step >= costSteps && action.step < EXTRA_COST) return true;
    current = applyAction(current, action);
  }
  return false;
}

/** L'action fait apparaître un effet de `uid` qui vaut la peine d'être résolu. */
export function leadsToUsefulEffect(state: GameState, me: PlayerId, action: GameAction, uid: string): boolean {
  if (!accepted(state, action)) return false;
  const next = applyAction(state, action);
  const effect = next.pending[0];
  return effect?.kind === 'effect' && effect.player === me && effect.uid === uid && isUseful(next, me);
}

/** Effets [Activate: Main] qui valent la peine maintenant. */
export function activations(state: GameState, me: PlayerId): GameAction[] {
  const zones = state.players[me].zones;
  const timing = 'Activate: Main';
  return [...zones.leader, ...zones.characters, ...zones.stage].flatMap((uid) => {
    const card = state.cards[uid];
    const data = getCard(card.cardId);
    if (!hasTiming(data, timing) || usedThisTurn(state, card, timing) || missingDon(card, timing)) return [];
    // Sans coût ni [Once Per Turn], l'IA le réactiverait sans fin.
    const text = effectText(data, timing) ?? '';
    if (!isOncePerTurn(data, timing) && !/^[^.]*:/.test(text)) return [];
    const action: GameAction = { type: 'activateEffect', player: me, uid, timing };
    if (activePlan(me)?.activate?.(state, me, uid) === false) return [];
    return leadsToUsefulEffect(state, me, action, uid) ? [action] : [];
  });
}

/** Événements de la main à jouer pour leur effet [Main]. */
export function mainEvent(state: GameState, me: PlayerId, uid: string): GameAction[] {
  const data = dataOf(state, uid);
  if (data?.category !== 'event' || !mainText(data)) return [];
  const action: GameAction = { type: 'playCard', player: me, uid };
  return leadsToUsefulEffect(state, me, action, uid) ? [action] : [];
}

/** Effets [On Your Opponent's Attack] à utiliser pendant ce combat. */
export function attackReactions(state: GameState, me: PlayerId): GameAction[] {
  return opponentAttackEffects(state, me).flatMap((uid) => {
    const action: GameAction = { type: 'activateEffect', player: me, uid, timing: "On Your Opponent's Attack" };
    return leadsToUsefulEffect(state, me, action, uid) ? [action] : [];
  });
}

/** Événements [Counter] jouables, avec la puissance qu'ils ajoutent à la carte attaquée. */
export function counterEvents(state: GameState, me: PlayerId): { uid: string; value: number; action: GameAction }[] {
  const battle = state.battle!;
  const defense = (s: GameState) => currentPower(s, s.cards[battle.target]) + (s.battle?.defenseBonus ?? 0);
  return state.players[me].zones.hand.flatMap((uid) => {
    const data = dataOf(state, uid);
    if (data?.category !== 'event' || !hasTiming(data, 'Counter')) return [];
    const action: GameAction = { type: 'playCounterEvent', player: me, uid };
    if (!accepted(state, action)) return [];
    let next = applyAction(state, action);
    for (let i = 0; i < 12; i++) {
      const step = effectActions(next, me).find((a) => accepted(next, a));
      if (!step) break;
      next = applyAction(next, step);
    }
    const value = defense(next) - defense(state);
    return value > 0 ? [{ uid, value, action }] : [];
  });
}

/** Activer le [Trigger] de la carte de Vie, ou la prendre en main. */
export function triggerActions(state: GameState, me: PlayerId, uid: string): GameAction[] {
  const data = dataOf(state, uid);
  const keep: GameAction = { type: 'resolveTrigger', player: me, activate: false };
  const activate: GameAction = { type: 'resolveTrigger', player: me, activate: true };
  const restriction = timingRestriction(data, 'Trigger');
  const myTurn = state.turn.activePlayer === me;
  if ((restriction === 'yourTurn' && !myTurn) || (restriction === 'opponentsTurn' && myTurn)) return [keep];
  const plays = data?.category !== 'event' && /^Play this card/i.test(effectText(data, 'Trigger') ?? '');
  if (plays && data?.category === 'stage' && !worthPlayingStage(state, me, uid)) return [keep];
  return plays || leadsToUsefulEffect(state, me, activate, uid) ? [activate, keep] : [keep];
}

/** Effet de remplacement contre un retrait adverse : le payer quand la carte le vaut. */
export function replacementActions(state: GameState, me: PlayerId): GameAction[] {
  const pending = state.pending[0];
  if (pending?.kind !== 'replacement') return [];
  const hand = state.players[me].zones.hand;
  const weakest = (uids: string[]) => [...uids].sort((a, b) => worth(state, a) - worth(state, b));
  const valuable = (dataOf(state, pending.uid)?.cost ?? 0) >= 4;
  const found = replacementsFor(state, pending.uid, pending.removal, !!pending.attacker, pending.by === pending.player);
  const options = found.flatMap((o): GameAction[] => {
    const use = (extra: { trash?: string[]; pick?: string[] }): GameAction => ({ type: 'resolveReplacement', player: me, source: o.source, ...extra });
    if (o.auto) return [use({})];
    if (o.trash) {
      const uids = weakest(hand.filter((u) => matchesFilter(dataOf(state, u), o.trash!.filter)));
      return uids.length >= o.trash.count && (valuable || hand.length >= 4) ? [use({ trash: uids.slice(0, o.trash.count) })] : [];
    }
    if (o.pick) return o.pick.candidates.length >= o.pick.count && valuable ? [use({ pick: weakest(o.pick.candidates).slice(0, o.pick.count) })] : [];
    // Coût à appliquer à la main : l'IA ne l'utilise pas.
    return [];
  });
  const mandatory = found.some((o) => o.mandatory);
  return mandatory ? options : [...options, { type: 'resolveReplacement', player: me, source: null }];
}

/** « Your opponent chooses one » : l'option qui coûte le moins à l'IA. */
export function optionAnswer(state: GameState, me: PlayerId, options: string[]): GameAction[] {
  const hand = state.players[me].zones.hand.length;
  // Une grosse main supporte la défausse mieux qu'elle ne supporte la pioche adverse.
  const score = (text: string) => (/your opponent trashes/i.test(text) ? (hand >= 6 ? 0 : 2) : 1);
  return options
    .map((_, index) => index)
    .sort((a, b) => score(options[a]) - score(options[b]))
    .map((index) => ({ type: 'chooseOption', player: me, index }));
}
