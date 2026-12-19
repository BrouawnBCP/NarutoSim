// Application des actions sur l'état : fonction pure, déterministe.
// Les deux joueurs appliquent la même suite d'actions et obtiennent le même état.

import { getCard } from '../../cards/cardData';
import {
  counterValue,
  currentCost,
  damageReplacements,
  handCostReduction,
  currentPower,
  donDeckSize,
  effectText,
  hasKeyword,
  hasTiming,
  keywordsOf,
  matchesFilter,
  sameName,
  reactionInfo,
  durationUntil,
  type ReactionKind,
  SELF_REACTIONS,
  replacementsFor,
  discountFor,
  type ReplacementCost,
  REPLACEMENT_ONCE,
  mainText,
  startOfGameText,
  timingRestriction,
  isOncePerTurn,
  missingDon,
  usedThisTurn,
  withGained,
  type Removal,
  type Timing,
} from '../rules/cardRules';
import { effectParts } from '../rules/stepChoices';
import { cardNamed, fieldRule, forcedAttackTargets, ONCE_KEY, passiveAttack, passiveImmune } from '../rules/passives';
import type { AutoStamp, EffectOp, GameAction } from './actions';
import { cloneData } from '../../game/clone';
import { shuffled } from '../../game/random';
import { EMOTE_COOLDOWN, findEmote } from '../../game/emotes';
import {
  DON_CARD_ID,
  PLAYER_IDS,
  ZONE_IDS,
  type BanKind,
  type CardInstance,
  type CardStatus,
  type GameState,
  type PlayerId,
  type PlayerState,
  type ZoneId,
} from './types';

const DON_DECK_SIZE = 10;
const MAX_LOG = 200;

/** Noms des zones dans le journal. */
const ZONE_NAMES: Record<ZoneId, string> = {
  leader: 'Leader',
  deck: 'deck',
  hand: 'main',
  life: 'Vie',
  donDeck: 'deck DON!!',
  cost: 'zone de coût',
  characters: 'Personnages',
  stage: 'Terrain',
  trash: 'défausse',
};

export const STATUS_NAMES: Record<CardStatus, string> = {
  noAttack: 'ne peut pas attaquer',
  noBlock: 'ne peut pas bloquer',
  noKO: 'ne peut pas être K.O.',
  noKOBattle: 'ne peut pas être K.O. en combat',
  noKOEffect: 'ne peut pas être K.O. par un effet adverse',
  unblockable: 'imblocable',
  noRefresh: 'ne se redresse pas',
  noRest: 'ne peut pas s’épuiser',
  negated: 'effets annulés',
  attackActive: 'peut attaquer les Personnages actifs',
  attackTax: 'doit défausser 2 cartes pour attaquer',
};

/** Zones où une carte arrive face cachée par défaut. */
const HIDDEN_ZONES: readonly ZoneId[] = ['deck', 'hand', 'life'];
/** Actions faites à la main qui peuvent résoudre un effet sans passer par l'assistant. */
const MANUAL_ACTIONS: readonly GameAction['type'][] = [
  'applyEffect', 'moveCard', 'draw', 'shuffle', 'setRested', 'flip', 'addDon', 'attachDon', 'detachAllDon', 'setPowerModifier', 'toggleStatus',
];

function emptyZones(): Record<ZoneId, string[]> {
  return Object.fromEntries(ZONE_IDS.map((z) => [z, [] as string[]])) as Record<ZoneId, string[]>;
}

function emptyPlayer(id: PlayerId, name: string): PlayerState {
  return { id, name, zones: emptyZones() };
}

export function createInitialState(names: Record<PlayerId, string>): GameState {
  return {
    seq: 0,
    lobby: { decks: {} },
    settings: { assisted: false, turnTimer: 0 },
    pending: [],
    players: { p1: emptyPlayer('p1', names.p1), p2: emptyPlayer('p2', names.p2) },
    cards: {},
    turn: { number: 0, activePlayer: 'p1', phase: 'setup' },
    log: [],
  };
}

export function findCardLocation(
  state: GameState,
  uid: string,
): { player: PlayerId; zone: ZoneId; index: number } | null {
  for (const player of PLAYER_IDS) {
    for (const zone of ZONE_IDS) {
      const index = state.players[player].zones[zone].indexOf(uid);
      if (index !== -1) return { player, zone, index };
    }
  }
  return null;
}

function newCard(state: GameState, owner: PlayerId, cardId: string, faceUp: boolean): CardInstance {
  const uid = `${owner}-${Object.keys(state.cards).length}`;
  const card: CardInstance = {
    uid,
    cardId,
    owner,
    faceUp,
    rested: false,
    attachedDon: [],
    powerModifier: 0,
  };
  state.cards[uid] = card;
  return card;
}

/** Le geste automatique vise-t-il encore l'effet tel qu'il a été lu (pas un envoi en double) ? */
function stampFits(effect: { uid: string; timing: string; done?: number[] }, stamp: AutoStamp): boolean {
  return effect.uid === stamp.uid && effect.timing === stamp.timing && (effect.done?.length ?? 0) === stamp.at;
}

function log(state: GameState, player: PlayerId | null, text: string): void {
  state.log.push({ seq: state.seq, player, text });
  if (state.log.length > MAX_LOG) state.log.splice(0, state.log.length - MAX_LOG);
}

/** Renvoie les DON!! attachées à une carte dans la zone de coût de leur propriétaire, épuisées. */
function returnAttachedDon(state: GameState, card: CardInstance): void {
  for (const donUid of card.attachedDon) {
    const don = state.cards[donUid];
    if (!don) continue;
    don.rested = true;
    state.players[don.owner].zones.cost.push(donUid);
  }
  card.attachedDon = [];
}

function moveTopCards(state: GameState, player: PlayerId, from: ZoneId, to: ZoneId, count: number, faceUp: boolean): number {
  const zones = state.players[player].zones;
  const moved = zones[from].splice(0, count);
  for (const uid of moved) state.cards[uid].faceUp = faceUp;
  zones[to].push(...moved);
  return moved.length;
}

/**
 * Lancer de dés de l'avant-partie : les deux decks verrouillés sont posés sur la table
 * (mélange, main de départ, illustration DON!!). Les cartes de Vie seront posées après
 * la décision de mulligan. Le plus haut dé gagne et choisira qui commence.
 */
function rollDice(state: GameState, p1: number, p2: number): GameState {
  const decks = state.lobby?.decks;
  if (!decks?.p1 || !decks.p2 || state.lobby.dice || p1 === p2) return state;
  let next = state;
  for (const player of PLAYER_IDS) {
    const d = decks[player]!;
    next = applyAction(next, { type: 'loadDeck', player, leader: d.leader, deck: d.deck, seed: d.seed, arts: d.arts });
    next = applyAction(next, { type: 'draw', player, count: d.handSize });
    if (d.donArt) next = applyAction(next, { type: 'setDonArt', player, artId: d.donArt });
    if (d.sleeve) next = applyAction(next, { type: 'setSleeve', player, sleeve: d.sleeve });
  }
  const winner: PlayerId = p1 > p2 ? 'p1' : 'p2';
  next.lobby = { ...next.lobby, dice: { p1, p2, first: winner }, mulligan: {} };
  log(next, null, `lancer de dés : ${next.players.p1.name} ${p1}, ${next.players.p2.name} ${p2} — ${next.players[winner].name} choisit qui commence`);
  return next;
}

/** Les deux joueurs ont décidé de leur mulligan : la partie commence. */
function startIfReady(state: GameState): void {
  const { startingPlayer, mulligan } = state.lobby;
  if (!startingPlayer || !mulligan?.p1 || !mulligan.p2) return;
  state.turn = { number: 0, activePlayer: startingPlayer, phase: 'main', firstPlayer: startingPlayer };
  log(state, null, `la partie commence : ${state.players[startingPlayer].name} joue en premier`);
  if (state.settings?.assisted) startTurn(state, startingPlayer, Date.now());
  else state.turn.number = 1;
  // Effets de Leader « At the start of the game, … » : le premier joueur d'abord.
  for (const player of [startingPlayer, opponentOf(startingPlayer)]) {
    const leader = state.players[player].zones.leader[0];
    if (leader && startOfGameText(getCard(state.cards[leader].cardId))) {
      pushEffect(state, player, leader, 'Start of Game');
      log(state, player, `résout l'effet de début de partie de ${cardName(state, leader)}`);
    }
  }
}

/**
 * Solo (pas de lancer de dés) : en mode assisté, le premier tour démarre dès que le deck du joueur
 * actif est posé (sinon la table resterait en phase de préparation, sans pouvoir jouer).
 */
function startSoloIfReady(state: GameState): void {
  if (!state.settings?.assisted || state.lobby?.dice || state.turn.phase !== 'setup') return;
  const player = state.turn.activePlayer;
  if (!state.players[player].zones.leader.length) return;
  state.turn = { ...state.turn, number: 0, firstPlayer: player };
  startTurn(state, player, Date.now());
}

// ---------- Règles (mode assisté) ----------

const opponentOf = (p: PlayerId): PlayerId => (p === 'p1' ? 'p2' : 'p1');

/** Avertissement affiché au joueur (action refusée) : entrée de journal préfixée par ⚠. */
function refuse(state: GameState, player: PlayerId, reason: string): GameState {
  log(state, player, `⚠ ${reason}`);
  return state;
}

/**
 * Salle à deux dont la partie n'a pas encore commencé (dés, choix du premier joueur ou mulligan
 * en cours) : aucune action de jeu n'est possible tant que les cartes de Vie ne sont pas posées.
 */
export function notStarted(state: GameState): boolean {
  return !!state.lobby?.dice && !state.turn.firstPlayer;
}

/** Premier tour de ce joueur (il ne peut pas attaquer ; le premier joueur ne pioche pas et n'a qu'1 DON!!). */
export function isFirstTurnOf(state: GameState, player: PlayerId): boolean {
  const first = state.turn.firstPlayer;
  if (!first) return false;
  return (state.turn.number === 1 && player === first) || (state.turn.number === 2 && player !== first);
}

function cardName(state: GameState, uid: string): string {
  const card = state.cards[uid];
  return getCard(card?.cardId ?? '')?.name ?? card?.cardId ?? '?';
}

/** Défaite : le jeu s'arrête, l'écran de fin s'affiche. */
function lose(state: GameState, loser: PlayerId, reason: string): void {
  if (state.gameOver) return;
  state.gameOver = { winner: opponentOf(loser), reason };
  state.battle = undefined;
  state.pending = [];
  log(state, null, `🏆 ${state.players[opponentOf(loser)].name} gagne la partie (${reason})`);
}

/** Pioche avec vérification du deck vide (défaite en mode assisté). */
function drawCards(state: GameState, player: PlayerId, count: number): number {
  const n = moveTopCards(state, player, 'deck', 'hand', count, false);
  // « When you draw a card outside of your Draw Phase » (OP05-053).
  if (n > 0 && state.turn.phase !== 'draw') onReaction(state, player, 'drawOutside');
  if (state.settings.assisted && state.players[player].zones.deck.length === 0) {
    // Règles de Leader : « you do not lose when your deck has 0 cards » (OP15-022),
    // « when your deck is reduced to 0, you win the game instead of losing » (P-117).
    const leaderText = getCard(state.cards[state.players[player].zones.leader[0]]?.cardId ?? '')?.text ?? '';
    if (/you win the game instead of losing/i.test(leaderText)) lose(state, opponentOf(player), 'deck adverse vide : règle de son Leader');
    else if (!/you do not lose when your deck has 0 cards/i.test(leaderText)) lose(state, player, 'deck vide');
  }
  return n;
}

/** Personnage que le Terrain de Doflamingo (OP05-040) empêche de se redresser. */
function frozenByStage(state: GameState, card: CardInstance): boolean {
  if (!state.settings.assisted) return false;
  return (['p1', 'p2'] as PlayerId[]).some((p) => {
    const rule = fieldRule(state, p, /all Characters with a cost of 5 or less do not become active/i);
    if (!rule) return false;
    const leader = getCard(state.cards[state.players[p].zones.leader[0]]?.cardId ?? '');
    return !!leader && cardNamed(leader, 'Donquixote Doflamingo') && currentCost(state, card) <= 5;
  });
}

/** Carte Vie prise en main : sous le deck si elle est visible et que le Leader l'exige (ST13-003). */
function lifeToHandZone(state: GameState, player: PlayerId, uid: string): 'hand' | 'deck' {
  const rule = fieldRule(state, player, /face-up Life cards are placed at the bottom of your deck instead/i);
  return state.settings.assisted && rule && state.cards[uid].faceUp ? 'deck' : 'hand';
}

/**
 * « … have their effects negated » (OP13-064) : le statut suit la présence de la carte qui l'impose.
 */
function syncNegatingAuras(state: GameState): void {
  for (const player of ['p1', 'p2'] as PlayerId[]) {
    const z = state.players[player].zones;
    const source = fieldRule(state, player, /Characters that do not have a type including "[^"]+" have their effects negated/i);
    const type = source && /do not have a type including "([^"]+)"/i.exec(getCard(source.cardId)?.text ?? '')?.[1];
    for (const uid of [...z.leader, ...z.characters]) {
      const card = state.cards[uid];
      const hit = !!type && state.settings.assisted && !(getCard(card.cardId)?.subTypes ?? '').toLowerCase().includes(type.toLowerCase());
      if (hit && !card.statuses?.includes('negated')) {
        card.statuses = [...(card.statuses ?? []), 'negated'];
        card.negatedByAura = true;
      } else if (!hit && card.negatedByAura) {
        card.statuses = card.statuses?.filter((s) => s !== 'negated');
        delete card.negatedByAura;
      }
    }
  }
}

/**
 * Début de tour automatique : Redressement (DON!! attachées rendues, tout redressé),
 * Pioche (sauf au premier tour du premier joueur), DON!! (+2, ou +1 au premier tour du premier joueur).
 */
function startTurn(state: GameState, player: PlayerId, at: number): void {
  state.turn = { ...state.turn, number: state.turn.number + 1, activePlayer: player, phase: 'refresh', startedAt: at };
  const zones = state.players[player].zones;
  for (const uid of [...zones.leader, ...zones.characters]) returnAttachedDon(state, state.cards[uid]);
  for (const uid of [...zones.leader, ...zones.characters, ...zones.stage, ...zones.cost]) {
    // Statut « ne se redresse pas » (effet adverse) : la carte reste épuisée, le statut tombe.
    if (state.cards[uid].statuses?.includes('noRefresh')) {
      state.cards[uid].statuses = state.cards[uid].statuses!.filter((s) => s !== 'noRefresh');
      continue;
    }
    // « all Characters with a cost of 5 or less do not become active in … Refresh Phases » (OP05-040).
    if (zones.characters.includes(uid) && frozenByStage(state, state.cards[uid])) continue;
    state.cards[uid].rested = false;
  }

  const firstPlayersFirstTurn = state.turn.number === 1 && player === state.turn.firstPlayer;
  state.turn.phase = 'draw';
  if (!firstPlayersFirstTurn) drawCards(state, player, 1);
  if (state.gameOver) return;

  state.turn.phase = 'don';
  const don = moveTopCards(state, player, 'donDeck', 'cost', firstPlayersFirstTurn ? 1 : 2, true);
  // « 1 DON!! card placed during your DON!! Phase is given to your Leader » (OP13-003).
  if (don > 0 && state.settings.assisted && fieldRule(state, player, /DON!! card placed during your DON!! Phase is given to your Leader/i)) {
    const given = zones.cost.pop()!;
    state.cards[zones.leader[0]].attachedDon.push(given);
    log(state, player, 'donne 1 DON!! de sa phase DON!! à son Leader (effet permanent)');
  }
  state.turn.phase = 'main';
  const toRest = state.players[player].restDonNext;
  if (toRest) {
    delete state.players[player].restDonNext;
    const rested = activeDon(state, player).slice(0, toRest);
    for (const uid of rested) state.cards[uid].rested = true;
    log(state, player, `épuise ${rested.length} DON!! au début de sa Main Phase (effet adverse)`);
  }
  log(
    state,
    player,
    `commence le tour ${state.turn.number} : cartes redressées${firstPlayersFirstTurn ? ', pas de pioche' : ', pioche 1 carte'}, +${don} DON!!`,
  );
  onReaction(state, player, 'turnStart');
}

/** Fin de tour : les effets « pendant ce tour » s'arrêtent (modificateurs de puissance remis à 0). */
function endTurnCleanup(state: GameState): void {
  for (const card of Object.values(state.cards)) card.powerModifier = 0;
  expireKeywords(state);
}

/**
 * Fin de tour : les effets temporaires qui finissent avec ce tour tombent (mots-clés gagnés,
 * bonus de puissance et de coût prolongés, statuts posés par un effet, interdictions de jouer).
 */
function expireKeywords(state: GameState): void {
  const n = state.turn.number;
  for (const card of Object.values(state.cards)) {
    if (card.gainedKeywords) {
      card.gainedKeywords = card.gainedKeywords.filter((k) => k.until > n);
      if (card.gainedKeywords.length === 0) card.gainedKeywords = undefined;
    }
    if (card.gainedAttributes) {
      card.gainedAttributes = card.gainedAttributes.filter((a) => a.until > n);
      if (card.gainedAttributes.length === 0) card.gainedAttributes = undefined;
    }
    if (card.powerMods) {
      card.powerMods = card.powerMods.filter((m) => m.until > n);
      if (card.powerMods.length === 0) card.powerMods = undefined;
    }
    if (card.costMods) {
      card.costMods = card.costMods.filter((m) => m.until > n);
      if (card.costMods.length === 0) card.costMods = undefined;
    }
    if (card.statusUntil) {
      for (const [status, until] of Object.entries(card.statusUntil) as [CardStatus, number][]) {
        if (until > n) continue;
        delete card.statusUntil[status];
        card.statuses = card.statuses?.filter((s) => s !== status);
        if (card.statuses?.length === 0) card.statuses = undefined;
      }
      if (Object.keys(card.statusUntil).length === 0) card.statusUntil = undefined;
    }
  }
  for (const id of PLAYER_IDS) {
    const p = state.players[id];
    if (p.noPlayCharacters && p.noPlayCharacters.until <= n) p.noPlayCharacters = undefined;
    if (p.bans) {
      for (const [ban, until] of Object.entries(p.bans) as [BanKind, number][]) if (until <= n) delete p.bans[ban];
      if (Object.keys(p.bans).length === 0) p.bans = undefined;
    }
  }
}

