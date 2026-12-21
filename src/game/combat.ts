// Combat et chaîne de Soutiens (docs/REGLES.md, sections 5 et 6).
//
// Attaque : 1) déclaration (l'attaquant s'incline), 2) [When Attacking], 3) fenêtre de riposte du
// défenseur (`state.window`, kind 'attack'), 4) dégâts. Chaque Soutien activé s'ajoute à la chaîne
// et ouvre une fenêtre de réponse à l'autre joueur (kind 'support'). Quand le joueur qui a la
// fenêtre passe, la chaîne se résout du dernier au premier (LIFO) ; pendant une attaque, le
// défenseur retrouve ensuite la main pour une autre riposte, ou passe et les dégâts tombent.
//
// La fenêtre ne s'ouvre que si le joueur concerné *pourrait* répondre d'après ce que l'adversaire
// voit déjà (carte face cachée en Support Area, ou main non vide pendant son tour) : l'ouverture
// ne trahit donc rien de sa main ni de ses Soutiens.

import { cardDef } from './catalog';
import { cardRules, fireTrigger, runOps, summonCharacter } from './effects';
import { addDamage, log, moveTo, payChakra, setLife } from './ops';
import { cardName, currentDmg, currentPower, findCardLocation, opponentOf } from './queries';
import { resolveRules } from '../rules/config';
import type { GameState, PlayerId } from './types';

/** Ce joueur pourrait-il répondre (vu de l'adversaire) ? */
function mightRespond(state: GameState, player: PlayerId): boolean {
  const zones = state.players[player].zones;
  if (zones.support.some((uid) => !state.cards[uid].faceUp)) return true;
  const fromHand = resolveRules(state.settings.rules).supportFromHand;
  const handOk = !fromHand.ownTurnOnly || state.turn.activePlayer === player;
  return handOk && fromHand.timings.includes('quick') && zones.hand.length > 0;
}

export function declareAttack(state: GameState, player: PlayerId, attacker: string, target: string): void {
  const card = state.cards[attacker];
  if (!card) return;
  card.rested = true;
  state.battle = { player, attacker, target, step: 'declared' };
  state.lastAttack = { attacker, target, seq: state.seq };
  log(state, player, `${cardName(state, attacker)} attaque ${cardName(state, target)}`);
  state.battle.step = 'triggers';
  fireTrigger(state, attacker, 'whenAttacking');
  continueBattle(state);
}

/** L'attaque tient-elle encore (attaquant et cible en place, pas d'interruption) ? */
function battleHolds(state: GameState): boolean {
  const b = state.battle;
  if (!b || b.interrupted) return false;
  const at = findCardLocation(state, b.attacker);
  const tg = findCardLocation(state, b.target);
  const onBoard = (l: typeof at) => !!l && (l.zone === 'leader' || l.zone === 'characters');
  return onBoard(at) && onBoard(tg) && at!.player === b.player && tg!.player !== b.player;
}

/**
 * Suite d'une attaque après ses effets déclenchés ou une chaîne : fenêtre de riposte du défenseur,
 * ou dégâts. Attend tant qu'un choix est en attente (ex. [On Summon] d'une carte révélée).
 */
export function continueBattle(state: GameState): void {
  const b = state.battle;
  if (!b || state.gameOver || state.chain.length || state.pending?.length) return;
  if (!battleHolds(state)) {
    log(state, null, b.interrupted ? 'attaque interrompue' : "l'attaque n'a plus de cible : sans effet");
    state.battle = undefined;
    state.window = undefined;
    return;
  }
  const defender = opponentOf(b.player);
  if (state.players[defender].zones.support.some((uid) => !state.cards[uid].faceUp)) {
    b.step = 'supports';
    state.window = { player: defender, kind: 'attack' };
  } else {
    dealDamage(state);
  }
}

function dealDamage(state: GameState): void {
  const b = state.battle;
  state.window = undefined;
  if (!b) return;
  b.step = 'damage';
  const tg = findCardLocation(state, b.target);
  if (tg?.zone === 'leader') {
    const dmg = currentDmg(state, b.attacker);
    log(state, b.player, `${cardName(state, b.attacker)} inflige ${dmg} dégât(s) au Leader adverse`);
    setLife(state, tg.player, state.players[tg.player].life - dmg);
  } else if (tg) {
    const pow = currentPower(state, b.attacker);
    log(state, b.player, `${cardName(state, b.attacker)} inflige ${pow} dégâts à ${cardName(state, b.target)}`);
    addDamage(state, b.target, pow);
  }
  state.battle = undefined;
}

