// IA adverse, niveau Moyen : elle pèse ses attaques, répartit ses DON!!, choisit quoi poser et quand,
// et ne défend que lorsque la carte sauvée vaut celles qu'elle dépense.
// Comme le niveau Facile, elle ne lit que ce qu'un joueur verrait : de l'adversaire, le terrain, la
// défausse et le NOMBRE de cartes en main et en Vie. Les effets de cartes sont dans ./effects.ts.
// Les valeurs sont des points sans unité : seules leurs comparaisons comptent.

import { getCard } from '../cards/cardData';
import { newSeed, type GameAction } from '../legacy-op/game/actions';
import { applyAction, availableBlockers, canAttack, canBeAttacked } from '../legacy-op/game/reducer';
import type { GameState, PlayerId } from '../legacy-op/game/types';
import { counterValue, currentPower, damageReplacements, effectText, handCostReduction, hasKeyword, hasTiming, mainText, usedThisTurn } from '../legacy-op/rules/cardRules';
import { passiveImmune } from '../legacy-op/rules/passives';
import {
  accepted,
  activations,
  attackReactions,
  counterEvents,
  effectActions,
  keepForLater,
  mainEvent,
  onPlayWorks,
  optionAnswer,
  readEffect,
  replacementActions,
  triggerActions,
  worthPlayingStage,
} from './effects';
import { activePlan } from './planContext';

const opponentOf = (p: PlayerId): PlayerId => (p === 'p1' ? 'p2' : 'p1');
const dataOf = (state: GameState, uid: string) => getCard(state.cards[uid]?.cardId ?? '');
const textOf = (state: GameState, uid: string) => dataOf(state, uid)?.text ?? '';
const costOf = (state: GameState, uid: string) => dataOf(state, uid)?.cost ?? 0;
const powerOf = (state: GameState, uid: string) => currentPower(state, state.cards[uid]);
const activeDon = (state: GameState, p: PlayerId) => state.players[p].zones.cost.filter((u) => !state.cards[u].rested);
const isBlocker = (state: GameState, uid: string) => hasKeyword(state, state.cards[uid], 'Blocker');
const payCost = (state: GameState, uid: string) => Math.max(0, costOf(state, uid) - handCostReduction(state, state.cards[uid]));

/** Réglages, mesurés par des parties contre le niveau Facile. */
export const WEIGHTS = {
  /** Valeur d'une attaque qui touche le Leader, selon les Vies restantes (0, 1, 2, 3, 4, 5 et plus). */
  leader: [300, 95, 75, 60, 52, 46],
  /** Prix d'un point de Vie perdu, selon les Vies restantes avant le coup (au début, il rapporte une carte). */
  life: [10000, 110, 80, 55, 22, 14],
  /** Prix d'une DON!! attachée à une attaque, et gain d'une DON!! laissée aux attaques par les cartes posées. */
  donCost: 2,
  donIdle: 4,
  /** Prix, pour un Événement posé, de chaque DON!! que son effet renvoie au deck DON!!. */
  donReturn: 14,
  /** Poids d'un millier de Contre qu'on se retire en posant la carte (Vie basse, sinon). */
  keepLow: 12,
  keepHigh: 5,
  /** Prix d'une carte gardée en main : base, par millier de Contre, par point de coût. */
  hold: [10, 5, 1],
  /** Prix d'un Personnage qui s'épuise en attaquant, et d'un Bloqueur dont on aurait besoin. */
  exposure: 0.1,
  blockerLow: 28,
  /** Valeur de chaque millier de Contre qu'une attaque oblige l'adversaire à dépenser. */
  forced: 5,
  /** Chances que l'adversaire arrête une attaque qui dépasse la cible de 0, 1000, 2000… */
  stopped: [0.65, 0.5, 0.3, 0.18, 0.1, 0.05],
  /** Valeur d'un Personnage adverse mis K.O. : base, puis par point de coût (plus ses atouts). */
  threat: [0, 6],
  /** Valeur d'un Terrain posé en payant son coût : base (plus s'il n'y en a pas), puis par DON!!. */
  stage: [6, 6, 2],
};