/** Une carte quitte le terrain : elle redevient un nouvel objet (statuts, bonus et malus effacés). */
function resetCard(card: CardInstance): void {
  card.rested = false;
  card.powerModifier = 0;
  card.statuses = undefined;
  card.gainedKeywords = undefined;
  card.gainedAttributes = undefined;
  card.powerMods = undefined;
  card.costMods = undefined;
  card.statusUntil = undefined;
}

/** Pose un statut temporaire (retiré à la fin du tour `until`, ou gardé s'il était déjà permanent). */
function addTimedStatus(card: CardInstance, status: CardStatus, until: number): void {
  const had = card.statuses?.includes(status);
  if (had && card.statusUntil?.[status] === undefined) return; // Déjà posé à la main : on n'y touche pas.
  if (!had) card.statuses = [...(card.statuses ?? []), status];
  card.statusUntil = { ...card.statusUntil, [status]: Math.max(until, card.statusUntil?.[status] ?? 0) };
}

/** « Then, you cannot … during this turn » : l'interdiction est-elle en cours (mode assisté) ? */
function banned(state: GameState, player: PlayerId, ban: BanKind): boolean {
  const until = state.players[player].bans?.[ban];
  return !!state.settings?.assisted && until !== undefined && until >= state.turn.number;
}

/** Les effets retardés de ce moment deviennent des effets en attente ; vrai s'il y en avait. */
function releaseDelayed(state: GameState, when: 'turn' | 'battle'): boolean {
  const due = (state.delayed ?? []).filter((d) => d.when === when);
  if (!due.length) return false;
  const rest = state.delayed!.filter((d) => d.when !== when);
  state.delayed = rest.length ? rest : undefined;
  for (const d of due) {
    state.pending.push({ kind: 'effect', player: d.player, uid: d.uid, timing: 'Delayed', text: d.text, ...(d.targets ? { targets: d.targets } : {}) });
    log(state, d.player, `effet retardé de ${cardName(state, d.uid)} (fin du ${when === 'turn' ? 'tour' : 'combat'})`);
  }
  return true;
}

function activeDon(state: GameState, player: PlayerId): string[] {
  return state.players[player].zones.cost.filter((uid) => !state.cards[uid].rested);
}

/** Paie un coût en épuisant des DON!! actives. Renvoie false si le joueur n'en a pas assez. */
function payCost(state: GameState, player: PlayerId, cost: number): boolean {
  const available = activeDon(state, player);
  if (available.length < cost) return false;
  for (const uid of available.slice(0, cost)) state.cards[uid].rested = true;
  return true;
}

function removeFromZone(state: GameState, uid: string): void {
  const from = findCardLocation(state, uid);
  if (from) state.players[from.player].zones[from.zone].splice(from.index, 1);
}

/** Envoie une carte à la défausse de son propriétaire (DON!! attachées rendues, modificateurs effacés). */
function toTrash(state: GameState, uid: string): void {
  const card = state.cards[uid];
  removeFromZone(state, uid);
  returnAttachedDon(state, card);
  resetCard(card);
  card.faceUp = true;
  state.players[card.owner].zones.trash.push(uid);
}

/** `attachedDon` : DON!! attachées à prendre en compte pour [DON!! xN] (avant le K.O. pour [On K.O.]). */
function pushEffect(
  state: GameState,
  player: PlayerId,
  uid: string,
  timing: Timing | 'Main' | 'Start of Game' | 'Reaction' | `Reaction:${ReactionKind}`,
  attachedDon?: number,
): void {
  // [Your Turn] / [Opponent's Turn] devant le moment : l'effet ne s'active pas hors de ce tour
  // (ex. OP04-101 jouée par son [Trigger] pendant le tour adverse : pas de pioche [On Play]).
  const restriction = timingRestriction(getCard(state.cards[uid]?.cardId ?? ''), timing);
  const ownersTurn = state.turn.activePlayer === player;
  if (state.settings.assisted && ((restriction === 'yourTurn' && !ownersTurn) || (restriction === 'opponentsTurn' && ownersTurn))) {
    log(state, player, `l'effet [${timing}] de ${cardName(state, uid)} ne s'active pas : réservé au ${restriction === 'yourTurn' ? 'tour de son propriétaire' : 'tour adverse'}`);
    return;
  }
  const card = state.cards[uid];
  // Effet annulé (« negate the effect of … ») : la carte en jeu n'active plus ses effets.
  if (state.settings.assisted && card?.statuses?.includes('negated') && findCardLocation(state, uid)?.zone !== 'trash') {
    log(state, player, `l'effet [${timing}] de ${cardName(state, uid)} ne s'active pas : ses effets sont annulés`);
    return;
  }
  // [DON!! xN] : l'effet ne s'active qu'avec au moins N DON!! attachées à la carte.
  const need = state.settings.assisted && card ? missingDon(card, timing, attachedDon) : 0;
  if (need) {
    log(state, player, `l'effet [${timing}] de ${cardName(state, uid)} ne s'active pas : il faut ${need} DON!! attachée${need > 1 ? 's' : ''} ([DON!! x${need}])`);
    return;
  }
  // « [On Play] effects are negated » (OP09-081 : les siens en permanence, ceux de l'adversaire un moment).
  if (state.settings.assisted && timing === 'On Play' && (banned(state, player, 'onPlay') || fieldRule(state, player, /(?:^|\n)Your \[On Play\] effects are negated/i))) {
    log(state, player, `l'effet [On Play] de ${cardName(state, uid)} est annulé`);
    return;
  }
  // [Once Per Turn] : une seule activation par tour (mode assisté).
  if (state.settings.assisted && card && isOncePerTurn(getCard(card.cardId), timing)) {
    if (usedThisTurn(state, card, timing)) {
      log(state, player, `l'effet [${timing}] de ${cardName(state, uid)} a déjà été utilisé ce tour ([Once Per Turn])`);
      return;
    }
    card.usedOnce = { ...card.usedOnce, [timing]: state.turn.number };
  }
  state.pending.push({ kind: 'effect', player, uid, timing });
}

/** Retient un Événement activé ce tour (conditions « you have activated an Event … during this turn »). */
function noteEvent(state: GameState, player: PlayerId, cardId: string): void {
  const p = state.players[player];
  const same = p.eventsActivated?.turn === state.turn.number;
  p.eventsActivated = { turn: state.turn.number, cardIds: [...(same ? p.eventsActivated!.cardIds : []), cardId] };
  // « When you activate an Event » / « When your opponent activates an Event » : après l'effet de l'Événement.
  onReaction(state, player, 'ownEvent');
  onReaction(state, opponentOf(player), 'opponentEvent');
  onReaction(state, opponentOf(player), 'opponentBlocker', undefined, { event: true });
}

/** Pose une carte jouée à sa place, puis propose son effet [On Play] / [Main]. */
function placePlayed(state: GameState, player: PlayerId, uid: string, rested = false): void {
  const card = state.cards[uid];
  const data = getCard(card.cardId);
  const zones = state.players[player].zones;
  removeFromZone(state, uid);
  card.faceUp = true;
  // « Your Character cards are played rested » (OP09-022).
  card.rested = rested || (data?.category === 'character' && state.settings.assisted && !!fieldRule(state, player, /Your Character cards are played rested/i));
  card.playedTurn = state.turn.number;
  delete card.usedOnce; // Carte rejouée : nouvel objet, ses [Once Per Turn] repartent à zéro.
  if (data?.category === 'stage') {
    for (const old of [...zones.stage]) toTrash(state, old);
    zones.stage.push(uid);
    if (hasTiming(data, 'On Play')) pushEffect(state, player, uid, 'On Play');
  } else if (data?.category === 'event') {
    zones.trash.push(uid);
    if (eventMainText(card.cardId)) pushEffect(state, player, uid, 'Main');
    noteEvent(state, player, card.cardId);
  } else {
    zones.characters.push(uid);
    if (hasTiming(data, 'On Play')) pushEffect(state, player, uid, 'On Play');
  }
}

/**
 * Carte jouée par un effet (« play … rested », depuis le deck, la défausse, un [Trigger]…) : la limite
 * de 5 Personnages s'applique aussi. Au-delà, le joueur choisit d'abord lequel défausser (avant la
 * suite de l'effet en cours) ; la carte attend dans sa zone d'origine.
 */
function playByEffect(state: GameState, player: PlayerId, uid: string, opts: { rested?: boolean; fromTrash?: boolean } = {}): void {
  const data = getCard(state.cards[uid]?.cardId ?? '');
  if (state.settings.assisted && state.players[player].zones.hand.includes(uid) && /This card in your hand cannot be played by effects/i.test(data?.text ?? '')) {
    refuse(state, player, `${data!.name} ne peut pas être joué depuis la main par un effet`);
    return;
  }
  if (data?.category === 'character' && state.players[player].zones.characters.length >= 5) {
    state.pending.unshift({ kind: 'characterLimit', player, uid, ...(opts.rested ? { rested: true } : {}), ...(opts.fromTrash ? { fromTrash: true } : {}) });
    log(state, player, `a déjà 5 Personnages : doit en défausser un pour jouer ${data.name}`);
    return;
  }
  placePlayed(state, player, uid, opts.rested);
  if (opts.fromTrash) onPlayedFromTrash(state, player, uid);
}

/** Texte de l'effet [Main] d'un Événement. */
export function eventMainText(cardId: string): string | null {
  return mainText(getCard(cardId));
}

/**
 * « You cannot play Character cards (with a base cost of 7 or more) during this turn » (Alvida EB05-021) :
 * vaut aussi pour les Personnages joués par un effet. Renvoie le motif du refus, ou null.
 */
function playBan(state: GameState, player: PlayerId, uid: string): string | null {
  if (banned(state, player, 'playFromHand') && state.players[player].zones.hand.includes(uid)) {
    return "un effet t'interdit de jouer des cartes de ta main ce tour-ci";
  }
  const ban = state.players[player].noPlayCharacters;
  const data = getCard(state.cards[uid]?.cardId ?? '');
  if (!state.settings?.assisted || !ban || data?.category !== 'character' || (data.cost ?? 0) < ban.minCost) return null;
  return `un effet t'interdit de jouer des Personnages${ban.minCost ? ` de coût ${ban.minCost} ou plus` : ''} ce tour-ci`;
}

function playCard(state: GameState, player: PlayerId, uid: string): GameState {
  const card = state.cards[uid];
  const data = getCard(card?.cardId ?? '');
  if (!card || !data || card.owner !== player || !state.players[player].zones.hand.includes(uid)) return state;
  if (notStarted(state)) return refuse(state, player, "la partie n'a pas encore commencé (mulligan en cours)");
  if (state.turn.activePlayer !== player || state.turn.phase !== 'main') return refuse(state, player, "ce n'est pas ta phase principale");
  if (state.battle || state.pending.length) return refuse(state, player, 'termine d’abord le combat ou l’effet en cours');
  const ban = playBan(state, player, uid);
  if (ban) return refuse(state, player, ban);
  const cost = Math.max(0, (data.cost ?? 0) - (state.settings?.assisted ? handCostReduction(state, card) : 0));
  if (!payCost(state, player, cost)) {
    return refuse(state, player, `pas assez de DON!! actives pour jouer cette carte (coût ${cost})`);
  }
  log(state, player, `joue ${data.name} (coût ${cost})`);
  // La réduction « la prochaine fois » est consommée.
  if (state.settings?.assisted && discountFor(state, card)) state.players[player].discount = undefined;
  if (data.category === 'character' && state.players[player].zones.characters.length >= 5) {
    state.pending.push({ kind: 'characterLimit', player, uid });
    return state;
  }
  placePlayed(state, player, uid);
  return state;
}

/** Peut attaquer : Leader ou Personnage à soi, redressé, pas au premier tour, pas joué ce tour (sauf [Rush]). */
export function canAttack(state: GameState, player: PlayerId, uid: string): string | null {
  const card = state.cards[uid];
  const zones = state.players[player].zones;
  if (!card || card.owner !== player || !(zones.leader.includes(uid) || zones.characters.includes(uid))) return 'cette carte ne peut pas attaquer';
  if (notStarted(state)) return "la partie n'a pas encore commencé";
  // Bac à sable : les joueurs vérifient eux-mêmes les règles ; seul le combat est géré.
  if (!state.settings?.assisted) return state.battle || state.pending.length ? 'un combat ou un effet est déjà en cours' : null;
  if (state.turn.activePlayer !== player || state.turn.phase !== 'main') return "ce n'est pas ta phase principale";
  if (state.battle || state.pending.length) return 'un combat ou un effet est déjà en cours';
  if (isFirstTurnOf(state, player)) return 'on ne peut pas attaquer pendant son premier tour';
  if (card.rested) return 'cette carte est épuisée';
  if (card.statuses?.includes('noAttack')) return 'statut « ne peut pas attaquer »';
  if (passiveAttack(state, card, 'no')) return 'effet permanent « ne peut pas attaquer »';
  if (card.statuses?.includes('attackTax') && zones.hand.length < 2) return 'il faut défausser 2 cartes de la main pour attaquer';
  // Attaquer épuise la carte : impossible si elle ne peut pas s'épuiser.
  if (card.statuses?.includes('noRest')) return 'statut « ne peut pas s’épuiser » (attaquer l’épuiserait)';
  if (playedThisTurnNoRush(state, card) && !hasKeyword(state, card, 'Rush: Character')) {
    return 'un Personnage ne peut pas attaquer le tour où il est joué (sauf [Rush])';
  }
  return null;
}

/** Personnage joué ce tour, sans [Rush] ni [Rush: Character] : affiché grisé jusqu'à la fin du tour. */
export function justPlayedNoRush(state: GameState, card: CardInstance): boolean {
  return playedThisTurnNoRush(state, card) && !hasKeyword(state, card, 'Rush: Character');
}

/** Personnage joué ce tour, sans [Rush]. */
function playedThisTurnNoRush(state: GameState, card: CardInstance): boolean {
  return state.players[card.owner].zones.characters.includes(card.uid) && card.playedTurn === state.turn.number && !hasKeyword(state, card, 'Rush');
}

/**
 * Cibles possibles : le Leader adverse, ou un Personnage adverse épuisé (n'importe lequel en bac à sable).
 * [Rush: Character] : un Personnage joué ce tour ne peut viser que les Personnages.
 */
export function canBeAttacked(state: GameState, attacker: PlayerId, uid: string, attackerUid?: string): boolean {
  const zones = state.players[opponentOf(attacker)].zones;
  const sandbox = !state.settings?.assisted;
  // « You cannot attack a Leader during this turn ».
  if (banned(state, attacker, 'attackLeader') && zones.leader.includes(uid)) return false;
  const from = attackerUid ? state.cards[attackerUid] : undefined;
  // « This Leader cannot attack your opponent's Characters with a base cost of 7 or less » (OP12-020).
  if (from && banned(state, attacker, 'leaderAttackSmall') && state.players[attacker].zones.leader.includes(from.uid)) {
    if (zones.characters.includes(uid) && (getCard(state.cards[uid].cardId)?.cost ?? 0) <= 7) return false;
  }
  const charactersOnly = !sandbox && !!from && playedThisTurnNoRush(state, from);
  const noLeaderYet =
    !sandbox && !!from && from.playedTurn === state.turn.number && /cannot attack a Leader on the turn in which it is played/i.test(getCard(from.cardId)?.text ?? '');
  if (noLeaderYet && zones.leader.includes(uid)) return false;
  // « can also attack active Characters during this turn ».
  const anyCharacter = !!from && (!!from.statuses?.includes('attackActive') || passiveAttack(state, from, 'active'));
  // Passif du défenseur « your opponent cannot attack any card other than [Captain John] ».
  const forced = sandbox ? null : forcedAttackTargets(state, opponentOf(attacker));
  if (forced && !forced.includes(uid)) return false;
  return (zones.leader.includes(uid) && !charactersOnly) || (zones.characters.includes(uid) && (sandbox || anyCharacter || state.cards[uid].rested));
}

/** Bloqueurs possibles : Personnages du défenseur redressés avec [Blocker]. */
export function availableBlockers(state: GameState, defender: PlayerId): string[] {
  // [Unblockable] : l'attaque ne peut pas être bloquée.
  const battle = state.battle;
  const attacker = battle ? state.cards[battle.attacker] : undefined;
  if (attacker && hasKeyword(state, attacker, 'Unblockable')) return [];
  return state.players[defender].zones.characters.filter((uid) => {
    const c = state.cards[uid];
    // « Your opponent cannot activate [Blocker] (… with 2000 or less power) during this battle ».
    if (battle?.noBlocker) {
      const limited = battle.noBlockerMaxPower !== undefined || battle.noBlockerMaxCost !== undefined || battle.noBlockerMinPower !== undefined;
      if (!limited) return false;
      if (battle.noBlockerMaxPower !== undefined && currentPower(state, c) <= battle.noBlockerMaxPower) return false;
      if (battle.noBlockerMaxCost !== undefined && currentCost(state, c) <= battle.noBlockerMaxCost) return false;
      if (battle.noBlockerMinPower !== undefined && currentPower(state, c) >= battle.noBlockerMinPower) return false;
    }
    // Bloquer épuise le bloqueur : impossible avec le statut « ne peut pas s'épuiser ».
    return (
      !c.rested &&
      uid !== state.battle?.target &&
      !c.statuses?.includes('noBlock') &&
      !c.statuses?.includes('noRest') &&
      hasKeyword(state, c, 'Blocker')
    );
  });
}

const OPP_ATTACK: Timing = "On Your Opponent's Attack";

/** Coût « You may rest this Stage/Character/Leader: » d'un effet (la carte s'épuise à l'activation). */
function restsSelf(text: string | null): boolean {
  // Seul (« You may rest this Stage: ») ou composé (« You may rest 3 of your DON!! cards and this Character: »).
  // Aussi après un « DON!! −2, » (« DON!! −2, you may rest this Stage: », OP18-075).
  const cost = /^(?:\[[^\]]+\]\s*)*(?:DON!!\s*[-−]?\d+\s*,\s*)?(You may [^:]*):/i.exec(text ?? '')?.[1] ?? '';
  const self = 'this (?:Stage|Character|Leader|card)\\b';
  return new RegExp(`^You may rest ${self}|\\brest [^.]*?\\band ${self}|\\band rest ${self}`, 'i').test(cost);
}

