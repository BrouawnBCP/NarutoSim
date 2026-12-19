// IA adverse, niveau Difficile : elle essaie les coups possibles dans des parties imaginées (voir
// ./imagine.ts), laisse sa conduite sans simulation (./hardPolicy.ts) jouer la suite pour les deux camps
// (son tour puis la réponse adverse), estime la position atteinte (./evaluate.ts) et garde le meilleur
// coup. Elle ne s'écarte du choix de cette conduite que si un autre coup fait nettement mieux dans les
// mêmes parties imaginées.
// Tout part des parties imaginées : la décision ne dépend jamais des vraies cartes cachées.

import { getCard } from '../cards/cardData';
import type { GameAction } from '../legacy-op/game/actions';
import { sameData } from '../game/clone';
import { applyAction, availableBlockers, canAttack, canBeAttacked } from '../legacy-op/game/reducer';
import type { GameState, PlayerId } from '../legacy-op/game/types';
import { counterValue, currentPower, handCostReduction } from '../legacy-op/rules/cardRules';
import { accepted, activations, attackReactions, effectActions, keepForLater, mainEvent, worthPlayingStage } from './effects';
import { winChance } from './evaluate';
import { hardCandidates, hardDefense } from './hardPolicy';
import { imagine, randomFrom } from './imagine';
import { canFinish, cheapestCounters, counterReserve, myCounters, neededCounter } from './medium';
import { activePlan, withPlan } from './planContext';
import { planFor } from './plans';

export const HARD_SETTINGS = {
  /** Parties déroulées par décision, au plus. */
  rollouts: 160,
  /** Temps de réflexion au-delà duquel elle tranche avec ce qu'elle a (ms). */
  maxMs: 1500,
  /** Coups essayés au plus. */
  candidates: 24,
  /** Tours simulés : jusqu'au début du tour numéro « actuel + horizon ». */
  horizon: 2,
  /** Pour s'écarter du choix de référence : écart moyen d'au moins `z` erreurs types, et `margin`. */
  z: 1,
  margin: 0.01,
};

export type HardSettings = typeof HARD_SETTINGS;

const opponentOf = (p: PlayerId): PlayerId => (p === 'p1' ? 'p2' : 'p1');

/** Un coup : une action, ou plusieurs qui vont ensemble (donner des DON!! puis attaquer). */
type Plan = GameAction[];

/** L'état suivant, ou null si le moteur refuse l'action ou qu'elle ne change rien. */
function tryApply(state: GameState, action: GameAction): GameState | null {
  const next = applyAction(state, action);
  if (next.log.some((entry) => entry.seq === next.seq && entry.text.startsWith('⚠'))) return null;
  if (sameData({ ...next, seq: state.seq, log: state.log }, state)) return null;
  // Le journal ne sert à rien dans une simulation, et le copier coûte.
  next.log = [];
  return next;
}

/** La suite jouée sans simulation (./hardPolicy.ts), pour celui qui doit agir. */
function policyStep(state: GameState): GameState | null {
  const actor: PlayerId =
    state.pending[0]?.player ?? (state.battle ? state.cards[state.battle.target].owner : state.turn.activePlayer);
  for (const player of [actor, opponentOf(actor)]) {
    for (const action of hardCandidates(state, player)) {
      const next = tryApply(state, action);
      if (next) return next;
    }
  }
  return null;
}

/** Chances de gagner après ce coup, dans cette partie imaginée ; null si le coup y est impossible. */
function playOut(world: GameState, plan: Plan, me: PlayerId, horizon: number): number | null {
  let state = tryApply(world, plan[0]);
  if (!state) return null;
  const stop = world.turn.number + horizon;
  let at = 1;
  for (let i = 0; i < 220 && !state.gameOver; i++) {
    if (at < plan.length && !state.pending.length) {
      const next: GameState | null = tryApply(state, plan[at++]);
      if (next) state = next;
      continue;
    }
    if (state.turn.number >= stop && !state.pending.length && !state.battle) break;
    const next = policyStep(state);
    if (!next) break;
    state = next;
  }
  // Gagner tôt vaut un peu mieux ; perdre tard aussi.
  if (state.gameOver) {
    const delay = 0.002 * (state.turn.number - world.turn.number);
    return state.gameOver.winner === me ? 1 - delay : delay;
  }
  return winChance(state, me);
}

