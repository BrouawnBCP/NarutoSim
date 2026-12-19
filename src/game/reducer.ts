// Application des actions sur l'état : fonction pure, déterministe.
// Les deux joueurs appliquent la même suite d'actions et obtiennent le même état ; tout le hasard
// passe par des graines (`seed`) inscrites dans les actions.
//
// Bac à sable : toute action est appliquée telle quelle. Mode assisté : rules/ la vérifie d'abord
// (checkAction) et le moteur enchaîne la structure du tour (Refresh, Draw) à la fin de chaque tour.

import { cardDef, cardName as defName, CHAKRA_CARD_ID, SUMMON_CARD_ID } from './catalog';
import type { GameAction } from './actions';
import { cloneData } from './clone';
import { EMOTE_COOLDOWN, findEmote } from './emotes';
import { shuffled } from './random';
import { checkAction, drawCountFor, mayMulligan, opponentOf, rulesOf } from '../rules';
import {
  HIDDEN_ZONES,
  PLAYER_IDS,
  ZONE_IDS,
  type CardInstance,
  type GameState,
  type PlayerId,
  type PlayerState,
  type ZoneId,
} from './types';

const MAX_LOG = 200;

/** Noms des zones dans le journal. */
export const ZONE_NAMES: Record<ZoneId, string> = {
  leader: 'Leader',
  deck: 'deck',
  hand: 'main',
  characters: 'zone des Personnages',
  support: 'Support Area',
  chakra: 'zone de Chakra',
  summon: 'carte Apparition',
  trash: 'défausse',
  exclusion: "zone d'exclusion",
};

/** Actions toujours possibles, même la partie terminée. */
const AFTER_GAME_ACTIONS: readonly GameAction['type'][] = ['setSettings', 'requestUndo', 'answerUndo', 'setName', 'chat', 'setMat', 'ping'];

function emptyZones(): Record<ZoneId, string[]> {
  return Object.fromEntries(ZONE_IDS.map((z) => [z, [] as string[]])) as Record<ZoneId, string[]>;
}

function emptyPlayer(id: PlayerId, name: string): PlayerState {
  return { id, name, zones: emptyZones(), life: 0, lifeMax: 0 };
}

export function createInitialState(names: Record<PlayerId, string>): GameState {
  return {
    seq: 0,
    lobby: { decks: {} },
    settings: { assisted: false, turnTimer: 0 },
    chain: [],
    players: { p1: emptyPlayer('p1', names.p1), p2: emptyPlayer('p2', names.p2) },
    cards: {},
    turn: { number: 0, activePlayer: 'p1', phase: 'setup' },
    log: [],
  };
}

export function findCardLocation(state: GameState, uid: string): { player: PlayerId; zone: ZoneId; index: number } | null {
  for (const player of PLAYER_IDS) {
    for (const zone of ZONE_IDS) {
      const index = state.players[player].zones[zone].indexOf(uid);
      if (index !== -1) return { player, zone, index };
    }
  }
  return null;
}

/** Nom imprimé de l'exemplaire `uid`. */
export function cardName(state: GameState, uid: string): string {
  const card = state.cards[uid];
  return card ? defName(card.cardId) : '?';
}

/** POW actuelle d'une carte (imprimée + modificateur). */
export function currentPower(state: GameState, uid: string): number {
  const card = state.cards[uid];
  if (!card) return 0;
  return (cardDef(card.cardId)?.pow ?? 0) + card.powerModifier;
}

/** HP restants d'un Personnage (HP imprimés − dégâts). */
export function remainingHp(state: GameState, uid: string): number {
  const card = state.cards[uid];
  if (!card) return 0;
  return (cardDef(card.cardId)?.hp ?? 0) - card.damage;
}