/**
 * Effets [On Your Opponent's Attack] que le défenseur peut activer pendant le combat en cours :
 * Leader, Personnages et Terrain, pas encore utilisés pendant ce combat, et redressés si leur
 * coût est de s'épuiser. Seulement pendant l'étape d'attaque : avant de bloquer ou de contrer.
 */
export function opponentAttackEffects(state: GameState, defender: PlayerId): string[] {
  const battle = state.battle;
  if (!battle || battle.attackStepOver || state.cards[battle.attacker]?.owner === defender) return [];
  const zones = state.players[defender].zones;
  return [...zones.leader, ...zones.characters, ...zones.stage].filter((uid) => {
    const card = state.cards[uid];
    const text = effectText(getCard(card.cardId), OPP_ATTACK);
    if (text === null || battle.reacted?.includes(uid) || usedThisTurn(state, card, OPP_ATTACK) || missingDon(card, OPP_ATTACK)) return false;
    // Effets annulés (« negate the effect of … ») : rien à proposer.
    if (card.statuses?.includes('negated')) return false;
    return !(restsSelf(text) && (card.rested || card.statuses?.includes('noRest')));
  });
}

function declareAttack(state: GameState, player: PlayerId, attacker: string, target: string): GameState {
  const reason = canAttack(state, player, attacker);
  if (reason) return refuse(state, player, reason);
  if (!canBeAttacked(state, player, target, attacker)) {
    const forced = state.settings?.assisted ? forcedAttackTargets(state, opponentOf(player)) : null;
    if (forced && !forced.includes(target)) {
      const names = forced.map((u) => cardName(state, u)).join(', ');
      return refuse(state, player, `un effet adverse impose la cible de l'attaque${names ? ` : ${names}` : ' (aucune cible possible)'}`);
    }
    if (banned(state, player, 'attackLeader') && state.players[opponentOf(player)].zones.leader.includes(target)) {
      return refuse(state, player, "un effet t'interdit d'attaquer un Leader ce tour-ci");
    }
    if (canBeAttacked(state, player, target)) return refuse(state, player, '[Rush: Character] : le tour où il est joué, il ne peut attaquer que des Personnages');
    return refuse(state, player, state.settings?.assisted ? 'cible invalide : le Leader adverse ou un Personnage adverse épuisé' : 'cible invalide : le Leader ou un Personnage adverse');
  }
  state.cards[attacker].rested = true;
  state.battle = { attacker, target, originalTarget: target, step: 'block', attackBonus: 0, defenseBonus: 0 };
  log(
    state,
    player,
    `⚔ ${cardName(state, attacker)} (${currentPower(state, state.cards[attacker])}) attaque ${cardName(state, target)} (${currentPower(state, state.cards[target])})`,
  );
  if (hasTiming(getCard(state.cards[attacker].cardId), 'When Attacking')) pushEffect(state, player, attacker, 'When Attacking');
  // « When your Leader attacks or is attacked » (Edward.Newgate OP17-040).
  if (state.players[player].zones.leader.includes(attacker)) onReaction(state, player, 'leaderBattle');
  if (state.players[opponentOf(player)].zones.leader.includes(target)) onReaction(state, opponentOf(player), 'leaderBattle');
  onReaction(state, opponentOf(player), 'opponentAttack', attacker);
  if (state.players[player].zones.leader.includes(attacker) && state.players[opponentOf(player)].zones.leader.includes(target)) {
    onReaction(state, player, 'leaderAttack', attacker);
  }
  onBattles(state, attacker, target);
  // « … can attack unless your opponent trashes 2 cards from their hand whenever they attack » (OP08-043) : payé d'abord.
  if (state.settings?.assisted && state.cards[attacker].statuses?.includes('attackTax')) {
    state.pending.unshift({ kind: 'handChoice', player, by: opponentOf(player), count: 2, dest: 'trash' });
    log(state, player, 'doit défausser 2 cartes de sa main pour cette attaque');
  }
  if (availableBlockers(state, opponentOf(player)).length === 0) state.battle.step = 'counter';
  return state;
}

/** « When this Character battles "Strike" attribute Characters » : les deux combattants. */
function onBattles(state: GameState, attacker: string, target: string): void {
  for (const [uid, other] of [[attacker, target], [target, attacker]]) {
    if (state.players[state.cards[other].owner].zones.characters.includes(other)) {
      onReaction(state, state.cards[uid].owner, 'selfBattles', uid, { other });
    }
  }
}

/** Résolution du combat, puis retrait des statuts qui ne valaient que pour lui. */
function resolveBattle(state: GameState): void {
  const temporary = state.battle?.statuses ?? [];
  const battle = state.battle;
  const isCharacter = (u: string) => state.players[state.cards[u].owner].zones.characters.includes(u);
  const fighters = battle ? [[battle.attacker, battle.target], [battle.target, battle.attacker]].filter(([, other]) => isCharacter(other)) : [];
  resolveCombat(state);
  for (const { uid, amount } of battle?.mods ?? []) {
    const card = state.cards[uid];
    const z = card && state.players[card.owner].zones;
    // Une carte sortie du terrain a déjà tout perdu.
    if (z && (z.leader.includes(uid) || z.characters.includes(uid))) card.powerModifier -= amount;
  }
  // Mots-clés gagnés « during this battle ».
  for (const { uid, keyword } of battle?.keywords ?? []) {
    const card = state.cards[uid];
    const at = card?.gainedKeywords?.findIndex((k) => k.keyword === keyword) ?? -1;
    if (at >= 0) card.gainedKeywords!.splice(at, 1);
    if (card?.gainedKeywords?.length === 0) card.gainedKeywords = undefined;
  }
  for (const [uid, other] of fighters) onReaction(state, state.cards[uid].owner, 'battleEnd', uid, { other });
  for (const { uid, status } of temporary) {
    const card = state.cards[uid];
    if (!card?.statuses) continue;
    card.statuses = card.statuses.filter((s) => s !== status);
    delete card.statusUntil?.[status];
  }
}

/** Résolution du combat : comparaison des puissances, K.O. ou dégâts au Leader. */
function resolveCombat(state: GameState): void {
  const battle = state.battle;
  if (!battle) return;
  const attacker = state.cards[battle.attacker];
  const target = state.cards[battle.target];
  const atk = currentPower(state, attacker) + battle.attackBonus;
  const def = currentPower(state, target) + battle.defenseBonus;
  const defender = target.owner;
  state.battle = undefined;
  state.lastBattle = { seq: state.seq, attacker: attacker.uid, target: target.uid, atk, def, attackerWins: atk >= def };
  // « … battles your opponent's Character during this turn » : chaque carte retient un combat contre un Personnage.
  for (const [a, b] of [[attacker, target], [target, attacker]]) {
    if (state.players[b.owner].zones.characters.includes(b.uid)) a.battledCharacterTurn = state.turn.number;
  }
  if (atk < def) {
    log(state, null, `🛡 ${cardName(state, target.uid)} (${def}) résiste à ${cardName(state, attacker.uid)} (${atk})`);
    return;
  }
  if (state.players[defender].zones.leader.includes(target.uid)) {
    const hits = hasKeyword(state, attacker, 'Double Attack') ? 2 : 1;
    log(state, null, `💥 ${cardName(state, attacker.uid)} (${atk}) touche le Leader ${cardName(state, target.uid)} (${def})${hits > 1 ? ' — Double Attack' : ''}`);
    damage(state, defender, hits, hasKeyword(state, attacker, 'Banish'));
    // « When this Character's attack deals damage to your opponent's Life », « When you deal damage … ».
    onReaction(state, attacker.owner, 'attackDamage', attacker.uid);
    onReaction(state, attacker.owner, 'dealDamage');
  } else if (target.statuses?.includes('noKO') || target.statuses?.includes('noKOBattle')) {
    log(state, null, `🛡 ${cardName(state, target.uid)} ne peut pas être K.O. (statut) malgré ${cardName(state, attacker.uid)} (${atk})`);
  } else if (passiveImmune(state, target, 'koBattle', { attacker })) {
    log(state, null, `🛡 ${cardName(state, target.uid)} ne peut pas être K.O. en combat (effet permanent) malgré ${cardName(state, attacker.uid)} (${atk})`);
  } else {
    log(state, null, `💥 ${cardName(state, attacker.uid)} (${atk}) met K.O. ${cardName(state, target.uid)} (${def})`);
    // « If this Character would be K.O.'d, you may … instead » : le défenseur choisit d'abord.
    if (state.settings?.assisted && replacementsFor(state, target.uid, 'ko', true).length) {
      state.pending.unshift({ kind: 'replacement', player: defender, by: attacker.owner, uid: target.uid, removal: 'ko', attacker: attacker.uid });
      log(state, defender, `peut utiliser un effet de remplacement pour ${cardName(state, target.uid)}…`);
      return;
    }
    battleKnockOut(state, attacker.uid, target.uid);
  }
}

/** K.O. d'un Personnage au combat et ses réactions. */
function battleKnockOut(state: GameState, attackerUid: string, targetUid: string): void {
  const attacker = state.cards[attackerUid];
  const target = state.cards[targetUid];
  if (!state.players[target.owner].zones.characters.includes(targetUid)) return;
  const don = target.attachedDon.length;
  toTrash(state, targetUid);
  if (hasTiming(getCard(target.cardId), 'On K.O.')) pushEffect(state, target.owner, targetUid, 'On K.O.', don);
  onCharacterKO(state, target.owner, targetUid);
  onSelfKO(state, targetUid, don, false, true);
  onReaction(state, target.owner, 'ownRemoved', targetUid, { byOpponent: true, battle: true });
  // « When this Character battles and K.O.'s your opponent's Character » (OP04-086, OP02-094).
  onReaction(state, attacker.owner, 'battleKO', attackerUid);
}

/** Paie un coût de remplacement entièrement automatique. */
function payReplacement(state: GameState, player: PlayerId, source: string, target: string, costs: ReplacementCost[]): void {
  const zones = state.players[player].zones;
  for (const cost of costs) {
    if (cost.kind === 'trashSelf') toTrash(state, source);
    else if (cost.kind === 'koSelf') removeFromField(state, player, source, 'ko');
    else if (cost.kind === 'bounceSelf') removeFromField(state, player, source, 'bounce');
    else if (cost.kind === 'targetToLife') removeFromField(state, player, target, 'life');
    else if (cost.kind === 'restSelf') state.cards[source].rested = true;
    else if (cost.kind === 'draw') drawCards(state, player, cost.count);
    else if (cost.kind === 'returnDon') applyEffectOp(state, player, { op: 'returnDon', count: cost.count });
    else if (cost.kind === 'power') {
      const uid = cost.who === 'leader' ? zones.leader[0] : cost.who === 'target' ? target : source;
      state.cards[uid].powerModifier += cost.amount;
    } else if (cost.kind === 'lifeUp') {
      for (const uid of zones.life.filter((u) => !state.cards[u].faceUp).slice(0, cost.count)) state.cards[uid].faceUp = true;
    } else {
      for (const uid of zones.life.slice(0, cost.count)) {
        if (cost.kind === 'lifeTrash') toTrash(state, uid);
        else {
          removeFromZone(state, uid);
          state.cards[uid].faceUp = false;
          zones.hand.push(uid);
        }
      }
    }
  }
}

/** Dégâts au Leader : une carte de Vie par point ; sans Vie restante, défaite. */
function damage(state: GameState, defender: PlayerId, hits: number, banish: boolean, skipReplacement = false): void {
  for (let i = 0; i < hits; i++) {
    // « If you would take damage, you may trash this Character instead » (Gloriosa EB05-052).
    if (state.settings?.assisted && !(skipReplacement && i === 0) && damageReplacements(state, defender).length) {
      state.pending.push({ kind: 'damageReplacement', player: defender });
      state.pendingDamage = { player: defender, hits: hits - i, banish };
      log(state, defender, 'peut utiliser un effet de remplacement contre les dégâts…');
      return;
    }
    const life = state.players[defender].zones.life;
    if (i === 0 && life.length > 0) onReaction(state, defender, 'damageOrKO');
    if (life.length === 0) {
      lose(state, defender, 'Leader touché sans carte de Vie');
      return;
    }
    const uid = life[0];
    const data = getCard(state.cards[uid].cardId);
    if (banish) {
      toTrash(state, uid);
      log(state, defender, `perd une Vie (${data?.name ?? '?'}, défaussée : Banish)`);
    } else if (hasTiming(data, 'Trigger')) {
      // Carte gardée face cachée : elle n'est révélée que si son [Trigger] est activé.
      state.pending.push({ kind: 'trigger', player: defender, uid });
      log(state, defender, 'perd une Vie et regarde la carte…');
      // Les dégâts restants (Double Attack) reprennent après la décision.
      if (i + 1 < hits) state.pendingDamage = { player: defender, hits: hits - i - 1, banish };
      return;
    } else {
      const to = lifeToHandZone(state, defender, uid);
      removeFromZone(state, uid);
      state.players[defender].zones[to].push(uid);
      state.cards[uid].faceUp = false;
      log(state, defender, to === 'hand' ? 'perd une Vie (carte prise en main)' : 'perd une Vie visible (placée sous son deck)');
    }
  }
}

/** Déplacements de Vie (le dessus de la Vie est `life[0]`, comme pour les dégâts). */
/**
 * Cartes montrées aux deux joueurs : listées dans la fenêtre de l'effet en cours (et dans les
 * replays), et nommées dans le journal. `where` : « de son deck », « de sa main »…
 */
function revealCards(state: GameState, player: PlayerId, uids: string[], where: string): void {
  if (uids.length === 0) return;
  const effect = state.pending.find((p) => p.kind === 'effect' && p.player === player);
  if (effect?.kind === 'effect') effect.revealed = [...new Set([...(effect.revealed ?? []), ...uids])];
  log(state, player, `révèle ${uids.map((uid) => cardName(state, uid)).join(', ')} ${where} (effet)`);
}

function applyLife(state: GameState, player: PlayerId, op: Extract<EffectOp, { op: 'life' }>): void {
  const me = state.players[player].zones;
  const opp = state.players[opponentOf(player)].zones;
  const toLifeTop = (zones: typeof me, uid: string) => {
    removeFromZone(state, uid);
    state.cards[uid].faceUp = false;
    zones.life.unshift(uid);
  };
  let n = 0;
  // « Reveal … from your hand and add it to your Life cards » : montrée avant de partir face cachée.
  if (op.action === 'handToLife' && op.reveal) {
    revealCards(state, player, (op.uids ?? []).slice(0, op.count).filter((uid) => me.hand.includes(uid)), 'de sa main');
  }
  for (let i = 0; i < op.count; i++) {
    switch (op.action) {
      case 'deckToLife': {
        const uid = me.deck[0];
        if (!uid) break;
        toLifeTop(me, uid);
        n++;
        break;
      }
      case 'handToLife': {
        const uid = op.uids?.[i];
        if (!uid || !me.hand.includes(uid)) break;
        if (op.bottom) {
          removeFromZone(state, uid);
          me.life.push(uid);
        } else toLifeTop(me, uid);
        // « … face-up » : la carte reste visible sur la Vie.
        state.cards[uid].faceUp = !!op.faceUp;
        n++;
        break;
      }
      case 'lifeToHand': {
        const uid = op.bottom ? me.life[me.life.length - 1] : me.life[0];
        if (!uid) break;
        const to = lifeToHandZone(state, player, uid);
        removeFromZone(state, uid);
        state.cards[uid].faceUp = false;
        state.players[player].zones[to].push(uid);
        n++;
        break;
      }
      case 'opponentLifeToHand': {
        const uid = opp.life[0];
        if (!uid) break;
        removeFromZone(state, uid);
        state.cards[uid].faceUp = false;
        opp.hand.push(uid);
        n++;
        break;
      }
      case 'opponentLifeTrash':
      case 'lifeTrash': {
        const zones = op.action === 'lifeTrash' ? me : opp;
        const uid = op.bottom ? zones.life[zones.life.length - 1] : zones.life[0];
        if (!uid) break;
        toTrash(state, uid);
        n++;
        break;
      }
    }
  }
  const what = {
    deckToLife: `ajoute ${n} carte(s) du dessus de son deck à sa Vie`,
    handToLife: `place ${n} carte(s) de sa main sur sa Vie`,
    lifeToHand: `prend ${n} carte(s) de Vie en main${op.bottom ? ' (dessous)' : ''}`,
    opponentLifeToHand: `met ${n} Vie(s) de ${state.players[opponentOf(player)].name} dans sa main`,
    opponentLifeTrash: `défausse ${n} Vie(s) de ${state.players[opponentOf(player)].name}`,
    lifeTrash: `défausse ${n} de ses Vies`,
  }[op.action];
  log(state, player, `${what} (effet)`);
}

/**
 * Réactions « When a Character is played from your trash, … » (Leader Saint Gunko…) des cartes en
 * jeu du joueur : leur effet est proposé (une fois par tour si [Once Per Turn]).
 */
function onPlayedFromTrash(state: GameState, player: PlayerId, playedUid: string): void {
  if (getCard(state.cards[playedUid]?.cardId ?? '')?.category !== 'character') return;
  onReaction(state, player, 'playedFromTrash', playedUid);
}

/** Un Personnage vient d'être mis K.O. : ses propres réactions « When this Character is K.O.'d ». */
function onSelfKO(state: GameState, uid: string, don: number, effect: boolean, byOpponent: boolean): void {
  const owner = state.cards[uid].owner;
  onReaction(state, owner, 'selfKO', uid, { don });
  if (effect) onReaction(state, owner, 'selfKOByEffect', uid, { don });
  if (effect && byOpponent) onReaction(state, owner, 'selfKOByOpponent', uid, { don });
}

/** Un Personnage quitte le terrain par un effet de `by`. */
function onRemovedByEffect(state: GameState, by: PlayerId, uid: string, removal: Removal): void {
  const owner = state.cards[uid].owner;
  onReaction(state, by, 'removedByYourEffect', uid);
  onReaction(state, owner, 'ownRemoved', uid, { byOpponent: by !== owner });
  if (removal === 'bounce' && by !== owner) onReaction(state, by, 'opponentBounced', uid);
}