// ---------- Coups à essayer ----------

/**
 * Les coups du tour, tenus par la conduite d'un joueur averti (sauf pour finir la partie) : aucune DON!!
 * donnée tant qu'il reste une carte à poser ou un effet à activer, jamais celles gardées pour un Contre,
 * les petites attaques avant les chargées, et le tour ne finit pas sur une attaque gratuite du Leader.
 */
function mainPlans(state: GameState, me: PlayerId, base: GameAction): Plan[] {
  const zones = state.players[me].zones;
  const them = state.players[opponentOf(me)].zones;
  const don = zones.cost.filter((u) => !state.cards[u].rested);
  const ready = [...zones.leader, ...zones.characters].filter((u) => !canAttack(state, me, u));
  const finishing = canFinish(state, me, ready);
  const developing = base.type === 'playCard' || base.type === 'activateEffect';
  const spare = finishing ? don.length : developing ? 0 : Math.max(0, don.length - counterReserve(state, me));
  const leader = them.leader[0];
  const power = (uid: string) => currentPower(state, state.cards[uid]);
  /** Attaques du Leader possibles sans DON!!, avec leur puissance. */
  const free = ready.filter((u) => canBeAttacked(state, me, leader, u) && power(u) >= power(leader));
  const plans: Plan[] = [];
  const played = new Set<string>();
  for (const uid of zones.hand) {
    const card = state.cards[uid];
    const data = getCard(card.cardId);
    if (!data || played.has(card.cardId) || Math.max(0, (data.cost ?? 0) - handCostReduction(state, card)) > don.length) continue;
    played.add(card.cardId);
    // Ce que le plan du deck garde pour plus tard (sauf pour finir la partie).
    if (!finishing && activePlan(me)?.forbid?.(state, me, uid)) continue;
    // Un Événement seulement si son effet fait quelque chose, un Terrain ou un Personnage seulement
    // s'il n'est pas à garder pour plus tard.
    if (data.category === 'event') plans.push(...mainEvent(state, me, uid).map((a) => [a]));
    else if (data.category === 'stage' ? worthPlayingStage(state, me, uid) : !keepForLater(state, me, uid)) {
      plans.push([{ type: 'playCard', player: me, uid }]);
    }
  }
  for (const action of activations(state, me)) plans.push([action]);
  if (!free.some((u) => zones.leader.includes(u))) plans.push([{ type: 'endTurn', player: me, at: 0 }]);

  // Les attaques, les plus prometteuses d'abord : le Leader au plus juste, puis un Personnage…
  const attacks: { plan: Plan; rank: number }[] = [];
  const tried = new Set<string>();
  for (const attacker of [...zones.leader, ...zones.characters]) {
    if (canAttack(state, me, attacker)) continue;
    const card = state.cards[attacker];
    const twin = `${card.cardId}/${card.attachedDon.length}/${currentPower(state, card)}/${card.playedTurn === state.turn.number}`;
    if (tried.has(twin)) continue;
    tried.add(twin);
    for (const target of [...them.leader, ...them.characters]) {
      if (!canBeAttacked(state, me, target, attacker)) continue;
      const onLeader = them.leader.includes(target);
      const need = Math.max(0, Math.ceil((currentPower(state, state.cards[target]) - currentPower(state, card)) / 1000));
      for (const extra of onLeader ? [0, 1, 2, 4] : [0, 1]) {
        const count = need + extra;
        if (count > spare) break;
        // Une attaque chargée sur le Leader attend que les plus petites, gratuites, soient parties.
        if (!finishing && onLeader && count > 0 && free.some((u) => u !== attacker && power(u) < power(attacker) + count * 1000)) continue;
        const give = don.slice(0, count).map((donUid): GameAction => ({ type: 'attachDon', donUid, targetUid: attacker }));
        const rank = (onLeader ? [0, 2, 4, 6] : [1, 3])[Math.min(extra, onLeader ? 3 : 1)];
        attacks.push({ plan: [...give, { type: 'declareAttack', player: me, attacker, target }], rank });
      }
    }
  }
  return [...plans, ...attacks.sort((a, b) => a.rank - b.rank).map((a) => a.plan)];
}

