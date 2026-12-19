// Conduite propre au niveau Difficile : une défense réglée sur le danger de perdre et des cibles choisies
// sur la menace. Elle sert de premier choix et joue la suite des deux camps dans les parties imaginées
// (voir ./hard.ts). Rapide, sans simulation ; elle ne lit que ce qu'un joueur verrait.

import { getCard } from '../cards/cardData';
import type { GameAction } from '../legacy-op/game/actions';
import { availableBlockers, justPlayedNoRush } from '../legacy-op/game/reducer';
import type { GameState, PlayerId } from '../legacy-op/game/types';
import { currentPower, effectText, hasKeyword } from '../legacy-op/rules/cardRules';
import { attackReactions } from './effects';
import { boardValue, cheapestCounters, mediumCandidates, myCounters, neededCounter, type AttackStyle, type Counter } from './medium';
import { activePlan, withPlan, type PlanStyle } from './planContext';
import { planFor } from './plans';

export const HARD_STYLE = {
  /** Ce que vaut de sauver une Vie, selon les Vies restantes avant le coup (0, 1, 2, 3, 4, 5 et plus). */
  life: [10000, 160, 100, 64, 30, 16],
  /** Dépense permise sur un Personnage, en part de sa valeur. */
  protect: 0.75,
  /** Cartes qu'une attaque sur le Leader peut coûter sans y être obligé, selon les mêmes Vies. */
  cards: [99, 4, 3, 2, 1, 1],
  /** Marge au-dessus du seuil dans laquelle la simulation peut encore préférer contrer. */
  slack: 1.35,
  /** Valeur d'une attaque qui touche le Leader, selon les Vies adverses (0, 1, 2, 3, 4, 5 et plus). */
  leader: [300, 100, 80, 66, 58, 52],
  /** Valeur d'un Personnage adverse mis K.O. : base, par point de coût, Bloqueur, moteur, menace. */
  target: { base: 0, cost: 5, blocker: 6, engine: 24, threat: 14, over: 2 },
  /** Part des Contres que l'adversaire met à sauver un Personnage plutôt que son Leader. */
  stopCharacter: 1,
};

const opponentOf = (p: PlayerId): PlayerId => (p === 'p1' ? 'p2' : 'p1');
const powerOf = (state: GameState, uid: string) => currentPower(state, state.cards[uid]);

// ---------- Cibles ----------

/** Texte d'un Personnage qui rapporte tour après tour (« [Your Turn] [On Play] » ne sert qu'à l'arrivée). */
const ENGINE = /\[(?:Activate: ?Main|End of Your Turn|On Your Opponent's Attack|When Attacking|Opponent's Turn|Once Per Turn)\]|\[Your Turn\](?!\s*\[On Play\])/i;

/** Ce que rapporte la mise K.O. d'un Personnage adverse : ses ressources et le danger qu'il fait courir. */
function targetValue(state: GameState, me: PlayerId, uid: string): number {
  const data = getCard(state.cards[uid].cardId);
  const t = HARD_STYLE.target;
  const mine = powerOf(state, state.players[me].zones.leader[0]);
  // Sa puissance imprimée : les bonus de son tour ne durent pas.
  const power = Math.max(data?.power ?? 0, powerOf(state, uid));
  return (
    t.base +
    (data?.cost ?? 0) * t.cost +
    (hasKeyword(state, state.cards[uid], 'Blocker') ? t.blocker : 0) +
    (ENGINE.test(data?.text ?? '') ? t.engine : 0) +
    (power >= mine ? t.threat + ((power - mine) / 1000) * t.over : 0)
  );
}

/** Les cibles d'attaque, avec les penchants du plan de jeu. */
function attackStyle({ leader = 1, character = 1 }: PlanStyle): AttackStyle {
  return {
    leader: leader === 1 ? HARD_STYLE.leader : HARD_STYLE.leader.map((v) => v * leader),
    character: character === 1 ? targetValue : (state, me, uid) => targetValue(state, me, uid) * character,
    stopCharacter: HARD_STYLE.stopCharacter,
  };
}

// ---------- Défense ----------

/** Une attaque adverse sur son Leader : la puissance à ajouter pour l'arrêter et les Vies qu'elle prend. */
interface Threat {
  lack: number;
  hits: number;
}

/** Les attaques que l'adversaire peut encore mener ce tour-ci, ses DON!! actives réparties entre elles. */
function comingAttacks(state: GameState, me: PlayerId): Threat[] {
  const them = opponentOf(me);
  if (state.turn.activePlayer !== them) return [];
  const zones = state.players[them].zones;
  const defense = powerOf(state, state.players[me].zones.leader[0]);
  const ready = [...zones.leader, ...zones.characters]
    .filter((u) => {
      const card = state.cards[u];
      return !card.rested && u !== state.battle?.attacker && !card.statuses?.includes('noAttack') && !justPlayedNoRush(state, card);
    })
    .map((u) => ({ power: powerOf(state, u), hits: hasKeyword(state, state.cards[u], 'Double Attack') ? 2 : 1 }))
    .sort((a, b) => b.power - a.power);
  let don = zones.cost.filter((u) => !state.cards[u].rested).length;
  // D'abord de quoi atteindre le Leader, puis le reste à tour de rôle.
  for (const a of ready) {
    const need = Math.max(0, Math.ceil((defense - a.power) / 1000));
    if (need <= don) {
      don -= need;
      a.power += need * 1000;
    }
  }
  const reaching = ready.filter((a) => a.power >= defense);
  for (let i = 0; don > 0 && reaching.length; i++, don--) reaching[i % reaching.length].power += 1000;
  return reaching.map((a) => ({ lack: a.power - defense + 1, hits: a.hits }));
}