const BAN_LOGS: Record<BanKind, string> = {
  lifeToHand: 'ne peut plus ajouter ses Vies à sa main avec ses effets',
  activeDon: 'ne peut plus redresser de DON!! avec un effet de Personnage',
  attackLeader: 'ne peut plus attaquer de Leader',
  draw: 'ne peut plus piocher avec ses effets',
  onPlay: "voit ses effets [On Play] annulés",
  playFromHand: 'ne peut plus jouer de cartes de sa main',
  leaderAttackSmall: 'son Leader ne peut plus attaquer les Personnages de coût 7 ou moins',
};

const REACTION_LOGS: Record<ReactionKind, string> = {
  triggerActivated: 'un [Trigger] est activé',
  playedFromTrash: 'un Personnage a été joué depuis la défausse',
  donReturned: 'une DON!! est retournée dans le deck DON!!',
  opponentCharacterKO: 'un Personnage adverse a été mis K.O.',
  characterKO: 'un Personnage a été mis K.O.',
  ownCharacterKO: 'un de ses Personnages a été mis K.O.',
  leaderBattle: 'son Leader attaque ou est attaqué',
  opponentEvent: "l'adversaire a activé un Événement",
  ownEvent: 'il a activé un Événement',
  selfRested: 'la carte vient de s’épuiser',
  handTrashed: 'une carte de sa main a été défaussée par un effet',
  opponentLifeRemoved: 'une carte a été retirée des Vies adverses',
  anyLifeRemoved: 'une carte de Vie a été retirée',
  drawOutside: 'il a pioché hors de sa phase de pioche',
  battleKO: 'la carte a mis K.O. un Personnage adverse en combat',
  attackDamage: 'son attaque a infligé des dégâts',
  dealDamage: 'il a infligé des dégâts aux Vies adverses',
  selfKO: 'la carte a été mise K.O.',
  selfKOByEffect: 'la carte a été mise K.O. par un effet',
  selfKOByOpponent: 'la carte a été mise K.O. par un effet adverse',
  removedByYourEffect: 'son effet a retiré un Personnage du terrain',
  ownRemoved: 'un de ses Personnages a quitté le terrain',
  opponentBounced: 'son effet a renvoyé un Personnage adverse en main',
  opponentAttack: "l'adversaire attaque",
  opponentBlocker: "l'adversaire a activé un [Blocker] ou un Événement",
  opponentPlay: "l'adversaire a joué un Personnage",
  ownPlay: 'il a joué un Personnage',
  restedByYourEffect: 'son effet a épuisé un Personnage',
  selfRestedByOpponent: 'un effet adverse a épuisé la carte',
  lifeZero: 'il n’a plus de Vie',
  lifeToHand: 'une carte de Vie est arrivée en main',
  damageOrKO: 'il a subi des dégâts ou perdu un gros Personnage',
  leaderAttack: 'son Leader attaque le Leader adverse',
  battleEnd: 'fin d’un combat contre un Personnage',
  selfBattles: 'la carte combat un Personnage visé',
  givenDon: 'une DON!! a été donnée',
  turnStart: 'début de son tour',
  handTrashedBy: 'une carte de sa main a été défaussée par cet effet',
};

/** Circonstances d'une réaction, comparées aux précisions écrites sur la carte. */
interface ReactionContext {
  byOpponent?: boolean;
  /** Déclenchée par un Événement (et non un [Blocker]). */
  event?: boolean;
  fromHand?: boolean;
  /** Autre carte du combat. */
  other?: string;
  /** Carte dont l'effet a provoqué l'événement. */
  source?: string;
  don?: number;
  /** `opponentEvent` : c'est un [Trigger] qui est activé, pas un Événement. */
  trigger?: boolean;
  /** DON!! renvoyées d'un coup dans le deck DON!!. */
  returned?: number;
  /** Personnage joué par l'effet d'un Personnage. */
  byCharacter?: boolean;
  /** K.O. au combat (« removed from the field … or K.O.'d »). */
  battle?: boolean;
  /** DON!! renvoyées à cause d'un effet adverse. */
  forced?: boolean;
  /** Nombre de cartes concernées (« draw cards equal to the number of cards trashed »). */
  count?: number;
}

/**
 * Réactions des cartes en jeu de `player` à un événement (« When a DON!! card on your field is
 * returned… », « When your opponent's Character is K.O.'d… ») : leur effet est proposé, en
 * respectant [Your Turn] / [Opponent's Turn], [DON!! xN] et [Once Per Turn]. Mode assisté seulement.
 */
function onReaction(state: GameState, player: PlayerId, kind: ReactionKind, subject?: string, ctx: ReactionContext = {}): void {
  if (!state.settings.assisted || state.gameOver) return;
  const zones = state.players[player].zones;
  const ownersTurn = state.turn.activePlayer === player;
  // « When this Character is K.O.'d » : la carte n'est plus en jeu.
  const gone = kind === 'selfKO' || kind === 'selfKOByEffect' || kind === 'selfKOByOpponent';
  for (const uid of gone ? [subject!] : [...zones.leader, ...zones.characters, ...zones.stage]) {
    const card = state.cards[uid];
    const data = getCard(card.cardId);
    const info = reactionInfo(data, kind);
    if (!data || !info || card.statuses?.includes('negated')) continue;
    // « When this Character becomes rested / battles and K.O.'s … » : seulement la carte concernée.
    if (SELF_REACTIONS.has(kind) && subject !== uid) continue;
    if ((info.yourTurn && !ownersTurn) || (info.opponentsTurn && ownersTurn)) continue;
    if (info.don && (gone ? ctx.don ?? 0 : card.attachedDon.length) < info.don) continue;
    if (info.byOpponent && !ctx.byOpponent) continue;
    if (ctx.event && kind === 'opponentBlocker' && !info.orEvent) continue;
    if (ctx.trigger && !info.orTrigger) continue;
    if (ctx.battle && !info.orKO) continue;
    if (ctx.forced && info.ownEffectOnly) continue;
    if (info.characterOnly && !state.players[opponentOf(player)].zones.characters.includes(subject ?? '')) continue;
    if (info.minDonReturned !== undefined && (ctx.returned ?? 0) < info.minDonReturned) continue;
    const concerned = state.cards[ctx.other ?? subject ?? ''];
    const about = concerned && withGained(getCard(concerned.cardId), concerned);
    if (info.subjectFilter && !matchesFilter(about, info.subjectFilter)) continue;
    if (info.noBaseEffect && (!ctx.fromHand || !!about?.text.trim())) continue;
    if (info.needTrigger && !hasTiming(about, 'Trigger')) continue;
    if (info.minCost !== undefined && (about?.cost ?? 0) < info.minCost && !(info.orByEffect && ctx.byCharacter)) continue;
    if (info.maxCost !== undefined && (!ctx.other || currentCost(state, state.cards[ctx.other]) > info.maxCost)) continue;
    if (info.minPower !== undefined && subject && (about?.power ?? 0) < info.minPower) continue;
    if (info.attribute && !about?.attribute.toLowerCase().includes(info.attribute.toLowerCase())) continue;
    if (info.source) {
      const from = getCard(state.cards[ctx.source ?? '']?.cardId ?? '');
      if (!from || (info.source.type && !from.subTypes.toLowerCase().includes(info.source.type.toLowerCase())) || (info.source.name && !sameName(from.name, info.source.name))) continue;
    }
    if (info.leaderType && !zones.leader.some((l) => (getCard(state.cards[l].cardId)?.subTypes ?? '').toLowerCase().includes(info.leaderType!.toLowerCase()))) continue;
    if (subject && kind === 'ownCharacterKO' && (info.koFilter || info.koBlocker !== undefined)) {
      // Condition sur le Personnage mis K.O. (déjà en défausse : mots-clés imprimés seulement).
      const ko = getCard(state.cards[subject]?.cardId ?? '');
      if (info.koFilter && !matchesFilter(ko, info.koFilter)) continue;
      if (info.koBlocker !== undefined && keywordsOf(ko).includes('Blocker') !== info.koBlocker) continue;
    }
    if (info.once && card.reactedTurn === state.turn.number) continue;
    if (info.once) card.reactedTurn = state.turn.number;
    const queued = state.pending.length;
    pushEffect(state, player, uid, kind === 'playedFromTrash' ? 'Reaction' : `Reaction:${kind}`);
    // « That Character gains … » : la carte qui a déclenché la réaction est retenue.
    const added = state.pending[state.pending.length - 1];
    if (subject && state.pending.length > queued && added.kind === 'effect') added.targets = [ctx.other ?? subject];
    if (ctx.count && state.pending.length > queued && added.kind === 'effect') added.trashed = ctx.count;
    log(state, player, `effet de ${data.name} : ${REACTION_LOGS[kind]}`);
  }
}

/** Un Personnage de `owner` vient d'être mis K.O. : réactions des deux joueurs. */
function onCharacterKO(state: GameState, owner: PlayerId, koUid: string): void {
  state.players[owner].characterKoTurn = state.turn.number;
  onReaction(state, owner, 'characterKO');
  onReaction(state, owner, 'ownCharacterKO', koUid);
  onReaction(state, owner, 'damageOrKO', koUid);
  onReaction(state, opponentOf(owner), 'characterKO');
  onReaction(state, opponentOf(owner), 'opponentCharacterKO');
}

/** Cartes de la main d'un joueur envoyées à sa défausse ou sous son deck. */
function sendFromHand(state: GameState, player: PlayerId, uids: string[], dest: 'trash' | 'deckBottom'): void {
  const zones = state.players[player].zones;
  for (const uid of uids) {
    if (!zones.hand.includes(uid)) continue;
    if (dest === 'trash') toTrash(state, uid);
    else {
      removeFromZone(state, uid);
      state.cards[uid].faceUp = false;
      zones.deck.push(uid);
    }
  }
}

/** Cartes de la défausse de `player` placées sous son deck, dans l'ordre donné. */
function trashToBottom(state: GameState, player: PlayerId, uids: string[]): void {
  const zones = state.players[player].zones;
  for (const uid of uids) {
    if (!zones.trash.includes(uid)) continue;
    removeFromZone(state, uid);
    state.cards[uid].faceUp = false;
    zones.deck.push(uid);
  }
}

/** Immunité passive contre l'effet de `by` (« cannot be removed from the field by your opponent's effects ») : journalisée. */
function immuneToEffect(state: GameState, by: PlayerId, uid: string, kind: 'koEffect' | 'removeEffect' | 'restEffect'): boolean {
  const card = state.cards[uid];
  if (!card) return false;
  // Carte dont l'effet est en cours de résolution (« effects of Characters without the <Special> attribute »).
  const pending = state.pending[0];
  const source = pending?.kind === 'effect' ? state.cards[pending.uid] : undefined;
  const hit = passiveImmune(state, card, kind, { by, source });
  if (!hit) return false;
  if (hit.oncePerTurn) card.usedOnce = { ...card.usedOnce, [ONCE_KEY]: state.turn.number };
  const what = kind === 'restEffect' ? 'être épuisé' : kind === 'koEffect' ? 'être K.O.' : 'quitter le terrain';
  log(state, by, `${cardName(state, uid)} ne peut pas ${what} par cet effet (effet permanent)`);
  return true;
}

/** Retire un Personnage du terrain par un effet de `by` : K.O., retour en main ou dessous du deck. */
function removeFromField(state: GameState, by: PlayerId, uid: string, removal: Removal): void {
  const card = state.cards[uid];
  if (!card || !findCardLocation(state, uid)) return;
  if (removal === 'ko') {
    log(state, by, `met K.O. ${cardName(state, uid)} (effet)`);
    const don = card.attachedDon.length;
    const wasCharacter = findCardLocation(state, uid)?.zone === 'characters';
    toTrash(state, uid);
    if (hasTiming(getCard(card.cardId), 'On K.O.')) pushEffect(state, card.owner, uid, 'On K.O.', don);
    if (wasCharacter) {
      onCharacterKO(state, card.owner, uid);
      onSelfKO(state, uid, don, true, by !== card.owner);
      onRemovedByEffect(state, by, uid, removal);
    }
    return;
  }
  const leaving = findCardLocation(state, uid)?.zone === 'characters';
  if (removal === 'trash') {
    toTrash(state, uid);
    log(state, by, `défausse ${cardName(state, uid)} du terrain (effet, pas un K.O.)`);
    if (leaving) onRemovedByEffect(state, by, uid, removal);
    return;
  }
  removeFromZone(state, uid);
  returnAttachedDon(state, card);
  resetCard(card);
  card.faceUp = false;
  if (removal === 'life') {
    state.players[card.owner].zones.life.unshift(uid);
    log(state, by, `place ${cardName(state, uid)} sur les Vies de son propriétaire (effet)`);
  } else if (removal === 'bounce') {
    state.players[card.owner].zones.hand.push(uid);
    log(state, by, `renvoie ${cardName(state, uid)} dans la main de son propriétaire (effet)`);
  } else {
    state.players[card.owner].zones.deck.push(uid);
    log(state, by, `place ${cardName(state, uid)} sous le deck de son propriétaire (effet)`);
  }
  if (leaving) onRemovedByEffect(state, by, uid, removal);
}

/**
 * Effet adverse qui retire un Personnage du terrain : si son propriétaire a un effet de remplacement
 * (Kyo : « you may trash 2 cards from your hand instead »), on lui demande d'abord. Vrai si la
 * question est posée (le retrait attend sa réponse).
 */
function offerReplacement(state: GameState, by: PlayerId, uid: string, removal: Removal | 'rest'): boolean {
  const card = state.cards[uid];
  if (!card || !state.settings?.assisted) return false;
  const own = card.owner === by;
  // Son propre effet : un remplacement reste possible, sauf pour payer un coût.
  if (own) {
    const effect = state.pending.find((p) => p.kind === 'effect' && p.player === by);
    if (removal === 'rest' || effect?.kind !== 'effect') return false;
    const step = effect.done?.[effect.done.length - 1];
    if (step !== undefined && step < effectParts(state, effect).costSteps) return false;
  }
  // « rested by your opponent's Character's effect » : la source de l'effet doit être un Personnage.
  if (removal === 'rest') {
    const effect = state.pending.find((p) => p.kind === 'effect' && p.player === by);
    if (effect?.kind !== 'effect' || !state.players[by].zones.characters.includes(effect.uid)) return false;
  }
  if (replacementsFor(state, uid, removal, false, own).length === 0) return false;
  // Avant l'effet en cours : le défenseur répond, puis l'effet reprend.
  state.pending.unshift({ kind: 'replacement', player: card.owner, by, uid, removal });
  log(state, card.owner, `peut utiliser un effet de remplacement pour ${cardName(state, uid)}…`);
  return true;
}

/** Épuise des cartes par un effet de `by`, avec les réactions des deux joueurs. */
function restByEffect(state: GameState, by: PlayerId, uids: string[]): void {
  for (const uid of uids) state.cards[uid].rested = true;
  if (uids.length) log(state, by, `épuise ${uids.map((u) => cardName(state, u)).join(', ')} (effet)`);
  for (const uid of uids) {
    const owner = state.cards[uid].owner;
    if (!state.players[owner].zones.characters.includes(uid)) continue;
    onReaction(state, by, 'restedByYourEffect', uid);
    if (owner !== by) onReaction(state, owner, 'selfRestedByOpponent', uid);
  }
}