function defensePlans(state: GameState, me: PlayerId): Plan[] {
  const battle = state.battle!;
  if (state.cards[battle.target].owner !== me) return [];
  const reactions = attackReactions(state, me).map((a): Plan => [a]);
  if (battle.step === 'block') {
    return [...availableBlockers(state, me).map((blocker): Plan => [{ type: 'block', player: me, blocker }]), [{ type: 'block', player: me, blocker: null }], ...reactions];
  }
  const done: GameAction = { type: 'endCounters', player: me };
  const plans: Plan[] = [[done], ...reactions];
  const need = neededCounter(state, battle.target);
  if (need <= 0) return plans;
  const don = state.players[me].zones.cost.filter((u) => !state.cards[u].rested).length;
  const counters = myCounters(state, me);
  // Un Contre trop cher pour ce que le danger justifie n'est pas essayé.
  const { ceiling, cards: most } = hardDefense(state, me);
  /** Les Événements d'abord (tant que leurs DON!! sont là). */
  const add = (used: typeof counters) => {
    if (used.length > most || used.reduce((sum, c) => sum + c.price, 0) > ceiling) return;
    plans.push([...[...used].sort((a, b) => b.don - a.don || b.value - a.value).map((c) => c.action), done]);
  };
  const cheapest = cheapestCounters(counters, need, don);
  if (cheapest) add(cheapest.used);
  // Autres façons de sauver la cible : avec des Contres de la main seuls, ou avec un seul Événement.
  const cards = counters.filter((c) => !c.don && counterValue(state, state.cards[c.uid]) > 0);
  const fromCards = cheapestCounters(cards, need, 0);
  if (fromCards) add(fromCards.used);
  for (const first of counters.filter((c) => c.don > 0 && c.don <= don)) {
    const rest = cheapestCounters(counters.filter((c) => c !== first), need - first.value, don - first.don);
    if (rest) add([first, ...rest.used]);
  }
  return plans;
}

function candidatePlans(state: GameState, me: PlayerId): Plan[] {
  const policy = hardCandidates(state, me);
  // Le premier coup de la conduite (cartes avant les attaques, défense selon le danger) sert de référence.
  const base = policy.find((a) => accepted(state, a));
  if (!base) return [];
  let others: Plan[];
  const pending = state.pending[0];
  if (pending) {
    others = pending.kind === 'effect' ? effectActions(state, me, false).map((a) => [a]) : policy.map((a) => [a]);
    if (pending.kind === 'trigger') others.push([{ type: 'resolveTrigger', player: me, activate: true }], [{ type: 'resolveTrigger', player: me, activate: false }]);
    if (pending.kind === 'handChoice' && pending.count === 1) {
      for (const uid of pending.pool ?? state.players[me].zones.hand) others.push([{ type: 'resolveHandChoice', player: me, uids: [uid] }]);
    }
  } else if (state.battle) others = defensePlans(state, me);
  else others = mainPlans(state, me, base);
  // La référence garde son plan complet s'il commence comme elle (l'attaque après les DON!!).
  const key = (plan: Plan) => JSON.stringify(plan.map((a) => ('at' in a ? { ...a, at: 0 } : a)));
  const seen = new Set<string>();
  // En défense, la référence est le plan complet (tous les Contres) : un Contre seul ne s'évalue pas.
  const first: Plan = !pending && state.battle ? (others.find((p) => key([p[0]]) === key([base])) ?? [base]) : [base];
  return [first, ...others].filter((plan) => {
    const k = key(plan);
    if (seen.has(k) || !accepted(state, plan[0])) return false;
    seen.add(k);
    return true;
  });
}

// ---------- Choix ----------

interface Tried {
  plan: Plan;
  /** Chances de gagner, partie imaginée par partie imaginée. */
  values: number[];
}

const mean = (values: number[]) => values.reduce((s, v) => s + v, 0) / (values.length || 1);