/**
 * Les attaques à craindre au prochain tour adverse : tout ce qui est en jeu, avec la moitié de ses DON!!
 * (les autres paient ses cartes).
 */
function nextAttacks(state: GameState, me: PlayerId): Threat[] {
  const zones = state.players[opponentOf(me)].zones;
  const defense = powerOf(state, state.players[me].zones.leader[0]);
  const field = [...zones.leader, ...zones.characters];
  const total = zones.cost.length + field.reduce((s, u) => s + state.cards[u].attachedDon.length, 0);
  let don = Math.ceil(Math.min(10, total + 2) / 2);
  const attackers = field
    .map((u) => ({ power: getCard(state.cards[u].cardId)?.power ?? 0, hits: hasKeyword(state, state.cards[u], 'Double Attack') ? 2 : 1 }))
    .sort((a, b) => b.power - a.power);
  for (const a of attackers) {
    const need = Math.max(0, Math.ceil((defense - a.power) / 1000));
    if (need <= don) {
      don -= need;
      a.power += need * 1000;
    }
  }
  const reaching = attackers.filter((a) => a.power >= defense);
  for (let i = 0; don > 0 && reaching.length; i++, don--) reaching[i % reaching.length].power += 1000;
  return reaching.map((a) => ({ lack: a.power - defense + 1, hits: a.hits }));
}

/** Peut-on tenir ces attaques avec `life` Vies, ses Bloqueurs et ces Contres ? */
function survives(attacks: Threat[], life: number, blockers: number, counters: Counter[], don: number): boolean {
  let missing = attacks.reduce((s, a) => s + a.hits, 0) - life - blockers;
  let pool = counters;
  let left = don;
  for (const attack of [...attacks].sort((a, b) => a.lack / a.hits - b.lack / b.hits)) {
    if (missing <= 0) break;
    const plan = cheapestCounters(pool, attack.lack, left);
    if (!plan) continue;
    pool = pool.filter((c) => !plan.used.includes(c));
    left -= plan.used.reduce((s, c) => s + c.don, 0);
    missing -= attack.hits;
  }
  return missing <= 0;
}

/** Arrêter ce coup fait-il la différence entre passer le prochain tour adverse et le perdre ? */
function savesNextTurn(state: GameState, me: PlayerId, life: number, hits: number, need: number, counters: Counter[], don: number): boolean {
  const plan = cheapestCounters(counters, need, don);
  if (!plan) return false;
  const attacks = nextAttacks(state, me);
  const blockers = state.players[me].zones.characters.filter((u) => hasKeyword(state, state.cards[u], 'Blocker')).length;
  // Ses DON!! se redressent d'ici là.
  const allDon = state.players[me].zones.cost.length;
  if (survives(attacks, life - hits, blockers, counters, allDon)) return false;
  return survives(attacks, life, blockers, counters.filter((c) => !plan.used.includes(c)), allDon);
}

/** Ce qu'on décide face à l'attaque en cours. */
interface Defense {
  actions: GameAction[];
  /** Prix et nombre de cartes au-delà desquels un Contre est un gaspillage (la simulation ne l'essaie même pas). */
  ceiling: number;
  cards: number;
}

/**
 * Parmi les attaques de ce tour, celles qu'il faut arrêter pour rester en vie : les moins chères d'abord.
 * Renvoie vrai si l'attaque en cours (la première) en fait partie.
 */
function mustStop(attacks: Threat[], spare: number, blockers: number, counters: Counter[], don: number): boolean {
  let missing = attacks.reduce((s, a) => s + a.hits, 0) - spare - blockers;
  if (missing <= 0) return false;
  let pool = counters;
  let left = don;
  const order = attacks.map((a, i) => ({ ...a, current: i === 0 })).sort((a, b) => a.lack / a.hits - b.lack / b.hits || Number(b.current) - Number(a.current));
  for (const attack of order) {
    const plan = cheapestCounters(pool, attack.lack, left);
    if (!plan) continue;
    if (attack.current) return true;
    pool = pool.filter((c) => !plan.used.includes(c));
    left -= plan.used.reduce((s, c) => s + c.don, 0);
    missing -= attack.hits;
    if (missing <= 0) return false;
  }
  // Perdu d'après les comptes : autant tout essayer, l'adversaire peut se tromper.
  return true;
}