/** Applique une étape de l'assistant d'effets avec les cibles choisies. */
function applyEffectOp(state: GameState, player: PlayerId, op: EffectOp): void {
  const zones = state.players[player].zones;
  switch (op.op) {
    case 'draw': {
      // « your opponent draws 1 card » : la pioche est pour l'adversaire.
      const who = op.opponent ? opponentOf(player) : player;
      if (!op.opponent && banned(state, player, 'draw')) {
        refuse(state, player, "un effet t'interdit de piocher avec tes effets ce tour-ci");
        break;
      }
      log(state, who, `pioche ${drawCards(state, who, op.count)} carte(s) (effet)`);
      break;
    }
    case 'returnDon': {
      // « your opponent returns 1 DON!! card from their field » : ses DON!! épuisées d'abord.
      if (op.opponent) {
        const opponent = opponentOf(player);
        const theirs = state.players[opponent].zones;
        const don = theirs.cost.filter((u) => state.cards[u].cardId === DON_CARD_ID);
        const returned = [...don.filter((u) => state.cards[u].rested), ...don.filter((u) => !state.cards[u].rested)].slice(0, op.count);
        for (const uid of returned) {
          removeFromZone(state, uid);
          state.cards[uid].rested = false;
          state.cards[uid].faceUp = true;
          theirs.donDeck.push(uid);
        }
        log(state, opponent, `renvoie ${returned.length} DON!! dans son deck DON!! (effet adverse)`);
        if (returned.length) onReaction(state, opponent, 'donReturned', undefined, { returned: returned.length, forced: true });
        break;
      }
      // Les DON!! épuisées d'abord, puis les actives, puis celles attachées aux cartes.
      const cost = zones.cost.filter((uid) => state.cards[uid].cardId === DON_CARD_ID);
      const attached = [...zones.leader, ...zones.characters].flatMap((uid) => state.cards[uid].attachedDon);
      const order = [...cost.filter((u) => state.cards[u].rested), ...cost.filter((u) => !state.cards[u].rested), ...attached];
      // DON!! choisies par le joueur (zone de coût ou attachées) ; sinon les épuisées d'abord.
      const chosen = op.uids?.filter((u) => order.includes(u));
      const returned = chosen?.length ? chosen.slice(0, op.count) : order.slice(0, op.count);
      for (const uid of returned) {
        removeFromZone(state, uid);
        for (const host of [...zones.leader, ...zones.characters]) {
          const list = state.cards[host].attachedDon;
          if (list.includes(uid)) list.splice(list.indexOf(uid), 1);
        }
        state.cards[uid].rested = false;
        state.cards[uid].faceUp = true;
        zones.donDeck.push(uid);
      }
      log(state, player, `renvoie ${returned.length} DON!! dans son deck DON!! (coût DON!! −${op.count})`);
      if (returned.length) onReaction(state, player, 'donReturned', undefined, { returned: returned.length });
      break;
    }
    case 'trash': {
      const effect = state.pending.find((p) => p.kind === 'effect' && p.player === player);
      if (effect?.kind === 'effect') effect.trashed = (effect.trashed ?? 0) + op.uids.filter((u) => zones.hand.includes(u)).length;
      if (effect?.kind === 'effect') effect.trashedCards = op.uids.filter((u) => zones.hand.includes(u));
      for (const uid of op.uids) if (zones.hand.includes(uid)) toTrash(state, uid);
      log(state, player, `défausse ${op.uids.length} carte(s) de sa main (effet)`);
      break;
    }
    case 'addDon': {
      if (op.opponent) {
        const opponent = opponentOf(player);
        const added = moveTopCards(state, opponent, 'donDeck', 'cost', op.count, true);
        if (added > 0) for (const uid of state.players[opponent].zones.cost.slice(-added)) state.cards[uid].rested = op.rested;
        log(state, opponent, `ajoute ${added} DON!! ${op.rested ? 'épuisée(s)' : 'active(s)'} (effet adverse)`);
        break;
      }
      const n = moveTopCards(state, player, 'donDeck', 'cost', op.count, true);
      // n = 0 (deck DON!! vide) : rien n'est ajouté, les DON!! déjà en jeu ne changent pas (slice(-0) = tout).
      if (n > 0) for (const uid of zones.cost.slice(-n)) state.cards[uid].rested = op.rested;
      log(state, player, `ajoute ${n} DON!! ${op.rested ? 'épuisée(s)' : 'active(s)'} (effet)`);
      break;
    }
    case 'giveDon': {
      for (const target of op.targets ?? [op.target]) {
        if (!state.cards[target]) continue;
        const rested = zones.cost.filter((uid) => state.cards[uid].rested !== !!op.active).slice(0, op.count);
        if (rested.length === 0) break;
        for (const uid of rested) {
          removeFromZone(state, uid);
          state.cards[target].attachedDon.push(uid);
        }
        log(state, player, `donne ${rested.length} DON!! à ${cardName(state, target)} (effet)`);
      }
      break;
    }
    case 'keyword':
      for (const uid of op.uids) {
        const card = state.cards[uid];
        if (!card) continue;
        const gained = op.keywords.map((keyword) => ({ keyword, until: state.turn.number + op.turns }));
        card.gainedKeywords = [...(card.gainedKeywords ?? []), ...gained];
        if (op.battle && state.battle) state.battle.keywords = [...(state.battle.keywords ?? []), ...op.keywords.map((keyword) => ({ uid, keyword }))];
        if (op.attribute) card.gainedAttributes = [...(card.gainedAttributes ?? []), { attribute: op.attribute, until: state.turn.number + op.turns }];
        log(state, player, `${cardName(state, uid)} gagne [${op.keywords.join('], [')}] (effet)`);
      }
      break;
    case 'ko': {
      const effect = state.pending.find((p) => p.kind === 'effect' && p.player === player);
      for (const uid of op.uids) {
        const st = state.cards[uid]?.statuses;
        if (st?.includes('noKO') || (st?.includes('noKOEffect') && state.cards[uid].owner !== player)) {
          log(state, player, `${cardName(state, uid)} ne peut pas être K.O. (statut)`);
          continue;
        }
        if (immuneToEffect(state, player, uid, 'koEffect')) continue;
        if (!offerReplacement(state, player, uid, 'ko')) removeFromField(state, player, uid, 'ko');
        if (effect?.kind === 'effect' && zones.trash.includes(uid)) effect.ko = (effect.ko ?? 0) + 1;
      }
      break;
    }
    case 'rest': {
      const uids = op.uids.filter((u) => !state.cards[u].statuses?.includes('noRest') && !immuneToEffect(state, player, u, 'restEffect'));
      if (uids.length < op.uids.length) refuse(state, player, 'une carte avec le statut « ne peut pas s’épuiser » reste redressée');
      // « If this Character would be rested …, you may … instead » : son propriétaire choisit d'abord.
      restByEffect(state, player, uids.filter((u) => state.cards[u].rested || !offerReplacement(state, player, u, 'rest')));
      break;
    }
    case 'noRefresh':
      for (const uid of op.uids) {
        const card = state.cards[uid];
        if (!card) continue;
        if (!card.statuses?.includes('noRefresh')) card.statuses = [...(card.statuses ?? []), 'noRefresh'];
        log(state, player, `${cardName(state, uid)} ne se redressera pas à la prochaine phase de Redressement (effet)`);
      }
      break;
    case 'bounce': {
      const effect = state.pending.find((p) => p.kind === 'effect' && p.player === player);
      for (const uid of op.uids) {
        if (immuneToEffect(state, player, uid, 'removeEffect')) continue;
        if (offerReplacement(state, player, uid, 'bounce')) continue;
        removeFromField(state, player, uid, 'bounce');
        // « for every returned Character ».
        if (effect?.kind === 'effect') effect.returned = (effect.returned ?? 0) + 1;
      }
      break;
    }
    case 'power': {
      const b = state.battle;
      const long = op.duration && op.duration !== 'turn' ? op.duration : undefined;
      for (const uid of op.uids?.length ? op.uids : [op.uid]) {
        const card = state.cards[uid];
        if (op.battle && b && uid === b.target) b.defenseBonus += op.amount;
        else if (op.battle && b && uid === b.attacker) b.attackBonus += op.amount;
        else if (op.battle && b) {
          // Pas (encore) engagée : le montant tombe à la fin du combat, même si elle y entre entre-temps.
          if (card) {
            card.powerModifier += op.amount;
            b.mods = [...(b.mods ?? []), { uid, amount: op.amount }];
          }
        } else if (card && long) card.powerMods = [...(card.powerMods ?? []), { amount: op.amount, until: durationUntil(state, player, long) }];
        else if (card) card.powerModifier += op.amount;
        const when = op.battle ? 'pendant ce combat' : long === 'myNextEnd' ? "jusqu'à la fin de ton prochain tour" : long === 'startOfMyNext' ? "jusqu'au début de son prochain tour" : long ? "jusqu'à la fin du prochain tour adverse" : 'pendant ce tour';
        log(state, player, `${cardName(state, uid)} ${op.amount > 0 ? '+' : ''}${op.amount} de puissance ${when} (effet)`);
      }
      break;
    }
    case 'costMod':
      for (const uid of op.uids) {
        const card = state.cards[uid];
        if (!card) continue;
        card.costMods = [...(card.costMods ?? []), { amount: op.amount, until: durationUntil(state, player, op.duration) }];
        log(state, player, `${cardName(state, uid)} ${op.amount > 0 ? '+' : ''}${op.amount} de coût (coût actuel ${currentCost(state, card)}, effet)`);
      }
      break;
    case 'mill': {
      const milled = zones.deck.slice(0, op.count);
      for (const uid of milled) toTrash(state, uid);
      // « If the trashed card has a cost of 6 or more » : la carte défaussée devient le sujet de l'effet.
      const effect = state.pending[0];
      if (effect?.kind === 'effect' && milled.length) effect.subject = milled[milled.length - 1];
      log(state, player, `défausse ${milled.length} carte(s) du dessus de son deck${milled.length ? ` : ${milled.map((u) => cardName(state, u)).join(', ')}` : ''} (effet)`);
      if (state.settings.assisted && zones.deck.length === 0) drawCards(state, player, 0);
      break;
    }
    case 'status': {
      const until = durationUntil(state, player, op.duration);
      for (const uid of op.uids) {
        const card = state.cards[uid];
        if (!card) continue;
        for (const status of op.statuses) {
          // « during this battle » : retenu par le combat (sauf statut déjà là pour plus longtemps).
          if (op.battle && state.battle && !card.statuses?.includes(status)) {
            state.battle.statuses = [...(state.battle.statuses ?? []), { uid, status }];
          }
          addTimedStatus(card, status, until);
        }
        log(state, player, `${cardName(state, uid)} : ${op.statuses.map((s) => STATUS_NAMES[s]).join(', ')} (effet)`);
      }
      break;
    }
    case 'restOpponentDon': {
      const opponent = opponentOf(player);
      const active = activeDon(state, opponent).slice(0, op.count);
      for (const uid of active) state.cards[uid].rested = true;
      log(state, player, `épuise ${active.length} DON!! de ${state.players[opponent].name} (effet)`);
      break;
    }
    case 'fieldToLife':
      for (const uid of op.uids) {
        const card = state.cards[uid];
        if (!card || findCardLocation(state, uid)?.zone !== 'characters') continue;
        if (immuneToEffect(state, player, uid, 'removeEffect')) continue;
        removeFromZone(state, uid);
        returnAttachedDon(state, card);
        resetCard(card);
        card.faceUp = op.faceUp;
        const life = state.players[card.owner].zones.life;
        if (op.top) life.unshift(uid);
        else life.push(uid);
        log(state, player, `place ${cardName(state, uid)} ${op.top ? 'sur' : 'sous'} les Vies de son propriétaire${op.faceUp ? ', face visible' : ''} (effet)`);
        onRemovedByEffect(state, player, uid, 'life');
      }
      break;
    case 'noPlayCharacters': {
      const p = state.players[player];
      p.noPlayCharacters = { until: state.turn.number, minCost: Math.min(op.minCost, p.noPlayCharacters?.minCost ?? op.minCost) };
      log(state, player, `ne peut plus jouer de Personnage${op.minCost ? ` de coût ${op.minCost} ou plus` : ''} ce tour-ci (effet)`);
      break;
    }
    case 'selfBan': {
      const p = state.players[player];
      p.bans = { ...p.bans, [op.ban]: state.turn.number };
      log(state, player, `${BAN_LOGS[op.ban]} ce tour-ci (effet)`);
      break;
    }
    case 'delay': {
      const effect = state.pending.find((p) => p.kind === 'effect' && p.player === player);
      if (effect?.kind !== 'effect') break;
      const targets = /played by this effect/i.test(op.text) ? effect.targets ?? [] : undefined;
      state.delayed = [...(state.delayed ?? []), { when: op.when, player, uid: effect.uid, text: op.text, ...(targets ? { targets } : {}) }];
      log(state, player, `programme un effet pour la fin du ${op.when === 'turn' ? 'tour' : 'combat'} : ${cardName(state, effect.uid)}`);
      break;
    }
    case 'restDonNext': {
      const opponent = state.players[opponentOf(player)];
      opponent.restDonNext = (opponent.restDonNext ?? 0) + op.count;
      log(state, player, `${opponent.name} épuisera ${op.count} DON!! au début de sa prochaine Main Phase (effet)`);
      break;
    }
    case 'revealTrigger': {
      if (!zones.hand.includes(op.uid)) break;
      const data = getCard(state.cards[op.uid].cardId);
      const effect = state.pending[0];
      if (effect?.kind === 'effect') effect.revealed = [...(effect.revealed ?? []), op.uid];
      log(state, player, `révèle ${data?.name} et active son [Trigger] (effet)`);
      if (/^Play this card/i.test(effectText(data, 'Trigger') ?? '') && data?.category !== 'event') playByEffect(state, player, op.uid);
      else pushEffect(state, player, op.uid, 'Trigger');
      onReaction(state, opponentOf(player), 'opponentEvent', undefined, { trigger: true });
      onReaction(state, 'p1', 'triggerActivated');
      onReaction(state, 'p2', 'triggerActivated');
      break;
    }
    case 'koShield': {
      const effect = state.pending.find((p) => p.kind === 'effect' && p.player === player);
      if (effect?.kind !== 'effect') break;
      state.players[player].koShield = { turn: state.turn.number, source: effect.uid, count: op.count };
      log(state, player, 'pourra garder ses Personnages mis K.O. au combat ce tour-ci (effet)');
      break;
    }
    case 'negateOnPlay': {
      const opponent = state.players[opponentOf(player)];
      opponent.bans = { ...opponent.bans, onPlay: durationUntil(state, player, 'oppNextEnd') };
      log(state, player, `annule les effets [On Play] de ${opponent.name} jusqu'à la fin de son prochain tour (effet)`);
      break;
    }
    case 'winGame':
      lose(state, opponentOf(player), `effet de victoire de ${state.players[player].name}`);
      break;
    case 'noBlocker': {
      const b = state.battle;
      if (!b) break;
      b.noBlocker = true;
      b.noBlockerMaxPower = op.maxPower;
      b.noBlockerMaxCost = op.maxCost;
      b.noBlockerMinPower = op.minPower;
      log(state, player, "l'adversaire ne peut pas activer [Blocker] pendant ce combat (effet)");
      if (b.step === 'block' && availableBlockers(state, opponentOf(player)).length === 0) b.step = 'counter';
      break;
    }
    case 'trashToDeck': {
      const uids = op.uids.filter((u) => zones.trash.includes(u));
      const effect = state.pending.find((p) => p.kind === 'effect' && p.player === player);
      if (effect?.kind === 'effect') effect.placed = (effect.placed ?? 0) + uids.length;
      for (const uid of uids) {
        removeFromZone(state, uid);
        state.cards[uid].faceUp = false;
        zones.deck.push(uid);
      }
      if (op.seed !== undefined) zones.deck = shuffled(zones.deck, op.seed);
      log(state, player, `remet ${uids.length} carte(s) de sa défausse ${op.seed !== undefined ? 'dans son deck et le mélange' : 'sous son deck'} (effet)`);
      break;
    }
    case 'opponentHandToDeck': {
      const opponent = opponentOf(player);
      const theirs = state.players[opponent].zones;
      const hand = [...theirs.hand];
      sendFromHand(state, opponent, hand, 'deckBottom');
      theirs.deck = shuffled(theirs.deck, op.seed);
      log(state, opponent, `remet les ${hand.length} carte(s) de sa main dans son deck et le mélange (effet adverse)`);
      break;
    }
    case 'opponentTrashToDeck': {
      const opponent = opponentOf(player);
      const pool = state.players[opponent].zones.trash.filter((u) => !op.category || getCard(state.cards[u].cardId)?.category === op.category);
      const count = Math.min(op.count, pool.length);
      if (count === 0) {
        log(state, player, 'la défausse adverse ne contient aucune carte concernée (effet)');
        break;
      }
      state.pending.unshift({ kind: 'handChoice', player: opponent, by: player, count, dest: 'deckBottom', pool });
      log(state, player, `demande à ${state.players[opponent].name} de choisir ${count} carte(s) de sa défausse (effet)`);
      break;
    }
    case 'oppLifeToBottom': {
      const opponent = opponentOf(player);
      const theirs = state.players[opponent].zones;
      for (const uid of theirs.life.slice(0, op.count)) {
        removeFromZone(state, uid);
        state.cards[uid].faceUp = false;
        theirs.deck.push(uid);
        log(state, player, 'place une Vie adverse sous le deck (effet)');
      }
      break;
    }
    case 'moveDon': {
      if (!zones.characters.includes(op.target)) break;
      let left = op.count;
      for (const uid of [...zones.leader, ...zones.characters]) {
        if (uid === op.target || left <= 0) continue;
        const moved = state.cards[uid].attachedDon.splice(-left, left);
        state.cards[op.target].attachedDon.push(...moved);
        left -= moved.length;
      }
      log(state, player, `déplace ${op.count - left} DON!! vers ${cardName(state, op.target)} (effet)`);
      break;
    }
    case 'discount':
      state.players[player].discount = { until: state.turn.number, minCost: op.minCost, amount: op.amount, filter: op.filter };
      log(state, player, `sa prochaine carte concernée coûtera ${op.amount} de moins ce tour-ci (effet)`);
      break;
    case 'playPair':
      for (const uid of op.uids.slice(0, 2)) {
        const fromTrash = zones.trash.includes(uid);
        if (!fromTrash && !zones.hand.includes(uid)) continue;
        const ban = playBan(state, player, uid);
        if (ban) {
          refuse(state, player, ban);
          continue;
        }
        log(state, player, `joue ${cardName(state, uid)}${uid === op.rested ? ' épuisé' : ''} (effet)`);
        playByEffect(state, player, uid, { rested: uid === op.rested, fromTrash });
      }
      break;
    case 'trashFaceUpLife': {
      const faceUp = zones.life.filter((u) => state.cards[u].faceUp);
      for (const uid of faceUp) toTrash(state, uid);
      log(state, player, `défausse ${faceUp.length} Vie(s) face visible (effet)`);
      break;
    }
    case 'toLife':
      for (const uid of op.uids) {
        if (!zones.hand.includes(uid) && !zones.trash.includes(uid)) continue;
        removeFromZone(state, uid);
        state.cards[uid].faceUp = !!op.faceUp;
        zones.life.unshift(uid);
        log(state, player, `place ${op.faceUp ? cardName(state, uid) : 'une carte'} sur ses Vies (effet)`);
      }
      break;
    case 'lifeToDeck':
      for (const uid of op.uids) {
        if (!zones.life.includes(uid)) continue;
        removeFromZone(state, uid);
        state.cards[uid].faceUp = false;
        zones.deck.unshift(uid);
        log(state, player, 'place une carte Vie sur le dessus de son deck (effet)');
      }
      break;
    case 'lifeFlip':
      if (!zones.life.includes(op.uid)) break;
      state.cards[op.uid].faceUp = op.faceUp;
      log(state, player, `retourne une carte Vie face ${op.faceUp ? `visible : ${cardName(state, op.uid)}` : 'cachée'} (effet)`);
      break;
    case 'playRevealed': {
      if (!zones.deck.includes(op.uid) && !zones.life.includes(op.uid)) break;
      const ban = playBan(state, player, op.uid);
      if (ban) {
        refuse(state, player, ban);
        break;
      }
      log(state, player, `joue la carte révélée : ${cardName(state, op.uid)}${op.rested ? ' (épuisée)' : ''} (effet)`);
      playByEffect(state, player, op.uid, { rested: op.rested });
      break;
    }
    case 'extraTurn':
      state.extraTurn = player;
      log(state, player, 'jouera un tour supplémentaire (effet)');
      break;
    case 'searchDeck':
      // Étape toujours issue d'un « Reveal … from your deck ».
      revealCards(state, player, op.uids.filter((uid) => zones.deck.includes(uid)), 'de son deck');
      for (const uid of op.uids) {
        if (!zones.deck.includes(uid)) continue;
        removeFromZone(state, uid);
        zones.hand.push(uid);
        log(state, player, `prend ${cardName(state, uid)} dans son deck (effet)`);
      }
      break;
    case 'returnGivenDon': {
      let moved = 0;
      for (const host of [...zones.leader, ...zones.characters]) {
        const list = state.cards[host].attachedDon;
        for (const uid of op.uids) {
          const at = list.indexOf(uid);
          if (at < 0) continue;
          list.splice(at, 1);
          state.cards[uid].rested = true;
          zones.cost.push(uid);
          moved++;
        }
      }
      log(state, player, `remet ${moved} DON!! données dans sa zone de coût, épuisées (effet)`);
      break;
    }
    case 'handToDeck': {
      const uids = op.uids.filter((u) => zones.hand.includes(u));
      const self = op.self && [...zones.characters, ...zones.stage].includes(op.self) ? op.self : undefined;
      const moved = self ? [...uids, self] : uids;
      for (const uid of moved) {
        removeFromZone(state, uid);
        returnAttachedDon(state, state.cards[uid]);
        resetCard(state.cards[uid]);
        state.cards[uid].faceUp = false;
      }
      if (op.top) zones.deck.unshift(...moved);
      else zones.deck.push(...moved);
      // Les cartes de la main restent cachées : seul leur nombre est écrit au journal.
      const where = op.top ? 'sur son deck' : 'sous son deck';
      if (self) log(state, player, `place ${cardName(state, self)} et ${uids.length} carte(s) de sa main ${where} (effet)`);
      else log(state, player, `place ${uids.length} carte(s) de sa main ${where} (effet)`);
      break;
    }
    case 'handRedraw': {
      const hand = [...zones.hand];
      sendFromHand(state, player, hand, 'deckBottom');
      if (op.seed !== undefined) zones.deck = shuffled(zones.deck, op.seed);
      log(state, player, `remet les ${hand.length} carte(s) de sa main ${op.seed !== undefined ? 'dans son deck et le mélange' : 'sous son deck'} (effet)`);
      if (hand.length && !banned(state, player, 'draw')) log(state, player, `pioche ${drawCards(state, player, hand.length)} carte(s) (effet)`);
      break;
    }
    case 'opponentChoice': {
      const opponent = opponentOf(player);
      const theirs = state.players[opponent].zones;
      const from = op.dest === 'play' ? theirs.hand : theirs.characters;
      const pool = op.uids.filter((u) => from.includes(u));
      const count = Math.min(op.count, pool.length);
      if (count === 0) {
        log(state, player, "l'adversaire n'a aucune carte concernée (effet)");
        break;
      }
      state.pending.unshift({ kind: 'handChoice', player: opponent, by: player, count, dest: op.dest, pool, optional: op.dest === 'play' });
      log(state, player, `demande à ${state.players[opponent].name} de choisir ${count} carte(s) (effet)`);
      break;
    }
    case 'pickOpponentTrash': {
      const opponent = opponentOf(player);
      const theirs = state.players[opponent].zones;
      const uids = op.uids.filter((u) => theirs.trash.includes(u));
      trashToBottom(state, opponent, uids);
      log(state, player, `place sous le deck adverse : ${uids.map((u) => cardName(state, u)).join(', ')} (effet)`);
      break;
    }
    case 'activateEvent': {
      if (getCard(state.cards[op.uid]?.cardId ?? '')?.category !== 'event') break;
      // Depuis la défausse (OP EB03-031) : seul son effet [Main] est résolu, la carte y reste.
      if (zones.trash.includes(op.uid)) {
        log(state, player, `active l'effet [Main] de ${cardName(state, op.uid)} depuis sa défausse (effet)`);
        pushEffect(state, player, op.uid, 'Main');
        noteEvent(state, player, state.cards[op.uid].cardId);
        break;
      }
      if (!zones.hand.includes(op.uid)) break;
      log(state, player, `active ${cardName(state, op.uid)} depuis sa main (effet)`);
      placePlayed(state, player, op.uid);
      break;
    }
    case 'shuffle':
      zones.deck = shuffled(zones.deck, op.seed);
      log(state, player, 'mélange son deck (effet)');
      break;
    case 'trashField':
      for (const uid of op.uids) {
        const at = findCardLocation(state, uid);
        if (!at || !['characters', 'stage'].includes(at.zone)) continue;
        if (immuneToEffect(state, player, uid, 'removeEffect')) continue;
        if (!offerReplacement(state, player, uid, 'trash')) removeFromField(state, player, uid, 'trash');
      }
      break;
    case 'search': {
      const looked = zones.deck.slice(0, op.look);
      const taken = op.take.filter((uid) => looked.includes(uid));
      const leftover = looked.filter((uid) => !taken.includes(uid));
      // Le reste est retiré du deck d'abord (les cartes jouées peuvent déclencher des effets).
      for (const uid of leftover) removeFromZone(state, uid);
      // Personnage interdit (« you cannot play Character cards ») : il reste avec les autres cartes regardées.
      const banned = op.dest === 'play' ? taken.filter((uid) => playBan(state, player, uid)) : [];
      if (banned.length) {
        refuse(state, player, playBan(state, player, banned[0])!);
        for (const uid of banned) {
          removeFromZone(state, uid);
          leftover.push(uid);
        }
      }
      if (op.reveal) revealCards(state, player, taken.filter((u) => !banned.includes(u)), 'du dessus de son deck');
      for (const uid of taken.filter((u) => !banned.includes(u))) {
        if (op.dest === 'life') {
          removeFromZone(state, uid);
          state.cards[uid].faceUp = !!op.faceUp;
          zones.life.unshift(uid);
          log(state, player, `place ${op.faceUp ? cardName(state, uid) : 'une carte'} du dessus de son deck sur ses Vies (effet)`);
        } else if (op.dest === 'trash') {
          toTrash(state, uid);
          log(state, player, `défausse ${cardName(state, uid)} du dessus de son deck (effet)`);
        } else if (op.dest === 'play') {
          log(state, player, `joue ${cardName(state, uid)} depuis le dessus de son deck${op.rested ? ' épuisé' : ''} (effet)`);
          playByEffect(state, player, uid, { rested: op.rested });
        } else {
          removeFromZone(state, uid);
          zones.hand.push(uid);
        }
      }
      const rest = op.rest ?? 'bottom';
      if (rest === 'trash') {
        for (const uid of leftover) {
          zones.deck.unshift(uid); // Remis un instant pour passer par toTrash (DON!!, statuts…).
          toTrash(state, uid);
        }
      } else {
        // « top or bottom » : `top` retourne dessus (dans l'ordre), le reste dessous dans l'ordre choisi.
        const top = rest === 'topOrBottom' ? (op.top ?? []).filter((uid) => leftover.includes(uid)) : [];
        const under = leftover.filter((uid) => !top.includes(uid));
        const chosen = (op.bottom ?? []).filter((uid) => under.includes(uid));
        zones.deck.unshift(...top);
        zones.deck.push(...chosen, ...under.filter((uid) => !chosen.includes(uid)));
      }
      const what = op.dest === 'play' ? `en joue ${taken.length}` : `en ajoute ${taken.length} à sa main`;
      const where = rest === 'trash' ? 'le reste à la défausse' : rest === 'topOrBottom' ? 'le reste dessus ou dessous' : 'le reste sous le deck';
      log(state, player, `regarde ${looked.length} carte(s), ${what}, ${where} (effet)`);
      break;
    }
    case 'playFromDeck': {
      const from = op.from ?? 'deck';
      const names = { deck: 'son deck', trash: 'sa défausse', hand: 'sa main' };
      const sources = from === 'deckOrTrash' ? (['deck', 'trash'] as const) : from === 'handOrTrash' ? (['hand', 'trash'] as const) : [from];
      for (const uid of op.uids) {
        const zone = sources.find((z) => zones[z].includes(uid));
        if (!zone) continue;
        const ban = playBan(state, player, uid);
        if (ban) {
          refuse(state, player, ban);
          continue;
        }
        log(state, player, `joue ${cardName(state, uid)} depuis ${names[zone]}${op.rested ? ' épuisé' : ''} (effet)`);
        playByEffect(state, player, uid, { rested: op.rested, fromTrash: zone === 'trash' });
      }
      if (from.startsWith('deck')) {
        zones.deck = shuffled(zones.deck, op.seed);
        log(state, player, 'mélange son deck');
      }
      break;
    }
    case 'playSelf': {
      const at = findCardLocation(state, op.uid);
      if (!at || at.player !== player || ['characters', 'stage', 'leader'].includes(at.zone)) break;
      const ban = playBan(state, player, op.uid);
      if (ban) {
        refuse(state, player, ban);
        break;
      }
      log(state, player, `joue ${cardName(state, op.uid)} (${ZONE_NAMES[at.zone]} → terrain, effet)`);
      playByEffect(state, player, op.uid, { rested: op.rested, fromTrash: at.zone === 'trash' });
      break;
    }
    case 'restDon': {
      const active = activeDon(state, player).slice(0, op.count);
      for (const uid of active) state.cards[uid].rested = true;
      const effect = state.pending.find((p) => p.kind === 'effect' && p.player === player);
      if (effect?.kind === 'effect') effect.restedDon = (effect.restedDon ?? 0) + active.length;
      log(state, player, `épuise ${active.length} DON!! (coût)`);
      break;
    }
    case 'setActive': {
      const own = [...zones.leader, ...zones.characters, ...zones.stage, ...zones.cost];
      let uids = op.uids.filter((u) => own.includes(u) && state.cards[u].rested);
      // « You cannot set DON!! cards as active using Character effects during this turn ».
      const effect = state.pending.find((p) => p.kind === 'effect');
      const source = effect?.kind === 'effect' ? getCard(state.cards[effect.uid]?.cardId ?? '') : undefined;
      if (banned(state, player, 'activeDon') && source?.category === 'character' && uids.some((u) => state.cards[u].cardId === DON_CARD_ID)) {
        refuse(state, player, "un effet t'interdit de redresser des DON!! avec un effet de Personnage ce tour-ci");
        uids = uids.filter((u) => state.cards[u].cardId !== DON_CARD_ID);
      }
      for (const uid of uids) state.cards[uid].rested = false;
      const don = uids.filter((u) => state.cards[u].cardId === DON_CARD_ID).length;
      const named = uids.filter((u) => state.cards[u].cardId !== DON_CARD_ID).map((u) => cardName(state, u));
      if (uids.length) log(state, player, `redresse ${[...named, ...(don ? [`${don} DON!!`] : [])].join(', ')} (effet)`);
      break;
    }
    case 'life':
      if (op.action === 'lifeToHand' && banned(state, player, 'lifeToHand')) {
        refuse(state, player, "un effet t'interdit d'ajouter tes Vies à ta main avec tes effets ce tour-ci");
        break;
      }
      applyLife(state, player, op);
      break;
    case 'opponentHand': {
      const opponent = op.own ? player : opponentOf(player);
      const hand = state.players[opponent].zones.hand;
      const count = Math.min(op.count, hand.length);
      if (count === 0) {
        log(state, player, "la main visée est vide : rien à défausser (effet)");
        break;
      }
      if (op.chooser === 'opponent') {
        // L'adversaire choisit tout de suite, avant la suite de l'effet.
        state.pending.unshift({ kind: 'handChoice', player: opponent, by: player, count, dest: op.dest, optional: op.optional });
        log(state, player, `demande à ${state.players[opponent].name} de choisir ${count} carte(s) de sa main (effet)`);
        break;
      }
      const chosen = shuffled([...hand], op.seed).slice(0, count);
      sendFromHand(state, opponent, chosen, op.dest);
      log(
        state,
        player,
        `${op.dest === 'trash' ? 'défausse' : 'place sous le deck'} ${count} carte(s) au hasard de la main de ${state.players[opponent].name} : ${chosen.map((u) => cardName(state, u)).join(', ')} (effet)`,
      );
      break;
    }
    case 'fromTrash': {
      const taken = op.uids.filter((uid) => zones.trash.includes(uid));
      for (const uid of taken) {
        removeFromZone(state, uid);
        zones.hand.push(uid);
        log(state, player, `reprend ${cardName(state, uid)} de sa défausse (effet)`);
      }
      break;
    }
    case 'reveal': {
      // « your opponent reveals their hand » : toute la main adverse, montrée dans le panneau de l'effet.
      // L'adversaire valide d'abord la révélation (resolveRevealHand), puis l'effet reprend.
      // « Choose 2 cards from your opponent's hand » : main cachée, tirées au hasard.
      if (op.opponentHand && op.random) {
        const shown = shuffled([...state.players[opponentOf(player)].zones.hand], op.random.seed).slice(0, op.random.count);
        const effect = state.pending[0];
        if (effect?.kind === 'effect') {
          effect.revealed = [...(effect.revealed ?? []), ...shown];
          effect.subject = shown[shown.length - 1];
        }
        log(state, player, `fait révéler de la main adverse : ${shown.map((u) => cardName(state, u)).join(', ') || 'rien'} (effet)`);
        break;
      }
      if (op.opponentHand) {
        const opponent = opponentOf(player);
        state.pending.unshift({ kind: 'revealHand', player: opponent, by: player });
        log(state, player, `demande à ${state.players[opponent].name} de révéler sa main (effet)`);
        break;
      }
      const fromTop = op.top !== undefined;
      // `uids` : cartes de la main, ou du deck (choisies dans la fenêtre « Dessus du deck »).
      const fromDeck = !fromTop && (op.uids ?? []).some((uid) => zones.deck.includes(uid));
      const deckOwner = fromTop && op.opponent ? state.players[opponentOf(player)].zones : zones;
      const shown = fromTop
        ? (op.life ? deckOwner.life : deckOwner.deck).slice(0, Math.max(0, op.top ?? 0))
        : (op.uids ?? []).filter((uid) => (fromDeck ? zones.deck : zones.hand).includes(uid));
      if (shown.length === 0) break;
      const effect = state.pending[0];
      if (effect?.kind === 'effect') {
        effect.revealed = [...(effect.revealed ?? []), ...shown];
        // « If the revealed card … » : la dernière carte révélée du dessus d'un deck.
        if (fromTop) effect.subject = shown[shown.length - 1];
      }
      const where = op.life ? 'du dessus de ses Vies' : fromTop ? (op.opponent ? 'du dessus du deck adverse' : 'du dessus de son deck') : fromDeck ? 'de son deck' : 'de sa main';
      log(state, player, `révèle ${shown.map((uid) => cardName(state, uid)).join(', ')} ${where} (effet)`);
      break;
    }
    case 'bottomDeck':
      for (const uid of op.uids) {
        if (!['characters', 'stage'].includes(findCardLocation(state, uid)?.zone ?? '')) continue;
        if (immuneToEffect(state, player, uid, 'removeEffect')) continue;
        if (!offerReplacement(state, player, uid, 'bottom')) removeFromField(state, player, uid, 'bottom');
      }
      break;
    case 'lifePeek': {
      const life = state.players[op.owner].zones.life;
      const top = life[0];
      if (!top) break;
      if (op.toBottom) life.push(life.shift()!);
      const whose = op.owner === player ? 'sa Vie' : 'la Vie adverse';
      log(state, player, `regarde la carte du dessus de ${whose} et la ${op.toBottom ? 'place dessous' : 'laisse dessus'} (effet)`);
      break;
    }
    case 'lifeOrder': {
      const life = state.players[op.owner].zones.life;
      // Même ensemble de cartes, seul l'ordre change.
      if (op.order.length !== life.length || !op.order.every((u) => life.includes(u))) break;
      life.splice(0, life.length, ...op.order);
      log(state, player, `remet ${op.owner === player ? 'ses Vies' : 'les Vies adverses'} dans l'ordre de son choix (effet)`);
      break;
    }
    case 'lifeFaceDown':
      for (const uid of zones.life) state.cards[uid].faceUp = false;
      log(state, player, 'retourne toutes ses Vies face cachée (effet)');
      break;
    case 'changeTarget': {
      const b = state.battle;
      const at = findCardLocation(state, op.uid);
      if (!b || !at || at.player !== state.cards[b.target]?.owner || !['leader', 'characters'].includes(at.zone)) break;
      b.target = op.uid;
      log(state, player, `la cible de l'attaque devient ${cardName(state, op.uid)} (effet)`);
      break;
    }
    case 'basePower': {
      const card = state.cards[op.uid];
      if (!card) break;
      const printed = getCard(card.cardId)?.power ?? 0;
      card.powerMods = [...(card.powerMods ?? []), { amount: op.value - printed, until: durationUntil(state, player, op.duration) }];
      log(state, player, `${cardName(state, op.uid)} : puissance de base ${op.value} (effet)`);
      break;
    }
    case 'swapPower': {
      const [a, b] = op.uids.map((u) => state.cards[u]);
      if (!a || !b) break;
      const printed = (c: CardInstance) => getCard(c.cardId)?.power ?? 0;
      for (const [card, other] of [[a, b], [b, a]]) {
        const amount = printed(other) - printed(card);
        // « during this battle » : seules les cartes engagées dans le combat sont concernées.
        if (op.battle) {
          if (state.battle?.attacker === card.uid) state.battle.attackBonus += amount;
          else if (state.battle?.target === card.uid) state.battle.defenseBonus += amount;
        } else card.powerMods = [...(card.powerMods ?? []), { amount, until: state.turn.number }];
      }
      log(state, player, `échange la puissance de base de ${cardName(state, a.uid)} et ${cardName(state, b.uid)} (effet)`);
      break;
    }
    case 'giveOppDon': {
      const opponent = opponentOf(player);
      const theirs = state.players[opponent].zones;
      if (!theirs.characters.includes(op.target) && !theirs.leader.includes(op.target)) break;
      const don = theirs.cost.filter((u) => state.cards[u].cardId === DON_CARD_ID);
      const rested = don.filter((u) => state.cards[u].rested);
      const given = (op.rested ? rested : [...rested, ...don.filter((u) => !state.cards[u].rested)]).slice(0, op.count);
      for (const uid of given) {
        removeFromZone(state, uid);
        state.cards[op.target].attachedDon.push(uid);
      }
      log(state, player, `donne ${given.length} DON!! adverse(s) à ${cardName(state, op.target)} (effet)`);
      break;
    }
    case 'peekDeck':
      log(state, player, 'regarde la carte du dessus du deck adverse (effet)');
      break;
    case 'chooseCost': {
      const effect = state.pending[0];
      if (effect?.kind === 'effect') effect.chosenCost = op.cost;
      log(state, player, `choisit le coût ${op.cost} (effet)`);
      break;
    }
    case 'topBottom': {
      for (const uid of [...op.top, ...op.bottom]) removeFromZone(state, uid);
      zones.deck.unshift(...op.top);
      zones.deck.push(...op.bottom);
      log(state, player, `replace ${op.top.length} carte(s) sur le deck et ${op.bottom.length} dessous (effet)`);
      break;
    }
  }
}