function search(real: GameState, me: PlayerId, settings: HardSettings): Plan | null {
  const started = Date.now();
  const seed = (real.seq + 1) * 2654435761;
  const imagined = (i: number) => imagine(real, me, randomFrom(seed + i * 7919));
  const worlds: GameState[] = [imagined(0)];
  if (worlds[0].gameOver) return null;
  // Avant la partie (dés, mulligan), la conduite sans simulation.
  if (!worlds[0].turn.firstPlayer) {
    const action = hardCandidates(worlds[0], me).find((a) => accepted(real, a));
    return action ? [action] : null;
  }
  const plans = withPlan(planFor(worlds[0], me), me, () => candidatePlans(worlds[0], me)).slice(0, settings.candidates);
  if (plans.length <= 1) return plans[0] ?? null;

  const all: Tried[] = plans.map((plan) => ({ plan, values: [] }));
  const base = all[0];
  let alive = all;
  let spent = 0;
  const rounds = Math.max(1, Math.ceil(Math.log2(plans.length)));
  let done = 0;
  let late = false;
  // Par élimination : chaque tour essaie les coups restants dans de nouvelles parties, puis en écarte la moitié.
  for (let round = 0; round < rounds; round++) {
    const share = (settings.rollouts - spent) / (rounds - round);
    const least = round ? 1 : 2;
    const more = Math.max(least, Math.floor(share / alive.length));
    // Le temps restant est partagé de la même façon, pour finir à l'heure sur un appareil lent.
    const deadline = Date.now() + (settings.maxMs - (Date.now() - started)) / (rounds - round);
    for (let k = 0; k < more && !late && (k < least || Date.now() < deadline); k++) {
      // Toujours la même partie imaginée pour tous les coups : leurs écarts sont comparables.
      const world = (worlds[done] ??= imagined(done));
      for (const tried of alive) {
        // Position anormalement longue à dérouler : la ligne entamée est abandonnée.
        if (done && Date.now() - started > settings.maxMs * 2) {
          late = true;
          break;
        }
        const value = playOut(world, tried.plan, me, settings.horizon);
        spent++;
        // Un coup impossible ici compte comme la référence : il n'apporte rien.
        tried.values[done] = value ?? tried.values[done] ?? base.values[done] ?? 0.5;
      }
      if (!late) done++;
    }
    // Largement hors délai (appareil très lent, beaucoup de coups) : on tranche ici.
    if (late || Date.now() - started > settings.maxMs * 1.5) break;
    const ranked = alive.filter((t) => t !== base).sort((a, b) => mean(b.values) - mean(a.values));
    alive = [base, ...ranked.slice(0, Math.max(1, Math.ceil(alive.length / 2) - 1))];
  }

  // Seules les parties jouées par tous les coups restants se comparent.
  for (const tried of all) tried.values.length = Math.min(tried.values.length, done);

  let best = base;
  let gain = 0;
  for (const tried of alive) {
    if (tried === base) continue;
    const n = tried.values.length;
    const diffs = tried.values.map((v, i) => v - base.values[i]);
    const average = mean(diffs);
    const spread = Math.sqrt(diffs.reduce((s, d) => s + (d - average) ** 2, 0) / Math.max(1, n - 1) / n);
    const lead = average - settings.z * spread - settings.margin;
    // Moins de trois parties ne prouvent rien.
    if (n >= 3 && lead > 0 && average > gain) {
      best = tried;
      gain = average;
    }
  }
  return best.plan;
}

/** Suite d'un coup déjà décidé (les DON!! puis l'attaque), valable tant que la partie n'a pas bougé autrement. */
const memory = new Map<PlayerId, { seq: number; rest: Plan }>();

/** La prochaine action de `me` au niveau Difficile, ou null s'il n'a rien à faire. */
export function hardAction(real: GameState, me: PlayerId, settings: HardSettings = HARD_SETTINGS): GameAction | null {
  const planned = memory.get(me);
  memory.delete(me);
  let plan: Plan | null =
    planned && planned.seq === real.seq && !real.pending.length && planned.rest[0] && accepted(real, planned.rest[0]) ? planned.rest : null;
  plan ??= search(real, me, settings);
  let action = plan?.[0];
  // Filet : ce que la partie imaginée permet et que la vraie refuse.
  if (!action || !accepted(real, action)) action = hardCandidates(real, me).find((a) => accepted(real, a));
  else if (plan!.length > 1) memory.set(me, { seq: real.seq + 1, rest: plan!.slice(1) });
  return action ?? null;
}

export function forgetPlans(): void {
  memory.clear();
}