function newCard(state: GameState, owner: PlayerId, cardId: string, faceUp: boolean): CardInstance {
  let n = 0;
  while (state.cards[`${owner}-${n}`]) n++;
  const card: CardInstance = { uid: `${owner}-${n}`, cardId, owner, faceUp, rested: false, damage: 0, powerModifier: 0 };
  state.cards[card.uid] = card;
  return card;
}

function log(state: GameState, player: PlayerId | null, text: string): void {
  state.log.push({ seq: state.seq, player, text });
  if (state.log.length > MAX_LOG) state.log.splice(0, state.log.length - MAX_LOG);
}

/** Avertissement au joueur (action refusée) : entrée de journal préfixée par ⚠, état inchangé sinon. */
function refuse(state: GameState, player: PlayerId | null, reason: string): GameState {
  log(state, player, `⚠ ${reason}`);
  return state;
}

/** Une carte qui quitte le terrain (ou y arrive) repart à neuf : redressée, sans dégâts ni bonus. */
function resetCard(card: CardInstance): void {
  card.rested = false;
  card.damage = 0;
  card.powerModifier = 0;
  card.playedTurn = undefined;
  card.usedOnce = undefined;
}

function removeFromZones(state: GameState, uid: string): void {
  const at = findCardLocation(state, uid);
  if (at) state.players[at.player].zones[at.zone].splice(at.index, 1);
}

/** Face visible par défaut d'une carte posée dans `zone`. */
function defaultFaceUp(zone: ZoneId, card: CardInstance, fromZone: ZoneId | null): boolean {
  if (HIDDEN_ZONES.includes(zone)) return false;
  // Un Chakra déplacé dans sa zone garde sa face (dépensé ou non).
  if (zone === 'chakra' && fromZone === 'chakra') return card.faceUp;
  return true;
}

/** Défaite : le jeu s'arrête, l'écran de fin s'affiche. */
function lose(state: GameState, loser: PlayerId, reason: string): void {
  if (state.gameOver) return;
  const winner = opponentOf(loser);
  state.gameOver = { winner, reason };
  state.battle = undefined;
  state.chain = [];
  log(state, null, `🏆 ${state.players[winner].name} gagne la partie (${reason})`);
}

/** Pioche ; en mode assisté, piocher dans un deck vide fait perdre (RULES.deckOutLoses). */
function drawCards(state: GameState, player: PlayerId, count: number): number {
  const zones = state.players[player].zones;
  const drawn = zones.deck.splice(0, Math.max(0, count));
  for (const uid of drawn) state.cards[uid].faceUp = false;
  zones.hand.push(...drawn);
  if (drawn.length < count && state.settings.assisted && rulesOf(state).deckOutLoses) {
    lose(state, player, 'deck vide');
  }
  return drawn.length;
}

function setLife(state: GameState, player: PlayerId, value: number): void {
  const p = state.players[player];
  const before = p.life;
  p.life = Math.max(0, Math.round(value));
  if (p.life === before) return;
  log(state, player, `Vie ${before} → ${p.life}`);
  if (p.life === 0 && before > 0) {
    if (state.settings.assisted) lose(state, player, 'Vie du Leader à 0');
    else log(state, null, `la Vie de ${p.name} est à 0`);
  }
}

/** Personnage K.O. (mode assisté) : à la défausse de son propriétaire. */
function knockOut(state: GameState, uid: string): void {
  const card = state.cards[uid];
  if (!card) return;
  removeFromZones(state, uid);
  resetCard(card);
  card.faceUp = true;
  state.players[card.owner].zones.trash.push(uid);
  log(state, card.owner, `${cardName(state, uid)} est mis K.O.`);
}