export function applyAction(previous: GameState, action: GameAction): GameState {
  const next = applyActionCore(previous, action);
  // Carte de la main défaussée par un effet (« During the turn in which a card in your hand is trashed by an effect »).
  if (['applyEffect', 'resolveHandChoice', 'resolveReplacement'].includes(action.type)) {
    for (const p of ['p1', 'p2'] as PlayerId[]) {
      const trash = next.players[p].zones.trash;
      const count = previous.players[p].zones.hand.filter((u) => trash.includes(u)).length;
      if (count) {
        next.players[p].handTrashedTurn = next.turn.number;
        // « When a card is trashed from your hand by an effect » (OP14-045, OP14-049).
        onReaction(next, p, 'handTrashed');
        const by = previous.pending?.[0];
        if (by?.kind === 'effect') onReaction(next, p, 'handTrashedBy', undefined, { source: by.uid, count });
      }
    }
  }
  if (next.settings?.assisted && !next.gameOver && action.type !== 'loadDeck' && action.type !== 'setupGame') reactToChanges(previous, next);
  syncNegatingAuras(next);
  // Une carte en main redevient secrète, même révélée par un effet (recherche, reprise de la défausse…).
  for (const p of ['p1', 'p2'] as PlayerId[]) {
    for (const uid of next.players[p].zones.hand) next.cards[uid].faceUp = false;
  }
  // Carte déplacée ou modifiée à la main pendant un effet : il est en cours de résolution.
  const before = previous.pending?.[0];
  const resolving = next.pending?.[0];
  if (before?.kind === 'effect' && resolving?.kind === 'effect' && resolving.uid === before.uid && MANUAL_ACTIONS.includes(action.type)) {
    resolving.touched = true;
    if (action.type !== 'applyEffect') resolving.byHand = true;
  }
  return next;
}