export function hardDefense(state: GameState, me: PlayerId): Defense {
  const battle = state.battle!;
  const none: Defense = { actions: [], ceiling: 0, cards: 0 };
  if (state.cards[battle.target].owner !== me) return none;
  const zones = state.players[me].zones;
  const target = battle.target;
  const need = neededCounter(state, target);
  const don = zones.cost.filter((u) => !state.cards[u].rested).length;
  const counters = need > 0 || battle.step === 'block' ? myCounters(state, me) : [];
  const attacker = state.cards[battle.attacker];
  const life = zones.life.length;
  const onLeader = zones.leader.includes(target);
  const hits = hasKeyword(state, attacker, 'Double Attack') ? 2 : 1;
  const blockers = availableBlockers(state, me);
  const later = comingAttacks(state, me);

  /** Ce que vaut de sauver le Leader de cette attaque. */
  let worth = 0;
  const lean = activePlan(me)?.style?.(state, me).life ?? 1;
  for (let i = 0; i < hits; i++) worth += HARD_STYLE.life[Math.min(Math.max(life - i, 0), HARD_STYLE.life.length - 1)] * lean;
  if (hasKeyword(state, attacker, 'Banish') && life > 0) worth += 12 * hits;
  const laterHits = later.reduce((s, a) => s + a.hits, 0);
  /** Ce coup-ci ferait perdre la partie. */
  const deadly = onLeader && hits > life;
  /** Ne rien arrêter, ce tour-ci, ferait perdre la partie. */
  const dying = laterHits + (onLeader ? hits : 0) > life + blockers.length;
  let required = need > 0 && onLeader && (deadly || (dying && mustStop([{ lack: need, hits }, ...later], life, blockers.length, counters, don)));
  // Encaisser ce coup ferait perdre au prochain tour adverse, l'arrêter permettrait de le passer.
  if (need > 0 && onLeader && !required && !dying) required = savesNextTurn(state, me, life, hits, need, counters, don);
  // La carte en cause : ce qu'on accepte de payer pour elle.
  const guard = activePlan(me)?.protect?.(state, me, target) ?? 1;
  const stake = onLeader ? worth : boardValue(state, target) * HARD_STYLE.protect * guard * (life <= 2 ? 0.6 : 1);
  // En danger, les Contres sont réservés aux attaques qu'il faut arrêter (les moins chères).
  const limit = required ? Infinity : dying ? 0 : stake;
  const ceiling = limit * HARD_STYLE.slack;
  const cards = required || !onLeader ? Infinity : HARD_STYLE.cards[Math.min(life, HARD_STYLE.cards.length - 1)];

  // [On Your Opponent's Attack] : s'il faut défausser pour la payer, seulement quand cela suffit à sauver.
  const reactions =
    need > 0
      ? attackReactions(state, me).filter((a) => {
          if (a.type !== 'activateEffect') return true;
          const own = effectText(getCard(state.cards[a.uid].cardId), "On Your Opponent's Attack") ?? '';
          if (!/trash \d+ card/i.test(own)) return true;
          const boost = Number(/[+\-−](\d{4,5}) power/i.exec(own)?.[1] ?? 0);
          return need <= boost && limit > 15;
        })
      : [];

  /** Prix de la défense d'une carte par des Contres (0 si elle résiste seule). */
  const price = (uid: string) => {
    const lack = neededCounter(state, uid);
    if (lack <= 0) return 0;
    return cheapestCounters(counters, lack, don)?.price ?? Infinity;
  };
  const direct = need > 0 ? price(target) : 0;
  /** Ce que coûte l'attaque si aucun Bloqueur ne s'interpose. */
  const asIs = need <= 0 ? 0 : direct <= limit ? direct : stake;

  if (battle.step === 'block') {
    // Bloquer épuise le Bloqueur : petit prix même quand il résiste.
    const choices = blockers
      .map((uid) => ({ uid, price: 4 + Math.min(price(uid), boardValue(state, uid)) }))
      .filter((b) => b.price < (required ? direct + 1 : asIs))
      .sort((a, b) => a.price - b.price);
    return {
      actions: [
        ...reactions,
        ...choices.map((b): GameAction => ({ type: 'block', player: me, blocker: b.uid })),
        { type: 'block', player: me, blocker: null },
      ],
      ceiling,
      cards,
    };
  }

  const done: GameAction = { type: 'endCounters', player: me };
  if (need <= 0) return { actions: [done], ceiling, cards };
  const plan = cheapestCounters(counters, need, don);
  if (!plan || plan.price > limit || plan.used.length > cards) return { actions: [...reactions, done], ceiling, cards };
  // Les Événements d'abord (tant que leurs DON!! sont là), puis les plus gros Contres.
  const next = [...plan.used].sort((a, b) => b.don - a.don || b.value - a.value);
  return { actions: [...reactions, ...next.map((c) => c.action), done], ceiling, cards };
}

// ---------- Conduite ----------

/** Les coups de la conduite Difficile, du préféré au moins bon (comme `mediumCandidates`). */
export function hardCandidates(state: GameState, me: PlayerId): GameAction[] {
  const plan = planFor(state, me);
  return withPlan(plan, me, () => {
    if (!state.gameOver && !state.pending.length && state.battle) return hardDefense(state, me).actions;
    return mediumCandidates(state, me, true, attackStyle(plan?.style?.(state, me) ?? {}));
  });
}