// ---------- Valeur des cartes ----------

/** Ce que vaut un Personnage (ou un Terrain) en jeu : ce qu'on perd, ou gagne à le retirer. */
export function boardValue(state: GameState, uid: string): number {
  const text = textOf(state, uid);
  const lasting = /\[(?:Activate: ?Main|End of Your Turn|On Your Opponent's Attack|When Attacking|Opponent's Turn|Once Per Turn)\]/i.test(text);
  const base = 10 + costOf(state, uid) * 7 + (dataOf(state, uid)?.power ?? 0) / 400 + (isBlocker(state, uid) ? 15 : 0) + (lasting ? 10 : 0);
  const owner = state.cards[uid].owner;
  return activePlan(owner)?.board?.(state, owner, uid, base) ?? base;
}

/** Ce que vaut une carte gardée en main : surtout son Contre, puis ce qu'elle permettra plus tard. */
export function holdValue(state: GameState, uid: string): number {
  // Un Événement [Counter] protège comme un Contre de la puissance qu'il ajoute.
  const boost = dataOf(state, uid)?.category === 'event' ? Number(/\[Counter\][^\[]*?\+(\d+) power/i.exec(textOf(state, uid))?.[1] ?? 0) : 0;
  const [base, counter, cost] = WEIGHTS.hold;
  const value = base + (Math.max(counterValue(state, state.cards[uid]), boost) / 1000) * counter + costOf(state, uid) * cost;
  const owner = state.cards[uid].owner;
  return activePlan(owner)?.hold?.(state, owner, uid, value) ?? value;
}

/** Les cartes de la main, de la moins utile à la plus utile. */
const leastUseful = (state: GameState, uids: string[]) => [...uids].sort((a, b) => holdValue(state, a) - holdValue(state, b));

// ---------- Choix ----------

/** Une autre façon de juger les cibles d'attaque (niveau Difficile, voir ./hardPolicy.ts). */
export interface AttackStyle {
  /** Valeur d'une attaque qui touche le Leader, selon les Vies adverses. */
  leader: readonly number[];
  character: (state: GameState, me: PlayerId, uid: string) => number;
  /** Part des Contres que l'adversaire met à sauver un Personnage. */
  stopCharacter: number;
}

/**
 * Pour le niveau Difficile : `developFirst` pose toutes les cartes avant la première attaque, `style`
 * change le jugement des cibles.
 */
export function mediumCandidates(state: GameState, me: PlayerId, developFirst = false, style?: AttackStyle): GameAction[] {
  if (state.gameOver) return [];
  const { lobby } = state;
  if (!state.turn.firstPlayer) {
    if (!lobby.dice) return [];
    if (!lobby.startingPlayer) return lobby.dice.first === me ? [{ type: 'chooseFirst', player: me, first: me }] : [];
    if (lobby.mulligan?.[me]) return [];
    return [{ type: 'mulligan', player: me, redraw: !(activePlan(me)?.mulligan?.(state, me) ?? goodHand(state, me)), seed: newSeed() }];
  }
  if (state.pending.length) return pendingChoice(state, me);
  if (state.battle) return defense(state, me);
  if (state.turn.activePlayer !== me || state.turn.phase !== 'main') return [];
  return mainPhase(state, me, developFirst, style);
}

/** Main à garder : de quoi agir dans les deux premiers tours, sans être encombrée de grosses cartes. */
function goodHand(state: GameState, me: PlayerId): boolean {
  const hand = state.players[me].zones.hand;
  const early = hand.filter((u) => dataOf(state, u)?.category !== 'event' && costOf(state, u) >= 1 && costOf(state, u) <= 4);
  const heavy = hand.filter((u) => costOf(state, u) >= 7);
  return early.length >= 1 && heavy.length <= 2 && (early.length >= 2 || early.some((u) => costOf(state, u) <= 3));
}

function pendingChoice(state: GameState, me: PlayerId): GameAction[] {
  const pending = state.pending[0];
  if (pending.player !== me) return [];
  const zones = state.players[me].zones;
  switch (pending.kind) {
    case 'effect':
      return wastedBoost(state, me) ? [{ type: 'finishEffect', player: me }] : effectActions(state, me);
    case 'trigger':
      return trigger(state, me, pending.uid);
    case 'characterLimit':
      return [...zones.characters]
        .sort((a, b) => boardValue(state, a) - boardValue(state, b))
        .map((trashUid) => ({ type: 'resolveCharacterLimit', player: me, trashUid }));
    case 'damageReplacement': {
      const source = zones.life.length <= 1 ? damageReplacements(state, me)[0]?.source : undefined;
      const take: GameAction = { type: 'resolveDamageReplacement', player: me, source: null };
      return source ? [{ type: 'resolveDamageReplacement', player: me, source }, take] : [take];
    }
    case 'replacement':
      return replacementActions(state, me);
    case 'revealHand':
      return [{ type: 'resolveRevealHand', player: me }];
    case 'optionChoice':
      return optionAnswer(state, me, pending.options);
    case 'handChoice': {
      const pool = leastUseful(state, pending.pool ?? zones.hand);
      if (pending.dest === 'play') pool.reverse();
      const count = pending.optional && pending.dest !== 'play' ? 0 : pending.count;
      return [
        { type: 'resolveHandChoice', player: me, uids: pool.slice(0, count) },
        { type: 'resolveHandChoice', player: me, uids: [] },
      ];
    }
  }
}

/** Pendant une attaque subie : payer une carte de sa main pour un bonus qui ne sauvera rien. */
function wastedBoost(state: GameState, me: PlayerId): boolean {
  const effect = state.pending[0];
  const battle = state.battle;
  if (effect?.kind !== 'effect' || !battle || state.cards[battle.target].owner !== me || effect.done?.length) return false;
  const { text, steps, costSteps } = readEffect(state, effect);
  if (!steps.slice(0, costSteps).some((s) => s.step.kind === 'trashFromHand' || s.step.kind === 'handToDeck')) return false;
  const boost = Number(/gains? \+(\d+) power/i.exec(text)?.[1] ?? 0);
  if (!boost) return false;
  const need = neededCounter(state, battle.target);
  const onLeader = state.players[me].zones.leader.includes(battle.target);
  return need <= 0 || need > boost + 2000 || (onLeader && state.players[me].zones.life.length >= 4);
}

function trigger(state: GameState, me: PlayerId, uid: string): GameAction[] {
  const keep: GameAction = { type: 'resolveTrigger', player: me, activate: false };
  const data = dataOf(state, uid);
  // Un Contre qu'on pourra jouer vaut plus qu'un [Trigger] payant quand la Vie baisse.
  const paid = /DON!!\s*[-−]/.test(effectText(data, 'Trigger') ?? '');
  if (data?.category === 'event' && hasTiming(data, 'Counter') && paid && state.players[me].zones.life.length <= 3) return [keep];
  return triggerActions(state, me, uid);
}

// ---------- Défense ----------

/** Puissance à ajouter à la cible pour que l'attaque échoue (≤ 0 : elle échoue déjà). */
export function neededCounter(state: GameState, target: string): number {
  const battle = state.battle!;
  return powerOf(state, battle.attacker) + battle.attackBonus - powerOf(state, target) - battle.defenseBonus + 1;
}

/** Ce que coûterait de laisser l'attaque toucher cette carte. */
function lossIfHit(state: GameState, me: PlayerId, target: string): number {
  const battle = state.battle!;
  const zones = state.players[me].zones;
  const attacker = state.cards[battle.attacker];
  if (zones.leader.includes(target)) {
    const hits = hasKeyword(state, attacker, 'Double Attack') ? 2 : 1;
    const life = zones.life.length;
    let loss = 0;
    for (let i = 0; i < hits; i++) loss += WEIGHTS.life[Math.min(Math.max(life - i, 0), WEIGHTS.life.length - 1)];
    return hasKeyword(state, attacker, 'Banish') && life > 0 ? loss + 12 * hits : loss;
  }
  const card = state.cards[target];
  const immune = card.statuses?.includes('noKO') || card.statuses?.includes('noKOBattle') || passiveImmune(state, card, 'koBattle', { attacker });
  return immune ? 0 : boardValue(state, target);
}

export interface Counter {
  uid: string;
  value: number;
  price: number;
  don: number;
  action: GameAction;
}

export function myCounters(state: GameState, me: PlayerId): Counter[] {
  const cards = state.players[me].zones.hand.flatMap((uid): Counter[] => {
    const value = counterValue(state, state.cards[uid]);
    return value > 0 ? [{ uid, value, price: holdValue(state, uid), don: 0, action: { type: 'counterCard', player: me, uid } }] : [];
  });
  const events = counterEvents(state, me).map((c) => ({ ...c, price: holdValue(state, c.uid) + payCost(state, c.uid) * 3, don: payCost(state, c.uid) }));
  return [...cards, ...events];
}

/** Les Contres les moins chers qui, ensemble, apportent `need` ; null si la main n'y suffit pas. */
export function cheapestCounters(counters: Counter[], need: number, don: number): { price: number; used: Counter[] } | null {
  if (need <= 0) return { price: 0, used: [] };
  const pool = [...counters].sort((a, b) => a.price / a.value - b.price / b.value).slice(0, 12);
  let best: { price: number; used: Counter[] } | null = null;
  const search = (from: number, value: number, price: number, paid: number, used: Counter[]) => {
    if (best && price >= best.price) return;
    if (value >= need) {
      best = { price, used };
      return;
    }
    for (let i = from; i < pool.length; i++) {
      const c = pool[i];
      if (paid + c.don <= don) search(i + 1, value + c.value, price + c.price, paid + c.don, [...used, c]);
    }
  };
  search(0, 0, 0, 0, []);
  return best;
}

function defense(state: GameState, me: PlayerId): GameAction[] {
  const battle = state.battle!;
  if (state.cards[battle.target].owner !== me) return [];
  const target = battle.target;
  const need = neededCounter(state, target);
  const don = activeDon(state, me).length;
  const counters = need > 0 || battle.step === 'block' ? myCounters(state, me) : [];

  // [On Your Opponent's Attack] : s'il faut défausser pour la payer, seulement quand cela suffit à sauver.
  const reactions =
    need > 0
      ? attackReactions(state, me).filter((a) => {
          if (a.type !== 'activateEffect') return true;
          const text = effectText(dataOf(state, a.uid), "On Your Opponent's Attack") ?? '';
          const boost = Number(/[+\-−](\d{4,5}) power/i.exec(text)?.[1] ?? 0);
          if (!/trash \d+ card/i.test(text)) return true;
          return need <= boost && lossIfHit(state, me, target) > 15;
        })
      : [];

  /** Le moins cher entre laisser toucher et contrer. */
  const price = (uid: string) => {
    const lack = neededCounter(state, uid);
    if (lack <= 0) return 0;
    const plan = cheapestCounters(counters, lack, don);
    return Math.min(lossIfHit(state, me, uid), plan ? plan.price : Infinity);
  };

  if (battle.step === 'block') {
    // Bloquer épuise le Bloqueur : petit prix même quand il résiste.
    const blockers = availableBlockers(state, me)
      .map((uid) => ({ uid, price: 4 + price(uid) }))
      .filter((b) => b.price < price(target))
      .sort((a, b) => a.price - b.price);
    return [
      ...reactions,
      ...blockers.map((b): GameAction => ({ type: 'block', player: me, blocker: b.uid })),
      { type: 'block', player: me, blocker: null },
    ];
  }

  const done: GameAction = { type: 'endCounters', player: me };
  if (need <= 0) return [done];
  const plan = cheapestCounters(counters, need, don);
  if (!plan || plan.price >= lossIfHit(state, me, target)) return [...reactions, done];
  // Les Événements d'abord (tant que leurs DON!! sont là), puis les plus gros Contres.
  const next = [...plan.used].sort((a, b) => b.don - a.don || b.value - a.value);
  return [...reactions, ...next.map((c) => c.action), done];
}

// ---------- Poser des cartes ----------

interface Play {
  kind: 'character' | 'stage' | 'event' | 'ability';
  cost: number;
  value: number;
  /** À poser avant d'attaquer (effet à l'arrivée, [Rush], Terrain…). */
  early: boolean;
  /** Seulement après les attaques, même quand tout le reste se pose avant. */
  late?: boolean;
  action: GameAction;
}

/** DON!! actives qu'un texte demande d'épuiser (« You may rest 4 of your DON!! cards »). */
const restedDon = (text: string) => Number(/rest (\d+) of your DON!!/i.exec(text)?.[1] ?? 0);

/** Ce qu'un effet payé en DON!! rapporte : on le déroule sur une copie et on compare les deux tables. */
function abilityValue(state: GameState, me: PlayerId, action: GameAction): number {
  const total = (s: GameState, p: PlayerId) => s.players[p].zones.characters.reduce((sum, u) => sum + boardValue(s, u), 0);
  let next = applyAction(state, action);
  for (let i = 0; i < 16 && next.pending[0]?.player === me; i++) {
    const step = mediumCandidates(next, me).find((a) => accepted(next, a));
    if (!step) break;
    next = applyAction(next, step);
  }
  const them = opponentOf(me);
  // Des cartes piochées, seul le nombre compte.
  const cards = next.players[me].zones.hand.length - state.players[me].zones.hand.length;
  return total(next, me) - total(state, me) + total(state, them) - total(next, them) + cards * 8;
}

function possiblePlays(state: GameState, me: PlayerId, finishing: boolean): Play[] {
  const zones = state.players[me].zones;
  const life = zones.life.length;
  const don = activeDon(state, me).length;
  const weakest = Math.min(...zones.characters.map((u) => boardValue(state, u)));
  /** Se séparer d'un Contre coûte d'autant plus que la Vie est basse et la main petite. */
  const keep = (uid: string) => (counterValue(state, state.cards[uid]) / 1000) * (life <= 2 ? WEIGHTS.keepLow : WEIGHTS.keepHigh) * (zones.hand.length <= 3 ? 1.5 : 1);
  const plays = zones.hand.flatMap((uid): Play[] => {
    const data = dataOf(state, uid);
    const cost = payCost(state, uid);
    if (!data || cost > don) return [];
    const action: GameAction = { type: 'playCard', player: me, uid };
    if (data.category === 'event') {
      // « [Main] You may rest 5 of your DON!! cards » : le vrai prix de l'Événement.
      const price = cost + restedDon(mainText(data) ?? '');
      if (price > don) return [];
      // Une attaque imblocable ne sert à rien sans Bloqueur en face.
      if (/gains \[Unblockable\]/i.test(data.text) && !state.players[opponentOf(me)].zones.characters.some((u) => !state.cards[u].rested && isBlocker(state, u))) return [];
      const returned = Number(/\[Main\] DON!!\s*[-−](\d+)/i.exec(data.text)?.[1] ?? 0);
      const value = 14 + price * 5 - keep(uid) - returned * WEIGHTS.donReturn;
      return value > 0 && mainEvent(state, me, uid).length ? [{ kind: 'event', cost: price, value, early: true, action }] : [];
    }
    if (data.category === 'stage') {
      if (!worthPlayingStage(state, me, uid)) return [];
      const [base, first, perDon] = WEIGHTS.stage;
      const value = base + (zones.stage.length ? 0 : first) + cost * perDon - keep(uid) * 0.5;
      return value > 0 ? [{ kind: 'stage', cost, value, early: true, action }] : [];
    }
    if (data.category !== 'character' || keepForLater(state, me, uid)) return [];
    const rush = hasKeyword(state, state.cards[uid], 'Rush') || hasKeyword(state, state.cards[uid], 'Rush: Character');
    const onPlay = hasTiming(data, 'On Play');
    const works = onPlay && onPlayWorks(state, me, uid);
    let value = boardValue(state, uid) - keep(uid);
    if (isBlocker(state, uid) && life <= 2) value += 15;
    // Un effet à l'arrivée qui ne ferait rien : mieux vaut attendre, surtout pour une petite carte.
    if (onPlay) value += works ? 14 : -(8 + Math.max(0, 6 - cost) * 3);
    if (zones.characters.length >= 5) value -= weakest + 8;
    return [{ kind: 'character', cost, value, early: works || rush, action }];
  });
  // Le plan du deck (niveau Difficile) change leur valeur, ou les fait passer après les attaques.
  const plan = activePlan(me);
  const adjusted = !plan?.play || finishing
    ? plays
    : plays.map((play): Play => {
        const { value, late } = plan.play!(state, me, (play.action as Extract<GameAction, { type: 'playCard' }>).uid, play.value);
        return { ...play, value, early: !late && play.early, late };
      });
  // Une carte qui ne vaut rien maintenant reste en main.
  return adjusted.filter((play) => play.value > 0);
}

/** Le meilleur ensemble de cartes à poser avec `budget` DON!!, le reste pouvant renforcer des attaques. */
function bestPlays(plays: Play[], budget: number, slots: number, attackers: number): Play[] {
  const pool = [...plays].sort((a, b) => b.value - a.value).slice(0, 11);
  let best: Play[] = [];
  let bestScore = -Infinity;
  for (let mask = 0; mask < 1 << pool.length; mask++) {
    let cost = 0;
    let value = 0;
    let characters = 0;
    let stages = 0;
    const set: Play[] = [];
    for (let i = 0; i < pool.length; i++) {
      if (!(mask & (1 << i))) continue;
      const play = pool[i];
      cost += play.cost;
      value += play.value;
      if (play.kind === 'character') characters++;
      if (play.kind === 'stage') stages++;
      set.push(play);
    }
    // Plateau plein : un seul Personnage de remplacement.
    if (cost > budget || characters > Math.max(1, slots) || stages > 1) continue;
    const score = value + WEIGHTS.donIdle * Math.min(budget - cost, attackers * 2);
    if (score > bestScore) {
      bestScore = score;
      best = set;
    }
  }
  return best;
}

// ---------- Attaques ----------

interface Attack {
  attacker: string;
  target: string;
  don: number;
  score: number;
}

/** Prix à payer, en s'épuisant, pour attaquer avec ce Personnage. */
function exposure(state: GameState, me: PlayerId, uid: string): number {
  const zones = state.players[me].zones;
  if (zones.leader.includes(uid)) return 0;
  const them = state.players[opponentOf(me)].zones;
  // Personne en face pour en profiter (leurs cartes attaqueront à leur tour).
  const punishers = [...them.leader, ...them.characters].filter((u) => (dataOf(state, u)?.power ?? 0) >= (dataOf(state, uid)?.power ?? 0));
  let price = punishers.length ? boardValue(state, uid) * WEIGHTS.exposure : 0;
  if (isBlocker(state, uid)) price += zones.life.length <= 2 ? WEIGHTS.blockerLow : 8;
  return price;
}

/** Reste-t-il assez d'attaques pour finir la partie ce tour-ci ? */
export function canFinish(state: GameState, me: PlayerId, attackers: string[]): boolean {
  const them = state.players[opponentOf(me)].zones;
  const life = them.life.length;
  if (life > 2) return false;
  const don = activeDon(state, me).length;
  const leader = them.leader[0];
  let spent = 0;
  let hits = 0;
  for (const uid of [...attackers].sort((a, b) => powerOf(state, b) - powerOf(state, a))) {
    if (!canBeAttacked(state, me, leader, uid)) continue;
    const need = Math.max(0, Math.ceil((powerOf(state, leader) - powerOf(state, uid)) / 1000));
    if (spent + need > don) continue;
    spent += need;
    hits++;
  }
  const blockers = them.characters.filter((u) => !state.cards[u].rested && isBlocker(state, u)).length;
  return hits - blockers >= life + 1;
}

/** Les attaques à mener avec `budget` DON!!, dans l'ordre où les lancer. */
function planAttacks(state: GameState, me: PlayerId, attackers: string[], budget: number, finishing: boolean, style?: AttackStyle): Attack[] {
  const them = state.players[opponentOf(me)].zones;
  const leader = them.leader[0];
  const life = them.life.length;
  const reach = Math.min(1, them.hand.length / 4);
  const leaderValues = style?.leader ?? WEIGHTS.leader;
  const leaderValue = finishing ? 200 : leaderValues[Math.min(life, leaderValues.length - 1)];

  const option = (attacker: string, target: string, don: number): Attack | null => {
    const margin = Math.floor((powerOf(state, attacker) + don * 1000 - powerOf(state, target)) / 1000);
    if (margin < 0) return null;
    const onLeader = target === leader;
    let value = onLeader
      ? leaderValue
      : style
        ? style.character(state, me, target)
        : boardValue(state, target) - 10 - costOf(state, target) * 7 + WEIGHTS.threat[0] + costOf(state, target) * WEIGHTS.threat[1];
    const card = state.cards[attacker];
    if (onLeader && life > 0 && hasKeyword(state, card, 'Double Attack')) value *= 1.7;
    if (onLeader && hasKeyword(state, card, 'Banish')) value += 10;
    const stopped = WEIGHTS.stopped[Math.min(margin, WEIGHTS.stopped.length - 1)] * reach * (style && !onLeader ? style.stopCharacter : 1);
    // Même arrêtée, l'attaque coûte des cartes à l'adversaire.
    const forced = them.hand.length ? Math.min(margin + 1, 4) * WEIGHTS.forced : 0;
    const score = (1 - stopped) * value + stopped * forced - don * WEIGHTS.donCost - (finishing ? 0 : exposure(state, me, attacker));
    return { attacker, target, don, score };
  };

  // La table des DON!! redemande souvent la même attaque : chacune n'est estimée qu'une fois.
  const known = new Map<string, Attack | null>();
  const estimate = (attacker: string, target: string, don: number): Attack | null => {
    const key = `${attacker}>${target}>${don}`;
    let attack = known.get(key);
    if (attack === undefined) known.set(key, (attack = option(attacker, target, don)));
    return attack;
  };

  const banned = new Set<string>();
  for (let round = 0; ; round++) {
    // Répartition des DON!! : la meilleure somme sur tous les attaquants.
    let table: { score: number; attacks: Attack[] }[] = Array.from({ length: budget + 1 }, () => ({ score: 0, attacks: [] }));
    for (const attacker of attackers) {
      const targets = (finishing ? [leader] : [leader, ...them.characters]).filter(
        (t) => canBeAttacked(state, me, t, attacker) && !banned.has(`${attacker}>${t}`),
      );
      table = table.map((without, spend) => {
        let best = without;
        for (let don = 0; don <= spend; don++) {
          for (const target of targets) {
            const attack = estimate(attacker, target, don);
            if (!attack || attack.score <= 0) continue;
            const rest = table[spend - don];
            if (rest.score + attack.score > best.score) best = { score: rest.score + attack.score, attacks: [...rest.attacks, attack] };
          }
        }
        return best;
      });
    }
    const plan = table[budget].attacks;
    // Deux attaquants sur le même Personnage : le second chercherait à frapper une carte déjà partie.
    const twice = plan.filter((a) => a.target !== leader && plan.some((b) => b !== a && b.target === a.target && b.score >= a.score));
    if (twice.length && round < 12) {
      banned.add(`${twice[0].attacker}>${twice[0].target}`);
      continue;
    }
    // D'abord les cartes qui se redressent en payant des DON!! encore actives, puis les Personnages
    // visés, puis le Leader en commençant par les petites attaques.
    const rank = (a: Attack) => {
      if (/\[When Attacking\].*return \d+ of your active DON!!/i.test(textOf(state, a.attacker))) return -1e6;
      if (a.target !== leader) return -1e5 - a.score;
      return powerOf(state, a.attacker) + a.don * 1000;
    };
    return plan.sort((a, b) => rank(a) - rank(b));
  }
}

// ---------- Tour ----------

/** DON!! à garder actives pour un Contre payant au tour adverse. */
export function counterReserve(state: GameState, me: PlayerId): number {
  const zones = state.players[me].zones;
  if (zones.life.length > 3) return 0;
  const costs = zones.hand
    .filter((u) => dataOf(state, u)?.category === 'event' && /\[Counter\]/.test(textOf(state, u)))
    .map((u) => costOf(state, u))
    .filter((c) => c > 0 && c <= 2);
  return costs.length ? Math.min(...costs) : 0;
}

function mainPhase(state: GameState, me: PlayerId, developFirst: boolean, style?: AttackStyle): GameAction[] {
  const zones = state.players[me].zones;
  const don = activeDon(state, me);
  const attackers = [...zones.leader, ...zones.characters].filter((uid) => !canAttack(state, me, uid));
  const finishing = canFinish(state, me, attackers);

  // Les effets qui épuisent leur carte attendent que les attaques soient passées.
  const first: GameAction[] = [];
  const last: GameAction[] = [];
  // Ceux qui donnent des DON!! épuisées attendent que les cartes posées en aient épuisé.
  const afterPlays: GameAction[] = [];
  // Les effets payés en DON!! se comparent aux cartes qu'on pourrait poser à la place.
  const abilities: Play[] = [];
  for (const action of activations(state, me)) {
    if (action.type !== 'activateEffect') continue;
    const text = effectText(dataOf(state, action.uid), 'Activate: Main') ?? '';
    const cost = restedDon(text);
    if (!attackers.length && /opponent's Characters? [−-]\d+ power during this turn/i.test(text)) continue;
    if (cost > 0) {
      // Un effet qui puise dans le deck n'est pas déroulé à l'avance : ce serait regarder des cartes cachées.
      const value = /\b(?:your deck|Look at)\b(?! DON)/i.test(text.replace(/DON!! deck/gi, '')) ? cost * 6 : abilityValue(state, me, action);
      if (value > 0 && cost <= don.length) abilities.push({ kind: 'ability', cost, value, early: true, action });
      continue;
    }
    const restsAttacker = zones.characters.includes(action.uid) && /rest [^:]*this Character[^:]*:/i.test(text);
    (restsAttacker ? last : /rested DON!!/i.test(text) ? afterPlays : first).push(action);
  }

  const reserve = finishing ? 0 : counterReserve(state, me);
  let plays = [...possiblePlays(state, me, finishing), ...abilities];
  // Pour finir la partie, seules les cartes qui agissent tout de suite comptent.
  if (finishing) plays = plays.filter((p) => p.early);
  const chosen = bestPlays(plays, Math.max(0, don.length - reserve), 5 - zones.characters.length, attackers.length);
  // Une carte en jeu attend des DON!! épuisées pour les donner : tout se pose avant les attaques.
  const fuel = [...zones.leader, ...zones.characters, ...zones.stage].some((uid) => {
    const card = state.cards[uid];
    const data = dataOf(state, uid);
    return !card.rested && !usedThisTurn(state, card, 'Activate: Main') && /rested DON!!/i.test(effectText(data, 'Activate: Main') ?? '');
  });
  const before = (p: Play) => !p.late && (developFirst || fuel || p.early);
  // Les cartes qui agissent tout de suite d'abord, puis les autres.
  const early = chosen.filter(before).sort((a, b) => (developFirst ? Number(b.early) - Number(a.early) : 0) || b.value - a.value);
  const late = chosen.filter((p) => !before(p)).sort((a, b) => b.value - a.value);

  const budget = Math.max(0, don.length - reserve - late.reduce((s, p) => s + p.cost, 0));
  const attacks = planAttacks(state, me, attackers, budget, finishing, style).map((a): GameAction =>
    a.don > 0 ? { type: 'attachDon', donUid: don[0], targetUid: a.attacker } : { type: 'declareAttack', player: me, attacker: a.attacker, target: a.target },
  );

  return [
    ...first,
    ...early.map((p) => p.action),
    ...afterPlays,
    ...attacks,
    ...late.map((p) => p.action),
    ...last,
    { type: 'endTurn', player: me, at: Date.now() },
  ];
}