/**
 * Déclencheurs repérés en comparant l'état avant / après l'action, quelle que soit la façon dont
 * c'est arrivé (attaque, effet, coût, clic) : Personnage qui s'épuise, carte retirée des Vies.
 */
function reactToChanges(previous: GameState, next: GameState): void {
  for (const p of ['p1', 'p2'] as PlayerId[]) {
    // « When this Character becomes rested » : redressé avant, épuisé après, resté en jeu.
    for (const uid of next.players[p].zones.characters) {
      if (next.cards[uid]?.rested && previous.players[p].zones.characters.includes(uid) && !previous.cards[uid]?.rested) {
        onReaction(next, p, 'selfRested', uid);
      }
    }
    // Vies retirées (dégâts, effets) : « When a card is removed from your (or your) opponent's Life cards ».
    const lost = previous.players[p].zones.life.filter((u) => !next.players[p].zones.life.includes(u));
    if (lost.length) {
      onReaction(next, opponentOf(p), 'opponentLifeRemoved');
      onReaction(next, 'p1', 'anyLifeRemoved');
      onReaction(next, 'p2', 'anyLifeRemoved');
      if (next.players[p].zones.life.length === 0) onReaction(next, p, 'lifeZero');
      if (lost.some((u) => next.players[p].zones.hand.includes(u))) onReaction(next, p, 'lifeToHand');
    }
    // Personnages arrivés en jeu : « When you play / your opponent plays a Character ».
    for (const uid of next.players[p].zones.characters) {
      if (previous.players[p].zones.characters.includes(uid)) continue;
      onReaction(next, p, 'ownPlay', uid, { fromHand: previous.players[p].zones.hand.includes(uid) });
      const by = previous.pending?.[0];
      const byCharacter = by?.kind === 'effect' && by.player === p && getCard(previous.cards[by.uid]?.cardId ?? '')?.category === 'character';
      onReaction(next, opponentOf(p), 'opponentPlay', uid, { byCharacter });
    }
    // DON!! données au Leader ou à un Personnage.
    const given = [...next.players[p].zones.leader, ...next.players[p].zones.characters].some(
      (u) => (next.cards[u]?.attachedDon.length ?? 0) > (previous.cards[u]?.attachedDon.length ?? 0),
    );
    if (given) onReaction(next, p, 'givenDon');
  }
}