/** Pose le deck : Leader, Chakra face visible, carte Apparition, deck mélangé, Vie lue sur le Leader. */
function loadDeck(state: GameState, player: PlayerId, leader: string, deck: readonly string[], seed: number): void {
  for (const uid of Object.keys(state.cards)) {
    if (state.cards[uid].owner === player) delete state.cards[uid];
  }
  const rules = rulesOf(state);
  const p = state.players[player];
  p.zones = emptyZones();
  p.normalSummons = undefined;
  p.zones.leader.push(newCard(state, player, leader, true).uid);
  for (let i = 0; i < rules.chakraCount; i++) p.zones.chakra.push(newCard(state, player, CHAKRA_CARD_ID, true).uid);
  p.zones.summon.push(newCard(state, player, SUMMON_CARD_ID, true).uid);
  p.zones.deck = shuffled(deck.map((id) => newCard(state, player, id, false).uid), seed);
  p.life = p.lifeMax = cardDef(leader)?.life ?? rules.defaultLife;
  log(state, player, `pose son deck (${deck.length} cartes) — Leader ${defName(leader)}, ${p.life} Vies`);
}

/**
 * Début du tour de `player` (mode assisté) : Refresh (redresser Leader, Personnages et carte
 * Apparition ; les Chakra ne se retournent pas ; dégâts effacés selon RULES), puis Draw.
 */
function startTurn(state: GameState, player: PlayerId, at?: number): void {
  const rules = rulesOf(state);
  state.turn = { ...state.turn, number: state.turn.number + 1, activePlayer: player, phase: 'refresh', startedAt: at };
  const zones = state.players[player].zones;
  for (const uid of [...zones.leader, ...zones.characters, ...zones.summon]) {
    const card = state.cards[uid];
    card.rested = false;
    if (rules.damageClearsAt === 'refresh' && zones.characters.includes(uid)) card.damage = 0;
  }
  state.turn.phase = 'draw';
  const n = drawCards(state, player, drawCountFor(state, player));
  log(state, player, `commence son tour ${state.turn.number} et pioche ${n} carte(s)`);
  if (!state.gameOver) state.turn.phase = 'main';
}

/** Fin du tour (mode assisté) : les effets « pendant ce tour » tombent. */
function endTurnCleanup(state: GameState): void {
  const rules = rulesOf(state);
  for (const card of Object.values(state.cards)) {
    card.powerModifier = 0;
    if (rules.damageClearsAt === 'endOfTurn') card.damage = 0;
  }
}

/** Les deux joueurs ont décidé de leur mulligan : la partie commence. */
function startIfReady(state: GameState): void {
  const { startingPlayer, mulligan } = state.lobby;
  if (!startingPlayer || !mulligan?.p1 || !mulligan.p2 || state.turn.firstPlayer) return;
  log(state, null, `la partie commence : ${state.players[startingPlayer].name} joue en premier`);
  beginGame(state, startingPlayer);
}

function beginGame(state: GameState, first: PlayerId, at?: number): void {
  state.turn = { number: 0, activePlayer: first, phase: 'main', firstPlayer: first, startedAt: at };
  if (state.settings.assisted) startTurn(state, first, at);
  else state.turn.number = 1;
}

/** Lancer de dés : les deux decks verrouillés sont posés et chacun pioche sa main de départ. */
function rollDice(state: GameState, p1: number, p2: number): GameState {
  const decks = state.lobby?.decks;
  if (!decks?.p1 || !decks.p2 || state.lobby.dice || p1 === p2) return state;
  const rules = rulesOf(state);
  for (const player of PLAYER_IDS) {
    const d = decks[player]!;
    loadDeck(state, player, d.leader, d.deck, d.seed);
    if (d.sleeve) state.players[player].sleeve = d.sleeve;
    drawCards(state, player, rules.handSize);
  }
  const winner: PlayerId = p1 > p2 ? 'p1' : 'p2';
  state.lobby = { ...state.lobby, dice: { p1, p2, first: winner }, mulligan: {} };
  log(state, null, `lancer de dés : ${state.players.p1.name} ${p1}, ${state.players.p2.name} ${p2} — ${state.players[winner].name} choisit qui commence`);
  return state;
}

