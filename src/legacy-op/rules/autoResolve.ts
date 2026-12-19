// Ce que l'assistant d'effets fait sans le joueur : les étapes obligatoires qui ne laissent aucun
// choix, puis la fermeture de l'effet. Module pur ; dans le doute, rien (la fenêtre reste).
// Tout ce qui est facultatif (« up to », « you may », coûts) est demandé, sauf le coût sans choix
// d'une capacité [Activate: Main].

import { getCard } from '../../cards/cardData';
import type { EffectOp } from '../game/actions';
import type { GameState, Pending } from '../game/types';
import { liveStep, parseChoice, parseEffect, parseRevealFromHand, parseRevealTop, timingRestriction, type EffectStep } from './cardRules';
import { checkCondition } from './passives';
import { effectParts, stepBlock, stepChoices, type StepChoices } from './stepChoices';

type Effect = Extract<Pending, { kind: 'effect' }>;

export type AutoMove =
  /** Étape obligatoire sans choix : appliquée telle quelle. */
  | { type: 'apply'; index: number; step: EffectStep; ops: EffectOp[] }
  /** Étape obligatoire impossible, suivie d'autres étapes : passée. */
  | { type: 'skip'; index: number }
  /** `done` : tout est fait ; `noTarget` / `cost` / `condition` : rien ne peut se faire.
   *  `shows` : une carte révélée est à l'écran, la fermeture attend qu'on l'ait vue. */
  | { type: 'finish'; reason: 'done' | 'noTarget' | 'cost' | 'condition'; shows?: boolean };

/** Étapes qui s'appliquent d'un bouton, sans rien choisir. */
const BUTTONS: ReadonlySet<EffectStep['kind']> = new Set([
  'returnDon', 'draw', 'addDon', 'millSelf', 'restOpponentDon', 'trashSelf', 'restOwn', 'setActive', 'powerOwn', 'powerOpponent',
  'status', 'costMod', 'basePower', 'keywordOwn', 'giveDon', 'playSelf', 'selfToHand', 'life', 'noPlayCharacters', 'selfBan',
  'noBlocker', 'delayed', 'shuffleDeck', 'extraTurn', 'winGame', 'negateOnPlay', 'restDonNext', 'koShield', 'lifeFaceDown',
  'handRedraw', 'opponentHandToDeck', 'opponentHand', 'opponentReturns', 'trashFaceUpLife', 'discount', 'revealTop',
  'revealOpponentHand', 'koOpponent', 'restOpponent', 'noRefreshOpponent', 'bounceOpponent', 'bottomDeck', 'trashCharacter',
  'onTargets', 'weakenLeader', 'oppLifeToBottom', 'opponentTrashToDeck', 'bottomOwn',
]);

/** Étapes à cartes qui sont imposées quand il n'y en a pas plus que le nombre demandé. */
const FORCED_PICKS: ReadonlySet<EffectStep['kind']> = new Set([
  'trashFromHand', 'handToDeck', 'trashCharacter', 'koOwn', 'powerOwn', 'powerOpponent', 'keywordOwn', 'status', 'setActive',
  'restOwn', 'bottomDeck', 'koOpponent', 'restOpponent', 'bounceOpponent', 'onTargets', 'costMod', 'giveDon',
]);

/** Coûts qui se paient d'un bouton : cette carte, des DON!! actives, le dessus du deck. */
const SELF_COSTS: ReadonlySet<EffectStep['kind']> = new Set(['restOwn', 'trashSelf', 'restDon', 'weakenLeader', 'millSelf', 'bottomDeck']);

/** Après ces étapes (une main entière, un coup d'œil), la fenêtre reste ouverte jusqu'au clic. */
const KEEPS_OPEN: ReadonlySet<EffectStep['kind']> = new Set(['revealHand', 'revealOpponentHand', 'peekOpponentDeck']);

const SEED = 1;

/** Une sélection permet-elle au moins un coup ? (Essai glouton, depuis chaque carte proposée.) */
function feasible(choose: (picked: string[]) => StepChoices): boolean {
  const first = choose([]);
  if (first.moves.some((m) => m.enabled)) return true;
  if (first.max <= 0) return false;
  return first.pool.some((start) => {
    const picked: string[] = [];
    for (const uid of [start, ...first.pool.filter((u) => u !== start)]) {
      if (picked.length >= first.max) break;
      if (!choose(picked).canPick(uid)) continue;
      picked.push(uid);
      if (choose(picked).moves.some((m) => m.enabled)) return true;
    }
    return false;
  });
}

/**
 * Le prochain geste automatique sur l'effet en tête de file, ou null : au joueur de jouer.
 * `skipped` : les étapes qu'il a passées.
 */