export function activateSupport(state: GameState, player: PlayerId, uid: string, targets: string[] = []): void {
  const card = state.cards[uid];
  const def = cardDef(card?.cardId ?? '');
  const at = findCardLocation(state, uid);
  if (!card || !def?.support || !at) return;
  const effect = cardRules(card.cardId).support;
  payChakra(state, player, def.supportCost ?? 0);
  // La carte révélée reste visible en Support Area le temps de la chaîne.
  if (at.zone !== 'support') moveTo(state, uid, 'support', true);
  card.faceUp = true;
  const respondsTo = state.chain.length ? state.chain.length - 1 : undefined;
  state.chain.push({ player, uid, from: at.zone === 'hand' ? 'hand' : 'support', targets: [...targets], respondsTo });
  const chosen = targets.length ? ` (cible : ${targets.map((t) => cardName(state, t)).join(', ')})` : '';
  log(state, player, `active [SUPPORT] ${def.support.name} de ${def.name} (${def.supportCost ?? 0} Chakra)${chosen}`);
  if (!effect) log(state, player, 'effet inconnu : à appliquer à la main');
  const other = opponentOf(player);
  if (mightRespond(state, other)) state.window = { player: other, kind: 'support' };
  else resolveChain(state);
}

export function passResponse(state: GameState, player: PlayerId): void {
  const w = state.window;
  if (!w || w.player !== player) return;
  state.window = undefined;
  log(state, player, 'ne répond pas');
  if (state.chain.length) resolveChain(state);
  else if (w.kind === 'attack') dealDamage(state);
}

/** Résout toute la chaîne, du dernier Soutien au premier, puis reprend l'attaque éventuelle. */
export function resolveChain(state: GameState): void {
  state.window = undefined;
  while (state.chain.length && !state.gameOver) {
    const link = state.chain[state.chain.length - 1];
    const card = state.cards[link.uid];
    if (!card) {
      state.chain.pop();
      continue;
    }
    const name = cardDef(card.cardId)?.support?.name ?? cardName(state, link.uid);
    if (link.negated) {
      log(state, link.player, `${name} est annulé`);
    } else {
      log(state, link.player, `résolution : ${name}`);
      const effect = cardRules(card.cardId).support;
      if (effect) runOps(state, effect.ops, { player: link.player, source: link.uid, chosen: link.targets ?? [], fromSupport: true, link });
    }
    state.chain.pop();
    // Pas apparue (« Summon this card ») : la carte part à la défausse.
    const where = findCardLocation(state, link.uid);
    if (where?.zone === 'support' || where?.zone === 'hand') moveTo(state, link.uid, 'trash', true);
  }
  if (state.battle) continueBattle(state);
}

/** Capacité [Activate: Main] : coût, [Once Per Turn], cibles, effet. */
export function activateAbility(state: GameState, player: PlayerId, uid: string, targets: string[] = []): void {
  const card = state.cards[uid];
  if (!card) return;
  const ability = cardRules(card.cardId).abilities.find((a) => a.trigger === 'activateMain');
  if (!ability) return;
  if (ability.cost) payChakra(state, player, ability.cost);
  if (ability.once) card.usedOnce = { ...card.usedOnce, activateMain: state.turn.number };
  log(state, player, `[Activate: Main] ${cardName(state, uid)}${ability.cost ? ` (${ability.cost} Chakra)` : ''}`);
  runOps(state, ability.ops, { player, source: uid, chosen: targets, fromSupport: false });
}

/** Apparition d'un Personnage EX : les sacrifices vont à la défausse, puis il apparaît. */
export function summonEx(state: GameState, player: PlayerId, uid: string, sacrifices: string[]): void {
  for (const s of sacrifices) {
    if (state.players[player].zones.characters.includes(s)) moveTo(state, s, 'trash', true);
  }
  if (sacrifices.length) log(state, player, `envoie ${sacrifices.length} Personnage(s) à la défausse`);
  summonCharacter(state, uid);
}