export function applyAction(previous: GameState, action: GameAction): GameState {
  const state = applyActionCore(previous, action);
  // Une carte en main reste secrète, même après un effet qui l'a montrée.
  for (const p of PLAYER_IDS) {
    for (const uid of state.players[p].zones.hand) state.cards[uid].faceUp = false;
  }
  return state;
}

function applyActionCore(previous: GameState, action: GameAction): GameState {
  const state = cloneData(previous);
  state.seq += 1;
  state.chain ??= [];
  state.settings ??= { assisted: false, turnTimer: 0 };
  if (state.gameOver && !AFTER_GAME_ACTIONS.includes(action.type)) return state;

  if (state.settings.assisted) {
    const refusal = checkAction(state, action);
    if (refusal) return refuse(state, 'player' in action ? action.player : null, refusal);
  }

  switch (action.type) {
    // ---------- Mise en place ----------
    case 'loadDeck':
      loadDeck(state, action.player, action.leader, action.deck, action.seed);
      break;

    case 'setupGame': {
      const n = drawCards(state, action.player, action.handSize ?? rulesOf(state).handSize);
      log(state, action.player, `pioche sa main de départ (${n} cartes)`);
      // Partie solo (sans dés) : elle commence dès la première main piochée.
      if (!state.lobby?.dice && state.turn.phase === 'setup') beginGame(state, state.turn.activePlayer);
      break;
    }

    case 'lockDeck':
      state.lobby ??= { decks: {} };
      if (state.lobby.dice || state.lobby.decks[action.player]) break; // Verrouillage définitif.
      state.lobby.decks[action.player] = action.locked;
      log(state, action.player, 'a verrouillé son deck');
      break;

    case 'rollDice':
      return rollDice(state, action.p1, action.p2);

    case 'chooseFirst': {
      const lobby = state.lobby;
      if (!lobby?.dice || lobby.startingPlayer || action.player !== lobby.dice.first) break;
      lobby.startingPlayer = action.first;
      log(state, action.player, action.first === action.player ? 'choisit de commencer' : `laisse ${state.players[action.first].name} commencer`);
      // Joueurs sans droit au mulligan (par défaut : le premier joueur) : main gardée d'office.
      for (const p of PLAYER_IDS) {
        if (!mayMulligan(state, p)) lobby.mulligan = { ...lobby.mulligan, [p]: 'kept' };
      }
      startIfReady(state);
      break;
    }

    case 'mulligan': {
      const lobby = state.lobby;
      if (!lobby?.dice || !lobby.startingPlayer || lobby.mulligan?.[action.player]) break; // Une seule décision.
      if (action.redraw && !mayMulligan(state, action.player)) return refuse(state, action.player, 'seul le second joueur peut faire un mulligan');
      const zones = state.players[action.player].zones;
      if (action.redraw) {
        const handSize = zones.hand.length;
        zones.deck = shuffled([...zones.deck, ...zones.hand], action.seed);
        zones.hand = [];
        drawCards(state, action.player, handSize);
      }
      lobby.mulligan = { ...lobby.mulligan, [action.player]: action.redraw ? 'redrawn' : 'kept' };
      log(state, action.player, action.redraw ? 'fait un mulligan (nouvelle main)' : 'garde sa main');
      startIfReady(state);
      break;
    }

    // ---------- Gestes libres ----------
    case 'draw': {
      const n = drawCards(state, action.player, action.count);
      log(state, action.player, `pioche ${n} carte(s)`);
      break;
    }

    case 'mill': {
      const zones = state.players[action.player].zones;
      const milled = zones.deck.splice(0, Math.max(0, action.count));
      for (const uid of milled) state.cards[uid].faceUp = true;
      zones.trash.push(...milled);
      log(state, action.player, `défausse ${milled.length} carte(s) du dessus de son deck`);
      break;
    }

    case 'shuffle': {
      const { player, zone } = action.zone;
      const zones = state.players[player].zones;
      zones[zone] = shuffled(zones[zone], action.seed);
      log(state, player, `mélange : ${ZONE_NAMES[zone]}`);
      break;
    }

    case 'moveCard': {
      const card = state.cards[action.uid];
      const from = findCardLocation(state, action.uid);
      if (!card || !from) break;
      state.players[from.player].zones[from.zone].splice(from.index, 1);
      const target = state.players[action.to.player].zones[action.to.zone];
      const index = action.index ?? target.length;
      target.splice(Math.max(0, Math.min(index, target.length)), 0, card.uid);
      if (from.zone !== action.to.zone) {
        resetCard(card);
        if (action.to.zone === 'characters') card.playedTurn = state.turn.number;
      }
      card.faceUp = action.faceUp ?? defaultFaceUp(action.to.zone, card, from.zone);
      if (from.zone !== action.to.zone || from.player !== action.to.player) {
        const shown = card.faceUp && !HIDDEN_ZONES.includes(action.to.zone) ? ` (${cardName(state, card.uid)})` : '';
        log(state, from.player, `déplace une carte : ${ZONE_NAMES[from.zone]} → ${ZONE_NAMES[action.to.zone]}${shown}`);
      }
      break;
    }

    case 'setRested': {
      const card = state.cards[action.uid];
      if (card) card.rested = action.rested;
      break;
    }

    case 'flip': {
      const card = state.cards[action.uid];
      if (card) card.faceUp = !card.faceUp;
      break;
    }

    case 'flipChakra': {
      const p = state.players[action.player];
      const candidates = p.zones.chakra.filter((uid) => state.cards[uid].faceUp !== action.faceUp);
      const flipped = candidates.slice(0, Math.max(0, action.count));
      for (const uid of flipped) state.cards[uid].faceUp = action.faceUp;
      log(state, action.player, action.faceUp ? `récupère ${flipped.length} Chakra` : `dépense ${flipped.length} Chakra`);
      break;
    }

    case 'changeLife':
      setLife(state, action.player, state.players[action.player].life + action.delta);
      break;

    case 'setLife':
      setLife(state, action.player, action.value);
      break;

    case 'setDamage': {
      const card = state.cards[action.uid];
      if (!card) break;
      card.damage = Math.max(0, Math.round(action.value));
      const hp = cardDef(card.cardId)?.hp;
      const onField = state.players[card.owner].zones.characters.includes(card.uid);
      if (state.settings.assisted && onField && hp !== undefined && card.damage >= hp) knockOut(state, card.uid);
      break;
    }

    case 'setPowerModifier': {
      const card = state.cards[action.uid];
      if (card) card.powerModifier = Math.round(action.value);
      break;
    }

    case 'readyAll': {
      const zones = state.players[action.player].zones;
      for (const uid of [...zones.leader, ...zones.characters, ...zones.summon]) state.cards[uid].rested = false;
      log(state, action.player, 'redresse ses cartes');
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

    case 'sortHand': {
      const hand = state.players[action.player].zones.hand;
      const rank = (uid: string) => (cardDef(state.cards[uid].cardId)?.type === 'EX Character' ? 1 : 0);
      hand.sort((a, b) => rank(a) - rank(b) || state.cards[a].cardId.localeCompare(state.cards[b].cardId));
      break;
    }

    // ---------- Gestes de jeu ----------
    case 'normalSummon': {
      const { player, uid } = action;
      const p = state.players[player];
      const card = state.cards[uid];
      if (!card || !p.zones.hand.includes(uid)) break;
      removeFromZones(state, uid);
      resetCard(card);
      card.faceUp = true;
      card.playedTurn = state.turn.number;
      p.zones.characters.push(uid);
      const summonCard = state.cards[p.zones.summon[0] ?? ''];
      if (summonCard) summonCard.rested = true;
      const done = p.normalSummons?.turn === state.turn.number ? p.normalSummons.count : 0;
      p.normalSummons = { turn: state.turn.number, count: done + 1 };
      log(state, player, `fait apparaître ${cardName(state, uid)}`);
      break;
    }

    case 'setSupport': {
      const { player, uid } = action;
      const p = state.players[player];
      const card = state.cards[uid];
      if (!card || !p.zones.hand.includes(uid)) break;
      removeFromZones(state, uid);
      resetCard(card);
      card.faceUp = false;
      p.zones.support.push(uid);
      log(state, player, 'pose une carte face cachée en Support Area');
      break;
    }

    case 'recovery': {
      const p = state.players[action.player];
      const leader = state.cards[p.zones.leader[0] ?? ''];
      if (leader) leader.rested = true;
      for (const uid of p.zones.chakra) state.cards[uid].faceUp = true;
      log(state, action.player, '[Recovery] : incline son Leader et retourne tous ses Chakra face visible');
      break;
    }

    case 'endTurn': {
      const next = opponentOf(action.player);
      log(state, action.player, 'termine son tour');
      if (!state.settings.assisted) {
        state.turn = { ...state.turn, number: state.turn.number + 1, activePlayer: next, phase: 'main', startedAt: action.at };
        break;
      }
      state.turn.phase = 'end';
      endTurnCleanup(state);
      startTurn(state, next, action.at);
      break;
    }

    // ---------- Table ----------
    case 'setSettings': {
      const wasAssisted = state.settings.assisted;
      state.settings = { ...state.settings, ...action.settings };
      if (action.settings.rules) state.settings.rules = { ...previous.settings?.rules, ...action.settings.rules };
      if (action.settings.assisted !== undefined && action.settings.assisted !== wasAssisted) {
        log(state, null, action.settings.assisted ? 'mode assisté activé (règles automatiques)' : 'mode bac à sable activé (règles à la main)');
      }
      break;
    }

    case 'setName': {
      const name = action.name.trim().slice(0, 24);
      if (name) state.players[action.player].name = name;
      break;
    }

    case 'setSleeve':
      // Image personnelle (URL data:) : taille bornée, sinon ignorée.
      if (typeof action.sleeve === 'string' && action.sleeve.length <= 80_000) state.players[action.player].sleeve = action.sleeve;
      break;

    case 'setMat':
      state.players[action.player].mat = action.matId.slice(0, 40);
      break;

    case 'ping':
      if (state.cards[action.uid]) state.ping = { by: action.player, uid: action.uid, at: action.at };
      break;

    case 'concede':
      lose(state, action.player, 'abandon');
      break;

    case 'chat': {
      const emote = action.emote ? findEmote(action.emote) : undefined;
      const text = emote ? `${emote.icon} ${emote.text}` : action.text.trim().slice(0, 300);
      if (!text) break;
      const chat = state.chat ?? [];
      // Anti-abus : les emotes d'un même joueur sont espacées.
      if (emote && chat.some((m) => m.player === action.player && m.emote && Math.abs(action.at - m.at) < EMOTE_COOLDOWN)) break;
      chat.push({ id: (chat[chat.length - 1]?.id ?? 0) + 1, player: action.player, text, at: action.at, ...(emote && { emote: emote.id }) });
      state.chat = chat.slice(-100);
      break;
    }

    case 'requestUndo': {
      const scope = action.scope ?? 'last';
      state.undoRequest = { by: action.player, scope };
      log(state, action.player, "demande d'annuler la dernière action");
      break;
    }

    case 'answerUndo':
      // L'annulation acceptée est appliquée avec l'historique (game/history.ts).
      if (state.undoRequest && state.undoRequest.by !== action.player && !action.accept) log(state, action.player, "refuse l'annulation");
      state.undoRequest = undefined;
      break;
  }
  return state;
}

// Utilitaires réexportés pour l'interface et les tests.
export { notStarted } from '../rules';