export function autoMove(state: GameState, effect: Effect, skipped: readonly number[] = []): AutoMove | null {
  if (!state.settings?.assisted || state.gameOver || state.undoRequest || state.pending[0] !== effect) return null;
  // Le joueur résout à la main (carte déplacée, outil « Piocher »…) : on le laisse faire.
  if (effect.byHand) return null;
  const card = state.cards[effect.uid];
  if (!card) return null;
  const restriction = timingRestriction(getCard(card.cardId), effect.timing);
  const ownersTurn = state.turn.activePlayer === effect.player;
  if ((restriction === 'yourTurn' && !ownersTurn) || (restriction === 'opponentsTurn' && ownersTurn)) return null;

  const { text, steps, costSteps, lead } = effectParts(state, effect);
  if (!steps.length) return null;
  const choice = parseChoice(text);
  const done = effect.done ?? [];
  const me = effect.player;
  const counts = { trashed: effect.trashed, ko: effect.ko, placed: effect.placed, rested: effect.restedDon };
  const live = (step: EffectStep) => liveStep(step, state, me, counts);
  const choicesOf = (step: EffectStep) => (picked: string[]) => stepChoices(state, me, effect.uid, step, { picked, seed: SEED, cost: 0 });
  /** Condition de l'étape : false seulement quand elle est comprise et remplie. */
  const unsure = (step: EffectStep) => {
    const cond = done.length && (step.cond ?? lead) === lead ? undefined : step.cond ?? lead;
    return !!cond && checkCondition(cond, state, card) !== true;
  };

  // « If … » de tout l'effet, comprise et fausse : rien ne se résoudra, coût compris.
  if (!done.length && lead && checkCondition(lead, state, card) === false) return { type: 'finish', reason: 'condition' };

  // Coût d'abord : demandé (sauf capacité activée, sans rien à choisir) ; l'effet se ferme s'il ne
  // peut pas être payé.
  const restedToPay = effect.timing === "On Your Opponent's Attack" && card.rested;
  const unpaid = steps.filter(
    ({ index, step }) => index < costSteps && !done.includes(index) && !(step.kind === 'restOwn' && step.self && restedToPay),
  );
  if (unpaid.length) {
    if (done.length || unpaid.some(({ step }) => unsure(step))) return null;
    if (unpaid.some(({ step }) => !feasible(choicesOf(live(step))))) return { type: 'finish', reason: 'cost' };
    // [Activate: Main] : le joueur vient de choisir d'activer. Un coût sans rien à choisir se paie
    // seul, à condition que tout le reste du coût soit dans ce cas (pas de paiement à moitié).
    if (effect.timing !== 'Activate: Main') return null;
    const payments = unpaid.map(({ index, step: raw }) => {
      const step = live(raw);
      const { max, moves } = choicesOf(step)([]);
      const fixed = SELF_COSTS.has(step.kind) && !('upTo' in step && step.upTo) && max <= 0 && moves.length === 1 && moves[0].enabled;
      return fixed ? { type: 'apply' as const, index, step, ops: moves[0].ops } : null;
    });
    return payments.every(Boolean) ? payments[0] : null;
  }
  // Option pas encore choisie, ou option / suite que l'assistant ne lit pas.
  if (choice) {
    if (effect.choice === undefined) return null;
    if (!parseEffect(choice.options[effect.choice] ?? '').length) return null;
    if (choice.after && !parseEffect(choice.after.replace(/^Then,\s*/i, '')).length) return null;
  }

  // « If you do » : une étape passée commande peut-être la suite.
  const dependent = skipped.length > 0 && /\bif you (?:do|have done so)\b/i.test(text);
  const todo = steps.filter(({ index }) => index >= costSteps && !done.includes(index) && !skipped.includes(index));
  const open = todo.filter(({ index }) => stepBlock(state, effect, index, skipped) !== 'condition');
  const finished: AutoMove = { type: 'finish', reason: 'done', shows: !!effect.revealed?.length };
  if (!open.length) {
    // Rien de fait et rien de permis : la condition d'une seule phrase est fausse, mais le reste
    // du texte se résout peut-être à la main.
    if (!done.length) return null;
    // Seul le coût est reconnu : la suite se résout à la main.
    if (!steps.some((s) => s.index >= costSteps)) return null;
    if (steps.some((s) => done.includes(s.index) && KEEPS_OPEN.has(s.step.kind))) return null;
    // Un outil « Révéler » reste peut-être à utiliser.
    if (parseRevealFromHand(text) || (parseRevealTop(text) && !steps.some((s) => s.step.kind === 'revealTop'))) return null;
    return finished;
  }

  const { index, step: raw } = open[0];
  if (raw.optional || raw.either || dependent || unsure(raw) || stepBlock(state, effect, index, skipped) !== null) return null;
  const step = live(raw);
  if (('upTo' in step && step.upTo) || (step.kind === 'trashFromHand' && (step.orDon || step.orField))) return null;
  if ((step.kind === 'addDon' && step.opponent) || (step.kind === 'opponentHand' && step.optional)) return null;
  if ((step.kind === 'giveDon' || step.kind === 'handToDeck' || step.kind === 'bottomDeck') && step.cost) return null;

  const choose = choicesOf(step);
  const none = choose([]);
  /** Obligatoire mais impossible : on passe à la suite, ou on ferme l'effet. */
  const impossible = (): AutoMove | null => {
    if (open.length > 1) return { type: 'skip', index };
    if (done.length) return finished;
    return { type: 'finish', reason: 'noTarget' };
  };
  // Un compte tombé à zéro (« draw until you have 3 cards ») : rien à faire.
  if ('count' in step && step.count === 0) return impossible();

  if (none.max <= 0) {
    if (!BUTTONS.has(step.kind) || none.moves.length !== 1) return null;
    return none.moves[0].enabled ? { type: 'apply', index, step, ops: none.moves[0].ops } : impossible();
  }
  if (!FORCED_PICKS.has(step.kind)) return null;
  if (!none.pool.length) return impossible();
  // Plus de cartes que demandé : un choix à faire.
  if (none.pool.length > none.max) return null;
  // L'ordre des cartes placées sur ou sous le deck est un choix.
  if (step.kind === 'handToDeck' && (none.pool.length > 1 || step.where === 'topOrBottom')) return null;
  const picked: string[] = [];
  for (const uid of none.pool) if (choose(picked).canPick(uid)) picked.push(uid);
  if (picked.length !== none.pool.length) return null;
  const moves = choose(picked).moves;
  if (moves.length !== 1 || !moves[0].enabled) return null;
  return { type: 'apply', index, step, ops: moves[0].ops };
}
