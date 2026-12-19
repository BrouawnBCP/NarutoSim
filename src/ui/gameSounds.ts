// Quel son pour quelle action : déduit du passage d'un état au suivant, donc identique chez les deux
// joueurs (l'invité ne reçoit que les états). Les sons de « C'est à toi » sont dans attention.ts.

import { getCard } from '../cards/cardData';
import type { GameState, PlayerId, ZoneId } from '../legacy-op/game/types';
import * as sfx from './sfx';

const SOUNDS = {
  victory: () => sfx.sfxGameOver(true),
  defeat: () => sfx.sfxGameOver(false),
  damage: sfx.sfxDamage,
  trigger: sfx.sfxTrigger,
  attack: sfx.sfxAttack,
  block: sfx.sfxBlock,
  counter: sfx.sfxCounter,
  ko: sfx.sfxKo,
  battleWon: () => sfx.sfxBattleEnd(true),
  battleLost: () => sfx.sfxBattleEnd(false),
  bounce: sfx.sfxBounce,
  play: sfx.sfxPlayCard,
  event: sfx.sfxEvent,
  discard: sfx.sfxDiscard,
  don: sfx.sfxDon,
  draw: sfx.sfxDraw,
};

export type SoundName = keyof typeof SOUNDS;

const PLAYERS: PlayerId[] = ['p1', 'p2'];
const FIELD: ZoneId[] = ['characters', 'stage'];

/** Sons d'une action, du plus important au moins important (deux au plus, pour rester lisible). */
export function soundsFor(prev: GameState, next: GameState, me: PlayerId): SoundName[] {
  // Rien sur un état remplacé d'un bloc (nouvelle partie, arrivée dans la salle) ni sur une annulation.
  if (next.seq <= prev.seq || next.seq - prev.seq > 5) return [];
  if (next.log.some((e) => e.seq === next.seq && e.text.startsWith('↶'))) return [];
  if (next.gameOver && !prev.gameOver) return [next.gameOver.winner === me ? 'victory' : 'defeat'];

  /** Une carte est passée d'une des zones `from` à une des zones `to` (chez l'un des joueurs). */
  const moved = (from: ZoneId[], to: ZoneId[], test: (uid: string) => boolean = () => true) =>
    PLAYERS.some((p) => {
      const before = from.flatMap((z) => prev.players[p].zones[z]);
      return to.some((z) => next.players[p].zones[z].some((uid) => before.includes(uid) && test(uid)));
    });
  const attached = (s: GameState) => Object.values(s.cards).reduce((n, c) => n + (c.attachedDon?.length ?? 0), 0);

  const found: SoundName[] = [];
  const damage = PLAYERS.some((p) => next.players[p].zones.life.length < prev.players[p].zones.life.length);
  if (damage) found.push('damage');

  const pending = next.pending[0];
  const before = prev.pending[0];
  if (pending?.kind === 'trigger' && !(before?.kind === 'trigger' && before.uid === pending.uid)) found.push('trigger');

  const battle = next.battle;
  if (battle && battle.attacker !== prev.battle?.attacker) found.push('attack');
  if (battle?.blocker && !prev.battle?.blocker) found.push('block');

  // Pendant un combat, une carte défaussée de la main du défenseur est un Contre.
  const countered =
    !!prev.battle &&
    (moved(['hand'], ['trash'], (uid) => next.cards[uid]?.owner === prev.cards[prev.battle!.target]?.owner) ||
      (battle?.defenseBonus ?? 0) > prev.battle.defenseBonus);
  if (countered) found.push('counter');

  const ko = moved(['characters'], ['trash']);
  if (ko) found.push('ko');

  const lb = next.lastBattle;
  if (lb && lb.seq !== prev.lastBattle?.seq && !damage && !ko) {
    found.push(next.cards[lb.attackerWins ? lb.attacker : lb.target]?.owner === me ? 'battleWon' : 'battleLost');
  }

  if (moved(FIELD, ['hand', 'deck'])) found.push('bounce');
  if (PLAYERS.some((p) => FIELD.some((z) => next.players[p].zones[z].some((uid) => !FIELD.some((f) => prev.players[p].zones[f].includes(uid)))))) {
    found.push('play');
  }
  if (!countered) {
    const isEvent = (uid: string) => getCard(next.cards[uid]?.cardId ?? '')?.category === 'event';
    if (moved(['hand'], ['trash'], isEvent)) found.push('event');
    else if (moved(['hand'], ['trash'])) found.push('discard');
  }
  // Au changement de tour, la pioche et les DON!! sont couvertes par le son « à toi ».
  if (next.turn.number === prev.turn.number && next.turn.activePlayer === prev.turn.activePlayer) {
    if (attached(next) > attached(prev)) found.push('don');
    if (moved(['deck'], ['hand'])) found.push('draw');
  }

  return found.slice(0, 2);
}

/** Joue les sons d'une action, l'un après l'autre. */
export function playStateSounds(prev: GameState, next: GameState, me: PlayerId): void {
  soundsFor(prev, next, me).forEach((name, i) => {
    if (i === 0) SOUNDS[name]();
    else window.setTimeout(SOUNDS[name], 420 * i);
  });
}