function applyActionCore(previous: GameState, action: GameAction): GameState {
  const state = cloneData(previous);
  state.seq += 1;
  // États créés avant le mode assisté.
  state.pending ??= [];
  state.settings ??= { assisted: false, turnTimer: 0 };
  // Partie terminée : seules les actions de réglage et d'annulation restent possibles.
  if (state.gameOver && !['setSettings', 'requestUndo', 'answerUndo', 'setName', 'chat', 'setMat', 'ping'].includes(action.type)) return state;

  switch (action.type) {
    case 'loadDeck': {
      const { player } = action;
      // Retire les anciennes cartes de ce joueur.
      for (const uid of Object.keys(state.cards)) {
        if (state.cards[uid].owner === player) delete state.cards[uid];
      }
      state.players[player].zones = emptyZones();
      state.players[player].arts = action.arts ?? {};
      const zones = state.players[player].zones;
      zones.leader.push(newCard(state, player, action.leader, true).uid);
      const deckUids = action.deck.map((id) => newCard(state, player, id, false).uid);
      zones.deck = shuffled(deckUids, action.seed);
      // Certains Leaders changent la taille du deck DON!! (ex. Enel OP15-058 : 6 cartes).
      const donCount = donDeckSize(getCard(action.leader));
      for (let i = 0; i < donCount; i++) {
        zones.donDeck.push(newCard(state, player, DON_CARD_ID, true).uid);
      }
      log(
        state,
        player,
        `charge un deck (${action.deck.length} cartes)${donCount !== DON_DECK_SIZE ? ` — deck DON!! de ${donCount} cartes (règle du Leader)` : ''}`,
      );
      break;
    }

    case 'setupGame': {
      const { player } = action;
      const drawn = moveTopCards(state, player, 'deck', 'hand', action.handSize, false);
      const life = moveTopCards(state, player, 'deck', 'life', action.lifeCount, false);
      log(state, player, `pioche ${drawn} cartes et place ${life} cartes de Vie`);
      startSoloIfReady(state);
      break;
    }

    case 'draw': {
      const n = moveTopCards(state, action.player, 'deck', 'hand', action.count, false);
      log(state, action.player, `pioche ${n} carte(s)`);
      break;
    }

    case 'shuffle': {
      const { player, zone } = action.zone;
      const zones = state.players[player].zones;
      zones[zone] = shuffled(zones[zone], action.seed);
      log(state, player, `mélange la zone ${zone}`);
      break;
    }

    case 'moveCard': {
      const card = state.cards[action.uid];
      const from = findCardLocation(state, action.uid);
      if (!card || !from) break;
      // Mode assisté : les cartes de Vie ne bougent que par les règles (dégâts, effets reconnus).
      if (from.zone === 'life' && action.to.zone !== 'life' && state.settings?.assisted) {
        return refuse(state, from.player, 'mode assisté : les cartes de Vie ne se déplacent pas à la main');
      }
      // Main → terrain à la main : l'interdiction de jouer des Personnages tient toujours.
      if (from.zone === 'hand' && action.to.zone === 'characters' && action.to.player === from.player) {
        const ban = playBan(state, from.player, action.uid);
        if (ban) return refuse(state, from.player, ban);
      }
      state.players[from.player].zones[from.zone].splice(from.index, 1);
      const target = state.players[action.to.player].zones[action.to.zone];
      const index = action.index ?? target.length;
      target.splice(Math.max(0, Math.min(index, target.length)), 0, card.uid);
      card.faceUp = action.faceUp ?? !HIDDEN_ZONES.includes(action.to.zone);
      if (action.to.zone !== 'characters' && action.to.zone !== 'leader') {
        returnAttachedDon(state, card);
        resetCard(card);
      }
      log(state, from.player, `déplace une carte : ${ZONE_NAMES[from.zone]} → ${ZONE_NAMES[action.to.zone]}`);
      // Personnage remis en jeu depuis la défausse à la main : les réactions (Saint Gunko) s'appliquent.
      if (from.zone === 'trash' && action.to.zone === 'characters' && action.to.player === card.owner) {
        card.playedTurn = state.turn.number;
        onPlayedFromTrash(state, card.owner, card.uid);
      }
      break;
    }

    case 'sortHand': {
      const hand = state.players[action.player].zones.hand;
      const key = (uid: string) => {
        const { cardId } = state.cards[uid];
        return { cost: getCard(cardId)?.cost ?? 99, cardId };
      };
      hand.sort((a, b) => key(a).cost - key(b).cost || key(a).cardId.localeCompare(key(b).cardId));
      break;
    }

    case 'reorderHand': {
      const hand = state.players[action.player].zones.hand;
      const from = hand.indexOf(action.uid);
      if (from < 0) break;
      hand.splice(from, 1);
      hand.splice(Math.max(0, Math.min(action.index, hand.length)), 0, action.uid);
      break;
    }

    case 'setRested': {
      const card = state.cards[action.uid];
      // Mode assisté : une carte « ne peut pas s'épuiser » reste redressée.
      if (card && action.rested && state.settings?.assisted && card.statuses?.includes('noRest')) {
        return refuse(state, card.owner, `${cardName(state, action.uid)} ne peut pas s’épuiser (statut)`);
      }
      if (card) card.rested = action.rested;
      break;
    }

    case 'flip': {
      const card = state.cards[action.uid];
      if (card) card.faceUp = !card.faceUp;
      break;
    }

    case 'addDon': {
      const n = moveTopCards(state, action.player, 'donDeck', 'cost', action.count, true);
      log(state, action.player, `ajoute ${n} DON!!`);
      break;
    }

    case 'attachDon': {
      const don = state.cards[action.donUid];
      const target = state.cards[action.targetUid];
      const from = findCardLocation(state, action.donUid);
      if (!don || !target || !from || don.cardId !== DON_CARD_ID) break;
      // Mode assisté : seuls les effets de cartes donnent des DON!! épuisées (`giveDon`).
      if (don.rested && state.settings?.assisted) return refuse(state, don.owner, 'une DON!! épuisée ne peut pas être attachée');
      state.players[from.player].zones[from.zone].splice(from.index, 1);
      target.attachedDon.push(don.uid);
      log(state, don.owner, `attache une DON!! (${target.attachedDon.length} au total)`);
      break;
    }

    case 'detachAllDon': {
      const target = state.cards[action.targetUid];
      if (!target || target.attachedDon.length === 0) break;
      const total = target.attachedDon.length;
      const count = Math.max(0, Math.min(action.count ?? total, total));
      if (count === total) returnAttachedDon(state, target);
      else {
        // Les dernières attachées partent en premier, épuisées dans la zone de coût.
        for (const donUid of target.attachedDon.splice(total - count, count)) {
          const don = state.cards[donUid];
          if (!don) continue;
          don.rested = true;
          state.players[don.owner].zones.cost.push(donUid);
        }
      }
      log(state, target.owner, `détache ${count} DON!! de ${cardName(state, target.uid)} (${target.attachedDon.length} restante(s))`);
      break;
    }

    case 'setPowerModifier': {
      const card = state.cards[action.uid];
      if (card) card.powerModifier = action.value;
      break;
    }

    case 'lockDeck': {
      state.lobby ??= { decks: {} };
      if (state.lobby.dice || state.lobby.decks[action.player]) break; // Verrouillage définitif.
      state.lobby.decks[action.player] = action.locked;
      log(state, action.player, 'a verrouillé son deck');
      break;
    }

    case 'rollDice':
      return rollDice(state, action.p1, action.p2);

    case 'chooseFirst': {
      const lobby = state.lobby;
      if (!lobby?.dice || lobby.startingPlayer || action.player !== lobby.dice.first) break;
      lobby.startingPlayer = action.first;
      log(
        state,
        action.player,
        action.first === action.player ? 'choisit de commencer' : `laisse ${state.players[action.first].name} commencer`,
      );
      startIfReady(state);
      break;
    }

    case 'mulligan': {
      const lobby = state.lobby;
      const locked = lobby?.decks[action.player];
      if (!lobby?.dice || !locked || lobby.mulligan?.[action.player]) break; // Une seule décision.
      const zones = state.players[action.player].zones;
      if (action.redraw) {
        // Tout ou rien : la main entière retourne dans le deck, mélange, 5 nouvelles cartes.
        const handSize = zones.hand.length;
        for (const uid of zones.hand) state.cards[uid].faceUp = false;
        zones.deck = shuffled([...zones.deck, ...zones.hand], action.seed);
        zones.hand = [];
        moveTopCards(state, action.player, 'deck', 'hand', handSize, false);
      }
      const life = moveTopCards(state, action.player, 'deck', 'life', locked.lifeCount, false);
      lobby.mulligan = { ...lobby.mulligan, [action.player]: action.redraw ? 'redrawn' : 'kept' };
      log(
        state,
        action.player,
        `${action.redraw ? 'fait un mulligan (5 nouvelles cartes)' : 'garde sa main'} et place ${life} cartes de Vie`,
      );
      startIfReady(state);
      break;
    }

    case 'setName': {
      const name = action.name.trim().slice(0, 24);
      if (name) state.players[action.player].name = name;
      break;
    }

    case 'setSleeve': {
      // Image personnelle (URL data:) : taille bornée, sinon ignorée.
      if (typeof action.sleeve !== 'string' || action.sleeve.length > 80_000) break;
      state.players[action.player].sleeve = action.sleeve;
      break;
    }

    case 'setDonArt': {
      // Illustration personnelle (URL data:) : taille bornée, sinon ignorée.
      if (typeof action.artId !== 'string' || action.artId.length > 120_000) break;
      state.players[action.player].donArt = action.artId;
      break;
    }

    case 'setMat': {
      state.players[action.player].mat = action.matId.slice(0, 40);
      break;
    }

    case 'endTurn': {
      const next: PlayerId = action.player === 'p1' ? 'p2' : 'p1';
      if (!state.settings?.assisted) {
        state.delayed = undefined;
        expireKeywords(state);
        state.turn = { ...state.turn, number: state.turn.number + 1, activePlayer: next, phase: 'main', startedAt: action.at };
        log(state, action.player, 'termine son tour');
        break;
      }
      if (state.gameOver) break;
      if (notStarted(state)) return refuse(state, action.player, "la partie n'a pas encore commencé (mulligan en cours)");
      if (state.turn.activePlayer !== action.player) return refuse(state, action.player, "ce n'est pas ton tour");
      if (state.battle || state.pending.length) return refuse(state, action.player, 'termine d’abord le combat ou l’effet en cours');
      state.turn.phase = 'end';
      log(state, action.player, 'termine son tour');
      // Effets [End of Your Turn] du Leader, des Personnages et du Terrain : résolus avant la fin
      // du tour (la suite est faite plus bas, quand plus aucun effet n'est en attente).
      const zones = state.players[action.player].zones;
      for (const uid of [...zones.leader, ...zones.characters, ...zones.stage]) {
        if (hasTiming(getCard(state.cards[uid].cardId), 'End of Your Turn')) pushEffect(state, action.player, uid, 'End of Your Turn');
      }
      break;
    }

    case 'setSettings': {
      state.settings = { ...(state.settings ?? { assisted: false, turnTimer: 0 }), ...action.settings };
      if (action.settings.assisted !== undefined) {
        log(state, null, action.settings.assisted ? 'mode assisté activé (règles automatiques)' : 'mode bac à sable activé (règles à la main)');
        startSoloIfReady(state);
      }
      break;
    }

    case 'playCard':
      return playCard(state, action.player, action.uid);

    case 'resolveCharacterLimit': {
      const pending = state.pending[0];
      if (pending?.kind !== 'characterLimit' || pending.player !== action.player) break;
      if (!state.players[action.player].zones.characters.includes(action.trashUid)) break;
      log(state, action.player, `défausse ${cardName(state, action.trashUid)} pour faire de la place (5 Personnages maximum)`);
      toTrash(state, action.trashUid);
      state.pending.shift();
      placePlayed(state, action.player, pending.uid, pending.rested);
      if (pending.fromTrash) onPlayedFromTrash(state, action.player, pending.uid);
      break;
    }

    case 'declareAttack':
      return declareAttack(state, action.player, action.attacker, action.target);

    case 'block': {
      const b = state.battle;
      if (!b || b.step !== 'block' || state.cards[b.attacker].owner === action.player) break;
      if (action.blocker) {
        if (!availableBlockers(state, action.player).includes(action.blocker)) return refuse(state, action.player, 'ce Personnage ne peut pas bloquer');
        state.cards[action.blocker].rested = true;
        b.blocker = action.blocker;
        b.target = action.blocker;
        onReaction(state, state.cards[b.attacker].owner, 'opponentBlocker', action.blocker);
        onBattles(state, b.attacker, action.blocker);
        log(state, action.player, `bloque avec ${cardName(state, action.blocker)} (${currentPower(state, state.cards[action.blocker])})`);
        if (hasTiming(getCard(state.cards[action.blocker].cardId), 'On Block')) pushEffect(state, action.player, action.blocker, 'On Block');
      } else {
        log(state, action.player, 'ne bloque pas');
      }
      b.step = 'counter';
      b.attackStepOver = true;
      break;
    }

    case 'counterCard': {
      const b = state.battle;
      if (!b || b.step !== 'counter' || state.cards[b.target].owner !== action.player) break;
      const card = state.cards[action.uid];
      const value = card ? counterValue(state, card) : 0;
      if (!state.players[action.player].zones.hand.includes(action.uid) || value <= 0) {
        return refuse(state, action.player, "cette carte n'a pas de valeur de Contre");
      }
      toTrash(state, action.uid);
      b.attackStepOver = true;
      b.defenseBonus += value;
      log(state, action.player, `contre avec ${cardName(state, action.uid)} : +${value} (${currentPower(state, state.cards[b.target]) + b.defenseBonus})`);
      break;
    }

    case 'playCounterEvent': {
      const b = state.battle;
      const card = state.cards[action.uid];
      const data = getCard(card?.cardId ?? '');
      if (!b || b.step !== 'counter' || state.cards[b.target].owner !== action.player || !data) break;
      if (!state.players[action.player].zones.hand.includes(action.uid) || !hasTiming(data, 'Counter')) {
        return refuse(state, action.player, "cette carte n'est pas un Événement [Counter]");
      }
      if (!payCost(state, action.player, data.cost ?? 0)) return refuse(state, action.player, `pas assez de DON!! actives (coût ${data.cost ?? 0})`);
      toTrash(state, action.uid);
      b.attackStepOver = true;
      log(state, action.player, `joue l'Événement Contre ${data.name}`);
      pushEffect(state, action.player, action.uid, 'Counter');
      noteEvent(state, action.player, card.cardId);
      break;
    }

    case 'endCounters': {
      const b = state.battle;
      if (!b || state.cards[b.target].owner !== action.player || state.pending.length) break;
      resolveBattle(state);
      break;
    }

    case 'resolveDamageReplacement': {
      const pending = state.pending[0];
      if (pending?.kind !== 'damageReplacement' || pending.player !== action.player) break;
      const rest = state.pendingDamage;
      const option = action.source ? damageReplacements(state, action.player).find((r) => r.source === action.source) : undefined;
      if (action.source && !option) return refuse(state, action.player, 'effet de remplacement indisponible');
      state.pending.shift();
      state.pendingDamage = undefined;
      if (option) {
        log(state, action.player, `évite 1 dégât grâce à ${cardName(state, option.source)} : « ${option.instead} »`);
        if (option.trashSelf) toTrash(state, option.source);
        if (rest && rest.hits > 1) damage(state, action.player, rest.hits - 1, rest.banish);
      } else {
        log(state, action.player, `n'utilise pas d'effet de remplacement`);
        if (rest) damage(state, action.player, rest.hits, rest.banish, true);
      }
      break;
    }

    case 'resolveTrigger': {
      const pending = state.pending[0];
      if (pending?.kind !== 'trigger' || pending.player !== action.player) break;
      state.pending.shift();
      const card = state.cards[pending.uid];
      const data = getCard(card.cardId);
      if (action.activate) {
        const text = effectText(data, 'Trigger') ?? '';
        log(state, action.player, `active le [Trigger] de ${data?.name} : ${text}`);
        onReaction(state, opponentOf(action.player), 'opponentEvent', undefined, { trigger: true });
        onReaction(state, 'p1', 'triggerActivated');
        onReaction(state, 'p2', 'triggerActivated');
        if (/^Play this card/i.test(text) && data?.category !== 'event') {
          removeFromZone(state, card.uid);
          state.players[action.player].zones.hand.push(card.uid); // Transit, puis posée sans coût.
          playByEffect(state, action.player, card.uid);
        } else {
          toTrash(state, card.uid);
          pushEffect(state, action.player, card.uid, 'Trigger');
        }
      } else {
        removeFromZone(state, card.uid);
        card.faceUp = false;
        state.players[action.player].zones.hand.push(card.uid);
        log(state, action.player, 'prend sa carte de Vie en main');
      }
      const rest = state.pendingDamage;
      if (rest && rest.player === action.player) {
        state.pendingDamage = undefined;
        damage(state, rest.player, rest.hits, rest.banish);
      }
      break;
    }

    case 'activateEffect': {
      const card = state.cards[action.uid];
      if (!card || card.owner !== action.player) break;
      if (state.settings.assisted && usedThisTurn(state, card, action.timing)) {
        return refuse(state, action.player, `l'effet [${action.timing}] de ${cardName(state, action.uid)} a déjà été utilisé ce tour ([Once Per Turn])`);
      }
      const need = state.settings.assisted ? missingDon(card, action.timing) : 0;
      if (need) {
        return refuse(state, action.player, `l'effet [${action.timing}] de ${cardName(state, action.uid)} demande ${need} DON!! attachée${need > 1 ? 's' : ''} ([DON!! x${need}])`);
      }
      // Coût « rest this … » d'un [Activate: Main] : impossible si la carte est déjà épuisée.
      if (state.settings.assisted && action.timing === 'Activate: Main' && (card.rested || card.statuses?.includes('noRest')) && restsSelf(effectText(getCard(card.cardId), 'Activate: Main'))) {
        return refuse(state, action.player, `${cardName(state, action.uid)} ne peut pas s'épuiser pour payer le coût de cet effet`);
      }
      if (action.timing === OPP_ATTACK && state.battle) {
        // Pendant l'attaque adverse : une fois par combat, coût « rest this … » payé à l'activation.
        if (state.battle.attackStepOver) return refuse(state, action.player, "trop tard : un effet [On Your Opponent's Attack] s'active avant de bloquer ou de contrer");
        if (!opponentAttackEffects(state, action.player).includes(action.uid)) break;
        state.battle.reacted = [...(state.battle.reacted ?? []), action.uid];
        if (restsSelf(effectText(getCard(card.cardId), OPP_ATTACK))) card.rested = true;
      }
      pushEffect(state, action.player, action.uid, action.timing as Timing);
      log(state, action.player, `utilise l'effet [${action.timing}] de ${cardName(state, action.uid)}`);
      break;
    }

    case 'applyEffect': {
      const pending = state.pending[0];
      // Révéler des cartes (fenêtre « Dessus du deck ») reste possible hors de l'assistant d'effets.
      if (!pending && action.op.op === 'reveal') {
        applyEffectOp(state, action.player, action.op);
        break;
      }
      if (pending?.kind !== 'effect' || pending.player !== action.player) break;
      if (action.auto && !stampFits(pending, action.auto)) break;
      // Outil « Piocher » ou « Révéler » : le joueur résout à la main.
      if (action.step === undefined) pending.byHand = true;
      // Étape faite : gardée dans l'état, pour la marquer « fait » même après un choix adverse.
      if (action.step !== undefined) pending.done = [...(pending.done ?? []), action.step];
      applyEffectOp(state, action.player, action.op);
      // Cibles retenues pour la phrase suivante (« That Character gains … »).
      const targets = 'uids' in action.op ? action.op.uids : action.op.op === 'power' ? [action.op.uid] : action.op.op === 'giveDon' ? [action.op.target] : undefined;
      if (targets?.length && action.op.op !== 'trash' && action.op.op !== 'handToDeck' && action.op.op !== 'returnGivenDon') pending.targets = targets;
      break;
    }

    case 'requestOptionChoice': {
      const effect = state.pending[0];
      if (effect?.kind !== 'effect' || effect.player !== action.player || effect.choice !== undefined) break;
      const opponent = opponentOf(action.player);
      state.pending.unshift({ kind: 'optionChoice', player: opponent, by: action.player, uid: effect.uid, options: action.options });
      log(state, action.player, `demande à ${state.players[opponent].name} de choisir l'effet de ${cardName(state, effect.uid)}`);
      break;
    }

    case 'chooseOption': {
      const first = state.pending[0];
      let effect: (typeof state.pending)[number] | undefined;
      let text = '';
      if (first?.kind === 'optionChoice' && first.player === action.player) {
        // L'adversaire a choisi : l'effet reprend avec cette option.
        state.pending.shift();
        effect = state.pending[0];
        text = first.options[action.index] ?? '';
      } else if (first?.kind === 'effect' && first.player === action.player && first.choice === undefined) {
        effect = first;
      }
      if (effect?.kind !== 'effect') break;
      effect.choice = action.index;
      log(state, action.player, `choisit l'option ${action.index + 1}${text ? ` : « ${text} »` : ''} (${cardName(state, effect.uid)})`);
      break;
    }

    case 'ping': {
      if (!state.cards[action.uid]) break;
      state.ping = { by: action.player, uid: action.uid, at: action.at };
      break;
    }

    case 'toggleStatus': {
      const card = state.cards[action.uid];
      if (!card) break;
      const has = card.statuses?.includes(action.status);
      card.statuses = has ? card.statuses!.filter((s) => s !== action.status) : [...(card.statuses ?? []), action.status];
      if (card.statuses.length === 0) card.statuses = undefined;
      log(state, card.owner, `${has ? 'retire' : 'pose'} le statut « ${STATUS_NAMES[action.status]} » sur ${cardName(state, card.uid)}`);
      break;
    }

    // Effet de remplacement : `source` choisi (et cartes de la main défaussées pour le payer), ou
    // null pour laisser l'effet adverse retirer le Personnage.
    case 'resolveReplacement': {
      const pending = state.pending[0];
      if (pending?.kind !== 'replacement' || pending.player !== action.player) break;
      if (action.source === null) {
        if (replacementsFor(state, pending.uid, pending.removal, !!pending.attacker, pending.by === pending.player).some((r) => r.mandatory)) {
          return refuse(state, action.player, 'cet effet de remplacement est obligatoire');
        }
        state.pending.shift();
        log(state, action.player, `n'utilise pas d'effet de remplacement`);
        if (pending.attacker) battleKnockOut(state, pending.attacker, pending.uid);
        else if (pending.removal === 'rest') restByEffect(state, pending.by, [pending.uid]);
        else {
          removeFromField(state, pending.by, pending.uid, pending.removal);
          // K.O. par l'effet en cours, une fois le remplacement refusé : il compte pour la suite.
          const effect = state.pending.find((p) => p.kind === 'effect' && p.player === pending.by);
          if (pending.removal === 'ko' && effect?.kind === 'effect' && state.players[pending.player].zones.trash.includes(pending.uid)) effect.ko = (effect.ko ?? 0) + 1;
        }
        break;
      }
      const option = replacementsFor(state, pending.uid, pending.removal, !!pending.attacker, pending.by === pending.player).find((r) => r.source === action.source);
      if (!option) return refuse(state, action.player, 'effet de remplacement indisponible');
      const hand = state.players[action.player].zones.hand;
      // Noté avant de payer : le coût peut faire quitter le terrain à la source.
      if (option.once) state.cards[option.source].usedOnce = { ...state.cards[option.source].usedOnce, [REPLACEMENT_ONCE]: state.turn.number };
      if (option.auto) {
        state.pending.shift();
        payReplacement(state, action.player, option.source, pending.uid, option.auto);
      } else if (option.trash) {
        const uids = [...new Set(action.trash ?? [])].filter((u) => hand.includes(u) && matchesFilter(getCard(state.cards[u].cardId), option.trash!.filter));
        if (uids.length < option.trash.count) return refuse(state, action.player, `choisis ${option.trash.count} carte(s) à défausser`);
        state.pending.shift();
        if (option.restSelf) state.cards[option.source].rested = true;
        sendFromHand(state, action.player, uids.slice(0, option.trash.count), 'trash');
      } else if (option.pick) {
        const { action: kind, count, candidates } = option.pick;
        const uids = [...new Set(action.pick ?? [])].filter((u) => candidates.includes(u)).slice(0, count);
        if (uids.length < count) return refuse(state, action.player, `choisis ${count} carte(s)`);
        state.pending.shift();
        const don = uids.filter((u) => state.cards[u].cardId === DON_CARD_ID).length;
        const named = uids.filter((u) => state.cards[u].cardId !== DON_CARD_ID).map((u) => cardName(state, u));
        const list = [...named, ...(don ? [`${don} DON!!`] : [])].join(', ');
        if (kind === 'rest') {
          for (const u of uids) state.cards[u].rested = true;
          log(state, action.player, `épuise ${list} (coût de remplacement)`);
        } else if (kind === 'bottom') {
          for (const u of uids) removeFromField(state, action.player, u, 'bottom');
        } else {
          trashToBottom(state, action.player, uids);
          log(state, action.player, `place sous son deck depuis sa défausse : ${list} (coût de remplacement)`);
        }
      } else {
        state.pending.shift();
      }
      log(
        state,
        action.player,
        `garde ${cardName(state, pending.uid)} grâce à ${cardName(state, option.source)} : « ${option.instead} »${option.auto || option.trash || option.pick ? '' : ' (à appliquer à la main)'}`,
      );
      break;
    }

    case 'resolveHandChoice': {
      const pending = state.pending[0];
      if (pending?.kind !== 'handChoice' || pending.player !== action.player) break;
      const hand = pending.pool ?? state.players[action.player].zones.hand;
      const uids = [...new Set(action.uids)].filter((u) => hand.includes(u)).slice(0, pending.count);
      const needed = pending.optional ? 0 : Math.min(pending.count, hand.length);
      if (uids.length < needed) return refuse(state, action.player, `choisis ${needed} carte(s)`);
      state.pending.shift();
      if (pending.dest === 'bounce' || pending.dest === 'fieldBottom') {
        for (const uid of uids) removeFromField(state, pending.by, uid, pending.dest === 'bounce' ? 'bounce' : 'bottom');
        break;
      }
      if (pending.dest === 'play') {
        for (const uid of uids) {
          const ban = playBan(state, action.player, uid);
          if (ban) refuse(state, action.player, ban);
          else {
            log(state, action.player, `joue ${cardName(state, uid)} depuis sa main (effet adverse)`);
            playByEffect(state, action.player, uid, {});
          }
        }
        break;
      }
      if (pending.pool) {
        trashToBottom(state, action.player, uids);
        log(state, action.player, `place sous son deck depuis sa défausse : ${uids.map((u) => cardName(state, u)).join(', ')} (effet adverse)`);
        break;
      }
      const dest = pending.dest;
      sendFromHand(state, action.player, uids, dest);
      log(
        state,
        action.player,
        uids.length === 0
          ? 'ne place aucune carte (effet facultatif)'
          : `${pending.dest === 'trash' ? 'défausse' : 'place sous son deck'} ${uids.length} carte(s) de sa main${pending.dest === 'trash' ? ` : ${uids.map((u) => cardName(state, u)).join(', ')}` : ''} (effet adverse)`,
      );
      break;
    }

    case 'resolveRevealHand': {
      const pending = state.pending[0];
      if (pending?.kind !== 'revealHand' || pending.player !== action.player) break;
      state.pending.shift();
      const hand = [...state.players[action.player].zones.hand];
      // Main montrée dans le panneau de l'effet en cours (visible par les deux joueurs).
      const effect = state.pending[0];
      if (effect?.kind === 'effect') effect.revealed = [...(effect.revealed ?? []), ...hand];
      log(state, action.player, hand.length ? `révèle sa main : ${hand.map((uid) => cardName(state, uid)).join(', ')} (effet adverse)` : 'révèle sa main : vide (effet adverse)');
      break;
    }

    case 'finishEffect': {
      const pending = state.pending[0];
      if (pending?.kind !== 'effect' || pending.player !== action.player) break;
      if (action.auto && !stampFits(pending, action.auto)) break;
      state.pending.shift();
      if (action.auto) {
        const name = cardName(state, pending.uid);
        log(state, action.player, pending.done?.length ? `✦ termine automatiquement l'effet de ${name}` : `✦ ferme l'effet de ${name} sans rien appliquer`);
      }
      // Effet terminé sans que rien n'ait été résolu : son [Once Per Turn] n'est pas consommé,
      // il sera reproposé au prochain déclenchement.
      const unused = !pending.done?.length && pending.choice === undefined && !pending.revealed?.length && !pending.trashed && !pending.touched;
      const source = state.cards[pending.uid];
      if (!action.declined || !unused || !source) break;
      if (pending.timing === 'Reaction' || pending.timing.startsWith('Reaction:')) {
        const kind = pending.timing === 'Reaction' ? 'playedFromTrash' : (pending.timing.slice('Reaction:'.length) as ReactionKind);
        if (reactionInfo(getCard(source.cardId), kind)?.once) delete source.reactedTurn;
      } else if (usedThisTurn(state, source, pending.timing)) {
        delete source.usedOnce![pending.timing];
      }
      break;
    }

    case 'concede':
      lose(state, action.player, 'abandon');
      break;

    case 'chat': {
      const emote = action.emote ? findEmote(action.emote) : undefined;
      const text = emote ? `${emote.icon} ${emote.text}` : action.text.trim().slice(0, 300);
      if (!text) break;
      const chat = state.chat ?? [];
      // Anti-abus : les emotes d'un même joueur sont espacées (heures du même expéditeur).
      if (emote && chat.some((m) => m.player === action.player && m.emote && Math.abs(action.at - m.at) < EMOTE_COOLDOWN)) break;
      chat.push({ id: (chat[chat.length - 1]?.id ?? 0) + 1, player: action.player, text, at: action.at, ...(emote && { emote: emote.id }) });
      state.chat = chat.slice(-100);
      break;
    }

    case 'requestUndo': {
      const scope = action.scope ?? 'last';
      state.undoRequest = { by: action.player, scope };
      log(state, action.player, scope === 'effect' ? "demande d'annuler la carte jouée et son effet" : "demande d'annuler la dernière action");
      break;
    }

    case 'answerUndo':
      // L'annulation acceptée est appliquée par l'hôte (il garde l'historique des états).
      if (state.undoRequest && state.undoRequest.by !== action.player && !action.accept) {
        log(state, action.player, "refuse l'annulation");
      }
      state.undoRequest = undefined;
      break;
  }

  // « … at the end of this battle » : dès que le combat est terminé.
  if (state.settings?.assisted && !state.battle && !state.gameOver) releaseDelayed(state, 'battle');
  // Phase de fin : une fois les effets [End of Your Turn] résolus, puis les effets retardés à la fin
  // du tour, le tour passe à l'adversaire.
  if (state.settings.assisted && state.turn.phase === 'end' && !state.pending.length && !state.battle && !state.gameOver && !releaseDelayed(state, 'turn')) {
    // « You lose at the end of the turn in which your deck becomes 0 cards » (OP15-022).
    for (const p of PLAYER_IDS) {
      const leader = getCard(state.cards[state.players[p].zones.leader[0]]?.cardId ?? '');
      if (!state.gameOver && !state.players[p].zones.deck.length && /You lose at the end of the turn in which your deck becomes 0 cards/i.test(leader?.text ?? '')) {
        lose(state, p, 'deck vide à la fin du tour (règle de son Leader)');
      }
    }
    if (state.gameOver) return state;
    endTurnCleanup(state);
    const extra = state.extraTurn;
    state.extraTurn = undefined;
    startTurn(state, extra ?? opponentOf(state.turn.activePlayer), (action.type === 'endTurn' && action.at) || Date.now());
  }
  return state;
}
