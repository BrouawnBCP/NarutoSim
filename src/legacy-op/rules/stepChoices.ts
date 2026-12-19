// Ce qu'une étape d'effet permet de faire : les cartes qu'on peut choisir et les opérations
// (`EffectOp`) que le moteur recevrait. Module pur, partagé par l'assistant du joueur
// (ui/RulesUI.tsx) et par l'IA adverse (ai/effects.ts). Aucun texte affiché ici.

import { getCard } from '../../cards/cardData';
import type { EffectOp } from '../game/actions';
import { DON_CARD_ID, type CardInstance, type GameState, type Pending, type PlayerId } from '../game/types';
import { cardNamed, checkCondition } from './passives';
import {
  currentCost,
  currentPower,
  effectText,
  groupFits,
  hasKeyword,
  hasTiming,
  liveStep,
  mainText,
  matchesFilter,
  matchesOnField,
  matchesOwnTarget,
  parseChoice,
  parseEffect,
  reactionText,
  sameName,
  withGained,
  startOfGameText,
  type EffectStep,
  type ReactionKind,
  type SearchFilter,
  type Timing,
} from './cardRules';

const opponentOf = (p: PlayerId): PlayerId => (p === 'p1' ? 'p2' : 'p1');

/** Texte de l'effet résolu pour un moment donné (Événement, début de partie, réaction, redirection de Trigger). */
export function resolvingText(cardId: string, timing: string): string | null {
  const data = getCard(cardId);
  const own =
    timing === 'Main'
      ? mainText(data)
      : timing === 'Start of Game'
        ? startOfGameText(data)
        : timing === 'Reaction'
          ? reactionText(data, 'playedFromTrash')
          : timing.startsWith('Reaction:')
            ? reactionText(data, timing.slice('Reaction:'.length) as ReactionKind)
            : effectText(data, timing as Timing);
  // « [Trigger] Activate this card's [On Play] effect. » : on résout l'effet [On Play] (ou [Main],
  // [On K.O.], [Counter], [When Attacking]…).
  const redirect = /Activate this card's \[(On Play|Main|On K\.O\.|Counter|When Attacking|On Block|Activate: ?Main)\] effect/i.exec(own ?? '');
  if (!redirect) return own;
  const target = redirect[1].replace(/^Activate: ?Main$/i, 'Activate: Main');
  return (target === 'Main' ? mainText(data) : effectText(data, target as Timing)) ?? own;
}

/**
 * Nombre d'étapes reconnues dans le coût d'une capacité (texte avant ses deux-points) : « DON!! −1: »,
 * « DON!! −2, you may rest this Stage: », « You may trash 1 card from your hand: ». 0 sans coût.
 */
export function costStepCount(text: string): number {
  // « If your Leader is [X], you may … : » et « Rest 1 of your DON!! cards and you may … : » sont aussi des coûts.
  const m = /^(?:\s*\[[^\]]+\])*\s*(?:If [^,:]+, (?=you (?:may|can) ))?((?:DON!!\s*[-−]?\d+|You (?:may|can) |\(\d+\)|Rest \d+ of your DON!! cards? and you may )[^:]*?):/i.exec(text);
  if (!m) return 0;
  // Le coût tient dans une phrase (« K.O. » et « Dr. » ne la terminent pas).
  if (/\.\s+[A-Z]/.test(m[1].replace(/K\.O\./g, 'KO').replace(/\bDr\./g, 'Dr'))) return 0;
  return parseEffect(`${m[1]}:`).length;
}

// ---------- Ce qu'on a le droit de faire maintenant ----------

type Effect = Extract<Pending, { kind: 'effect' }>;

export interface EffectParts {
  text: string;
  /** Texte avant le choix d'option (tout le texte sans choix). */
  before: string;
  /** Étapes reconnues avec leur numéro (0…, 100… pour l'option choisie, 200… pour « Then, … »). */
  steps: { index: number; step: EffectStep }[];
  /** Les premières étapes qui forment le coût. */
  costSteps: number;
  /** « If …, » en tête de l'effet : sans elle, rien ne se résout, « Then, … » compris. */
  lead?: string;
}

/** « [On Play] If X, draw… » ou « DON!! −1: If X, … » : la condition qui commande tout l'effet. */
function leadCondition(text: string, costSteps: number): string | undefined {
  const body = costSteps ? text.slice(text.indexOf(':') + 1) : text.replace(/^(?:\s*\[[^\]]+\]|\s*DON!!\s*[-−]?\d+(?:\s*\([^)]*\))?\s*:)*/i, '');
  const cond = /^(?:\s*\[[^\]]+\])*\s*If ([^,]+),/i.exec(body)?.[1].trim();
  return cond && !/^you (?:do|have done so)$/i.test(cond) ? cond : undefined;
}

export function effectParts(state: GameState, effect: Effect): EffectParts {
  const text = effect.text ?? resolvingText(state.cards[effect.uid].cardId, effect.timing) ?? '';
  const choice = parseChoice(text);
  const before = choice ? choice.before : text;
  const numbered = (steps: EffectStep[], offset: number) => steps.map((step, k) => ({ index: offset + k, step }));
  const steps = numbered(parseEffect(before), 0);
  if (choice && effect.choice !== undefined) {
    steps.push(...numbered(parseEffect(choice.options[effect.choice] ?? ''), 100));
    if (choice.after) steps.push(...numbered(parseEffect(choice.after.replace(/^Then,\s*/i, '')), 200));
  }
  let costSteps = costStepCount(before);
  // « You may trash 1 card from your hand to activate this effect » (Edward.Newgate OP17-040).
  if (!costSteps && /\bto activate this effect\b/i.test(text) && steps[0]?.step.kind === 'trashFromHand') costSteps = 1;
  return { text, before, steps, costSteps, lead: leadCondition(before, costSteps) };
}

/** Une étape obligatoire (piocher, défausser…) qui peut encore se faire. */
export function mustDo(state: GameState, effect: Effect, step: EffectStep): boolean {
  const live = liveStep(step, state, effect.player, { trashed: effect.trashed, ko: effect.ko, placed: effect.placed, rested: effect.restedDon });
  const mine = state.players[effect.player].zones;
  switch (live.kind) {
    case 'draw':
      return live.count > 0 && state.players[live.opponent ? opponentOf(effect.player) : effect.player].zones.deck.length > 0;
    case 'trashFromHand':
      return !live.upTo && live.count > 0 && mine.hand.some((u) => !live.filter || matchesFilter(getCard(state.cards[u].cardId), live.filter));
    case 'handToDeck':
      return !live.cost && live.count > 0 && mine.hand.length > 0;
    case 'millSelf':
      return !live.upTo && live.count > 0 && mine.deck.length > 0;
    // Effets de fin de tour : « Trash 1 of your … Characters », « place the Character played by this effect ».
    case 'trashCharacter':
      return !!live.must && mine.characters.some((u) => !live.filter || matchesOnField(state, state.cards[u], live.filter));
    case 'onTargets':
      return !!live.memoOnly && !!effect.targets?.some((u) => mine.characters.includes(u));
    // « Return DON!! … until you have the same number … as your opponent » : pas un coût, à faire.
    case 'returnDon':
      return !!live.matchOpponent && live.count > 0;
    // « Place all of your Characters … Then, take an extra turn » : pas de tour sans les rendre.
    case 'bottomOwn':
      return mine.characters.some((u) => u !== effect.uid);
    default:
      return false;
  }
}

/** Pourquoi une étape ne peut pas être faite maintenant. */
export type StepBlock = 'condition' | 'cost' | 'order' | 'previous';

/**
 * L'étape `index` est-elle permise ? null si oui. `skipped` (assistant du joueur) : les étapes de
 * l'effet se font dans l'ordre, une étape facultative devant être passée pour atteindre la suivante.
 * Sans lui (IA), seules les étapes obligatoires retiennent les suivantes.
 */
export function stepBlock(state: GameState, effect: Effect, index: number, skipped?: readonly number[]): StepBlock | null {
  const { steps, costSteps, lead } = effectParts(state, effect);
  const entry = steps.find((s) => s.index === index);
  const done = effect.done ?? [];
  // Hors des étapes reconnues, ou étape en cours (une cible après l'autre) : rien à redire.
  if (!entry || done.includes(index)) return null;
  const card = state.cards[effect.uid];
  const isCost = (i: number) => i < costSteps;
  // Une condition ne se revérifie pas une fois l'effet commencé : il a pu la changer lui-même.
  const started = done.some((i) => !isCost(i) && i < 900);
  const fails = (s: EffectStep) =>
    (!started && !!lead && checkCondition(lead, state, card) === false) ||
    (!!s.cond && !(started && s.cond === lead) && checkCondition(s.cond, state, card) === false);
  if (fails(entry.step)) return 'condition';
  if (entry.step.either && steps.some((s) => s.step.either && done.includes(s.index))) return 'order';
  if (isCost(index)) return null;
  // « You may rest this Stage » d'un [On Your Opponent's Attack] : le moteur l'a épuisée à l'activation.
  const restedToPay = effect.timing === "On Your Opponent's Attack" && card.rested;
  const unpaid = steps.some((s) => isCost(s.index) && !done.includes(s.index) && !(s.step.kind === 'restOwn' && s.step.self && restedToPay));
  if (unpaid) return 'cost';
  if (done.some((i) => i > index && i < 900)) return 'order';
  const earlier = steps.filter((s) => !isCost(s.index) && s.index < index && !done.includes(s.index) && !fails(s.step) && !(s.step.either && entry.step.either));
  if (earlier.some((s) => (skipped ? !skipped.includes(s.index) && !hasNoTarget(state, effect, s.step) : mustDo(state, effect, s.step)))) return 'previous';
  return null;
}

/** Étape facultative à cibles, sans aucune cible possible : elle ne retient pas la suivante (« Passer » inutile). */
function hasNoTarget(state: GameState, effect: Effect, step: EffectStep): boolean {
  if (OWN_CONTROLS.has(step.kind) || ('cost' in step && step.cost === true) || !step.optional) return false;
  const c = stepChoices(state, effect.player, effect.uid, step, { seed: 1 });
  return c.max > 0 && c.pool.length === 0 && !c.fixed?.length;
}

/** Reste-t-il une étape obligatoire à faire, le coût payé ? */
export function mandatoryPending(state: GameState, effect: Effect): boolean {
  return effectParts(state, effect).steps.some(
    ({ index, step }) => !effect.done?.includes(index) && stepBlock(state, effect, index) === null && mustDo(state, effect, step),
  );
}

/** Une étape obligatoire entamée ne s'abandonne pas : l'effet est-il en cours avec un reste à faire ? */
export function unfinished(state: GameState, effect: Effect): boolean {
  return !!effect.done?.length && mandatoryPending(state, effect);
}

/** DON!! qu'on peut renvoyer dans son deck DON!!, par endroit : coût (actives, épuisées) ou carte porteuse. */
export function returnDonGroups(state: GameState, me: PlayerId): { key: string; uids: string[] }[] {
  const zones = state.players[me].zones;
  return [
    { key: 'active', uids: zones.cost.filter((u) => !state.cards[u].rested) },
    { key: 'rested', uids: zones.cost.filter((u) => state.cards[u].rested) },
    ...[...zones.leader, ...zones.characters]
      .filter((u) => state.cards[u].attachedDon.length > 0)
      .map((u) => ({ key: u, uids: state.cards[u].attachedDon })),
  ].filter((g) => g.uids.length > 0);
}

/** Répartition proposée d'un « DON!! −X » : les épuisées d'abord, puis les actives, puis les attachées. */
export function defaultReturnDon(groups: { key: string; uids: string[] }[], count: number): Record<string, number> {
  const picks: Record<string, number> = {};
  let left = count;
  for (const key of ['rested', 'active', ...groups.map((g) => g.key)]) {
    const g = groups.find((x) => x.key === key);
    if (!g || left <= 0 || picks[key] !== undefined) continue;
    picks[key] = Math.min(left, g.uids.length);
    left -= picks[key];
  }
  return picks;
}

/** Choix en cours d'une étape. */
export interface StepSelection {
  /** Cartes (ou DON!!) choisies. */
  picked?: string[];
  /** Cartes du dessus du deck à placer dessous, dans l'ordre. */
  bottom?: string[];
  /** Camp dont on regarde les Vies, et ordre choisi pour les remettre. */
  lifeSide?: PlayerId;
  order?: string[] | null;
  /** « Any number » de DON!! et « Choose a cost ». */
  amount?: number;
  cost?: number;
  /** Graine pour les mélanges et les tirages au hasard. */
  seed: number;
}

/** Un coup possible : un bouton de l'assistant. `ops` sont appliquées dans l'ordre. */
export interface StepMove {
  id: string;
  enabled: boolean;
  ops: EffectOp[];
}

export interface StepChoices {
  /** Cartes proposées (ou, sans choix à faire, cartes visées d'un coup). */
  pool: string[];
  /** Nombre maximum de cartes à choisir ; 0 : rien à choisir. */
  max: number;
  /** La carte peut-elle faire partie de la sélection ? (Vrai pour une carte déjà choisie.) */
  canPick: (uid: string) => boolean;
  moves: StepMove[];
  /** Cartes visées imposées par l'étape précédente (« That Character … »). */
  fixed?: string[];
  /** Carte révélée juste avant (« that card »). */
  subject?: string;
  /** Puissance de base qui sera posée. */
  value?: number;
}

/** Toutes ces cartes sont-elles visibles sur la table (terrains, DON!!, ma main) : désignables au clic ? */
export function onTable(state: GameState, me: PlayerId, uids: readonly string[]): boolean {
  const visible = new Set(state.players[me].zones.hand);
  for (const { zones } of [state.players.p1, state.players.p2]) {
    for (const u of [...zones.leader, ...zones.characters, ...zones.stage]) {
      visible.add(u);
      for (const don of state.cards[u].attachedDon) visible.add(don);
    }
    for (const u of zones.cost) visible.add(u);
  }
  return uids.length > 0 && uids.every((u) => visible.has(u));
}

/** Étapes à part : leurs contrôles ne se réduisent pas à désigner des cartes. */
const OWN_CONTROLS: ReadonlySet<EffectStep['kind']> = new Set(['returnDon', 'search', 'lookTopOrBottom', 'lifeOrder']);

/**
 * Ciblage au tapis : l'étape demande de choisir des cartes qui sont toutes sur la table. Pas un
 * coût (une décision, gardée dans la fenêtre), ni un choix dans le deck, la défausse ou les Vies.
 */
export function targetsOnTable(state: GameState, me: PlayerId, uid: string, step: EffectStep): boolean {
  if (OWN_CONTROLS.has(step.kind) || ('cost' in step && step.cost === true)) return false;
  if (step.kind === 'chooseCost') return true;
  const { max, pool } = stepChoices(state, me, uid, step, { seed: 1 });
  return max > 0 && onTable(state, me, pool);
}

/**
 * Étape qui tient dans un bandeau (coût, ou suite d'une carte révélée) : rien à choisir (« épuiser
 * cette carte »), ou des cartes et des DON!! toutes sur la table (« DON!! −X » compris), avec un
 * nombre à régler au besoin (« up to » DON!!, coût à choisir).
 */
export function fitsBanner(state: GameState, me: PlayerId, uid: string, step: EffectStep): boolean {
  if (step.kind === 'returnDon' && !step.opponent) {
    return onTable(state, me, stepChoices(state, me, uid, step, { seed: 1 }).pool);
  }
  if (OWN_CONTROLS.has(step.kind)) return false;
  // Nombre à régler d'un clic (− / +) : tient dans le bandeau avec son bouton.
  if (step.kind === 'chooseCost') return true;
  const { max, pool } = stepChoices(state, me, uid, step, { seed: 1 });
  return max <= 0 || onTable(state, me, pool);
}

export function stepChoices(state: GameState, me: PlayerId, uid: string, step: EffectStep, selection: StepSelection): StepChoices {
  const { picked = [], bottom = [], seed } = selection;
  const mine = state.players[me].zones;
  const theirs = state.players[opponentOf(me)].zones;
  const own = [...mine.leader, ...mine.characters];

  // Coût actuel (avec les « −X cost » déjà appliqués) et puissance actuelle.
  // « with a base cost / base power » : valeurs imprimées.
  const costOk = (c: CardInstance, maxCost?: number, maxPower?: number) => {
    const data = getCard(c.cardId);
    const cost = step.baseCost ? data?.cost ?? 0 : currentCost(state, c);
    const power = step.basePower ? data?.power ?? 0 : currentPower(state, c);
    if (!((maxCost === undefined || cost <= maxCost) && (maxPower === undefined || power <= maxPower))) return false;
    // Les DON!! visées avec des Personnages ne sont pas concernées par leurs précisions.
    if (theirs.cost.includes(c.uid)) return true;
    return (
      (step.exactCost === undefined || cost === step.exactCost) &&
      (step.minCost === undefined || step.kind === 'trashSelf' || cost >= step.minCost) &&
      (step.exactPower === undefined || power === step.exactPower) &&
      (step.minPower === undefined || power >= step.minPower) &&
      (step.minDon === undefined || c.attachedDon.length >= step.minDon) &&
      (!step.exclude || !data || !cardNamed(data, step.exclude)) &&
      (!step.withTrigger || hasTiming(data, 'Trigger')) &&
      (!step.targetRested || c.rested)
    );
  };
  /** Ses cartes visées : coût et puissance actuels. */
  const ownOk = (u: string, who: Parameters<typeof matchesOwnTarget>[2], isOwnLeader = mine.leader.includes(u)) => {
    const data = getCard(state.cards[u].cardId);
    // « with a base power / base cost » : valeurs imprimées.
    const live = data && {
      ...data,
      cost: step.baseCost || data.cost === undefined ? data.cost : currentCost(state, state.cards[u]),
      power: step.basePower ? data.power : currentPower(state, state.cards[u]),
    };
    return !(who?.notSelf && u === uid) && matchesOwnTarget(withGained(live, state.cards[u]), isOwnLeader, who);
  };
  // Filtre sur une carte en jeu : coût et puissance actuels.
  const fits = (u: string, filter: SearchFilter) => matchesOnField(state, state.cards[u], filter);
  // Contraintes de groupe (« different card names », « total cost of 9 or less ») : la carte peut-elle rejoindre la sélection ?
  const fitsPick = (u: string, max: number, filter?: SearchFilter) =>
    !filter || picked.includes(u) || groupFits((max === 1 ? [u] : [...picked, u]).map((x) => getCard(state.cards[x].cardId)), filter);
  // « Leader and N Character » : pas plus de cartes de chaque type que prévu.
  const isLeader = (u: string) => mine.leader.includes(u) || theirs.leader.includes(u);
  const quotaOk = (u: string) =>
    !step.quota || picked.filter((x) => isLeader(x) === isLeader(u)).length < (isLeader(u) ? step.quota.leader : step.quota.characters);
  const pendingEffect = () => {
    const effect = state.pending.find((p) => p.kind === 'effect' && p.uid === uid);
    return effect?.kind === 'effect' ? effect : undefined;
  };

  const move = (id: string, enabled: boolean, ...ops: EffectOp[]): StepMove => ({ id, enabled, ops });
  /** Sans carte à choisir ; `pool` : les cartes visées d'un coup. */
  const buttons = (moves: StepMove[], pool: string[] = []): StepChoices => ({ pool, max: 0, canPick: () => false, moves });
  const button = (enabled: boolean, op: EffectOp, pool?: string[]) => buttons([move('apply', enabled, op)], pool);
  /** `canAdd` : la carte peut-elle rejoindre la sélection actuelle (noms différents, total de coût / puissance) ? */
  const pick = (pool: string[], max: number, moves: StepMove[], canAdd?: (uid: string) => boolean): StepChoices => ({
    pool,
    max,
    canPick: (u) => picked.includes(u) || ((!canAdd || canAdd(u)) && quotaOk(u)),
    moves,
  });
  /** Choisir puis « Appliquer » (au moins `min` cartes). */
  const choose = (pool: string[], max: number, op: EffectOp, min = 1, canAdd?: (uid: string) => boolean) =>
    pick(pool, max, [move('apply', picked.length >= min, op)], canAdd);
  const some = picked.length > 0;

  switch (step.kind) {
    case 'returnDon': {
      if (step.opponent) return button(theirs.cost.length > 0, { op: 'returnDon', count: step.count, opponent: true });
      const pool = returnDonGroups(state, me)
        .filter((g) => !step.active || g.key === 'active')
        .flatMap((g) => g.uids);
      // « 1 or more » : autant qu'on veut, au moins `count`.
      if (step.orMore) return pick(pool, pool.length, [move('apply', picked.length >= step.count, { op: 'returnDon', count: picked.length, uids: picked })]);
      return pick(pool, step.count, [move('apply', picked.length === step.count, { op: 'returnDon', count: step.count, uids: picked })]);
    }
    case 'returnGivenDon': {
      const pool = own.flatMap((u) => state.cards[u].attachedDon);
      return pick(pool, step.count, [move('apply', picked.length === step.count, { op: 'returnGivenDon', uids: picked })]);
    }
    case 'draw':
      return button(true, { op: 'draw', count: step.count, ...(step.opponent ? { opponent: true } : {}) });
    case 'addDon':
      return button(true, { op: 'addDon', count: step.count, rested: step.rested, opponent: step.opponent });
    case 'trashFromHand': {
      // Seules les cartes qui correspondent à l'effet (type, [Trigger], Événement…) sont proposées.
      const pool = mine.hand.filter((u) => !step.filter || matchesFilter(getCard(state.cards[u].cardId), step.filter));
      if (step.orDon) {
        const active = mine.cost.filter((u) => !state.cards[u].rested).length;
        return pick(pool, step.count, [move('apply', some, { op: 'trash', uids: picked }), move('other', active >= step.orDon, { op: 'restDon', count: step.orDon })]);
      }
      if (step.orField) {
        const named = (u: string) => matchesFilter(getCard(state.cards[u].cardId), { names: [step.orField!] });
        const hand = mine.hand.filter((u) => pool.includes(u) || named(u));
        const field = [...mine.characters, ...mine.stage].filter(named);
        const op: EffectOp = field.includes(picked[0]) ? { op: 'trashField', uids: picked } : { op: 'trash', uids: picked };
        return choose([...hand, ...field], step.count, op);
      }
      return choose(pool, step.count, { op: 'trash', uids: picked });
    }
    case 'handToDeck': {
      // Un coût se paie en entier ; une obligation prend ce que la main permet.
      const need = step.cost ? step.count : Math.min(step.count, mine.hand.length);
      const ready = need > 0 && picked.length === need && (!step.self || mine.characters.includes(uid) || mine.stage.includes(uid));
      const place = (id: string, top: boolean) => move(id, ready, { op: 'handToDeck', uids: picked, ...(top ? { top } : {}), ...(step.self ? { self: uid } : {}) });
      // « the revealed card » : celle montrée par le coût.
      const hand = step.revealed ? mine.hand.filter((u) => pendingEffect()?.targets?.includes(u)) : mine.hand;
      return pick(hand, step.count, [
        place('apply', step.where === 'top'),
        ...(step.where === 'topOrBottom' ? [place('top', true)] : []),
      ]);
    }
    case 'giveDon': {
      if (step.self) return button(!!state.cards[uid], { op: 'giveDon', target: uid, count: step.count, active: step.active });
      // Un coût se paie en entier : sans assez de DON!! actives, aucune cible.
      const payable = !step.cost || mine.cost.filter((u) => !state.cards[u].rested).length >= step.count;
      const pool = payable ? own.filter((u) => ownOk(u, step.who)) : [];
      const max = Math.min(step.targets ?? 1, pool.length || 1);
      return choose(pool, max, { op: 'giveDon', target: picked[0], count: step.count, active: step.active, ...(picked.length > 1 ? { targets: picked } : {}) });
    }
    case 'weakenLeader': {
      const leader = mine.leader[0];
      return button(!!leader && !state.cards[leader].rested, { op: 'power', uid: leader, amount: -step.amount, battle: false });
    }
    case 'keywordOwn': {
      // « this Character gains … » : seulement la carte qui porte l'effet.
      const pool = step.self ? own.filter((u) => u === uid) : own.filter((u) => ownOk(u, step.who));
      // « [Rush], [Banish] or [Unblockable] » : un coup par mot-clé ; sinon un seul pour tous.
      const options = step.choice ? step.keywords.map((k) => [k]) : [step.keywords];
      return pick(
        pool,
        Math.max(1, step.count),
        options.map((keywords, i) =>
          move(`keyword-${i}`, some, { op: 'keyword', uids: picked, keywords, turns: step.turns, ...(step.battle ? { battle: true } : {}), ...(step.attribute ? { attribute: step.attribute } : {}) }),
        ),
      );
    }
    case 'koOpponent':
    case 'restOpponent':
    case 'noRefreshOpponent':
    case 'bounceOpponent': {
      if (step.kind === 'bounceOpponent' && step.self) return button(mine.characters.includes(uid), { op: 'bounce', uids: [uid] });
      const maxPower = step.maxPower;
      const restedOnly = (step.kind === 'koOpponent' || step.kind === 'noRefreshOpponent') && step.rested;
      const activeOnly = step.kind === 'koOpponent' && step.active;
      const blockerOnly = (step.kind === 'koOpponent' || step.kind === 'restOpponent') && step.blocker;
      const pool =
        step.kind === 'bounceOpponent' && step.stagesOnly
          ? [...theirs.stage, ...mine.stage]
          : step.kind === 'noRefreshOpponent' && step.don
          ? theirs.cost
          : step.kind === 'noRefreshOpponent' && step.withDon
            ? [...theirs.characters, ...theirs.cost]
          : step.kind === 'noRefreshOpponent' && step.withStage
            ? [...theirs.characters, ...theirs.stage]
          : step.kind === 'noRefreshOpponent' && step.anyCard
            ? [...theirs.leader, ...theirs.characters, ...theirs.stage, ...theirs.cost]
            : step.kind === 'restOpponent' && step.anyCard
          ? [...theirs.leader, ...theirs.characters, ...theirs.stage, ...theirs.cost].filter((u) => !state.cards[u].rested)
          : step.kind === 'koOpponent' && step.stage
          ? theirs.stage
          : step.kind === 'restOpponent' && step.withDon
            ? [...theirs.characters, ...theirs.cost.filter((u) => !state.cards[u].rested)]
          : (step.kind === 'restOpponent' || step.kind === 'noRefreshOpponent') && step.leader
            ? [...theirs.leader, ...theirs.characters]
            : step.kind === 'bounceOpponent' && step.own
              ? mine.characters
              : (step.kind === 'bounceOpponent' || step.kind === 'koOpponent') && step.any
                ? [...theirs.characters, ...mine.characters, ...(step.kind === 'bounceOpponent' && step.stages ? [...theirs.stage, ...mine.stage] : [])]
                : theirs.characters;
      const typeOk = (u: string) =>
        step.kind !== 'koOpponent' || !step.type || (getCard(state.cards[u].cardId)?.subTypes ?? '').toLowerCase().includes(step.type.toLowerCase());
      // « … or your opponent's Stages with a cost of 3 or less » : sans les précisions des Personnages.
      const stages = step.kind === 'koOpponent' && step.orStage !== undefined ? theirs.stage.filter((u) => currentCost(state, state.cards[u]) <= step.orStage!) : [];
      const targets = pool.filter(
        (u) =>
          costOk(state.cards[u], step.maxCost, maxPower) &&
          (!restedOnly || state.cards[u].rested) &&
          (!activeOnly || !state.cards[u].rested) &&
          (!blockerOnly || hasKeyword(state, state.cards[u], 'Blocker')) &&
          ((step.kind !== 'koOpponent' && step.kind !== 'bounceOpponent') || !step.notSelf || u !== uid) &&
          (step.kind !== 'koOpponent' || !step.costEqualsDon || currentCost(state, state.cards[u]) === state.cards[u].attachedDon.length) &&
          typeOk(u) &&
          (step.kind !== 'restOpponent' || !step.filter || theirs.cost.includes(u) || fits(u, step.filter)) &&
          (step.kind !== 'noRefreshOpponent' || step.minDon === undefined || state.cards[u].attachedDon.length >= step.minDon) &&
          (step.kind !== 'bounceOpponent' || !step.names || step.names.some((n) => sameName(getCard(state.cards[u].cardId)?.name ?? '', n))) &&
          (step.kind !== 'bounceOpponent' || !step.filter || fits(u, step.filter)),
      ).concat(stages);
      const op =
        step.kind === 'koOpponent' ? 'ko' : step.kind === 'restOpponent' ? 'rest' : step.kind === 'noRefreshOpponent' ? 'noRefresh' : 'bounce';
      // « Return all of your [X] and [Y] Characters », « K.O. all … » : toutes les cartes visées d'un coup.
      if ((step.kind === 'bounceOpponent' && step.names) || ((step.kind === 'koOpponent' || step.kind === 'noRefreshOpponent') && step.all)) {
        return button(targets.length > 0, { op, uids: targets } as EffectOp, targets);
      }
      // « Rest all of your opponent's Characters » : seulement ceux encore actifs.
      if (step.kind === 'restOpponent' && step.all) {
        const active = targets.filter((u) => !state.cards[u].rested);
        return button(active.length > 0, { op: 'rest', uids: active }, active);
      }
      // « K.O. or rest », « … to the owner's hand or … bottom of their deck » : un coup par action.
      const other = step.kind === 'koOpponent' ? step.or : step.kind === 'bounceOpponent' && step.orBottom ? 'bottomDeck' : undefined;
      if (other) {
        const otherOk = some && (other !== 'rest' || picked.every((u) => !state.cards[u].rested));
        return pick(targets, step.count, [
          move('apply', some, { op, uids: picked } as EffectOp),
          move('other', otherOk, { op: other, uids: picked }),
        ]);
      }
      return choose(
        targets,
        step.count,
        { op, uids: picked } as EffectOp,
        1,
        // « with a total power of 4000 or less » : la somme (valeurs actuelles) des cartes choisies.
        step.kind === 'koOpponent' && step.total
          ? (u) => {
              const group = [...picked, u].map((x) => state.cards[x]);
              const sum = (f: (c: CardInstance) => number) => group.reduce((s, c) => s + f(c), 0);
              return (step.maxCost === undefined || sum((c) => currentCost(state, c)) <= step.maxCost) && (step.maxPower === undefined || sum((c) => currentPower(state, c)) <= step.maxPower);
            }
          : undefined,
      );
    }
    case 'trashCharacter': {
      const pool = (step.any ? [...theirs.characters, ...mine.characters] : (step.own ? mine : theirs).characters).filter(
        (u) => !(step.notSelf && u === uid) && costOk(state.cards[u], step.maxCost) && (!step.filter || fits(u, step.filter)),
      );
      if (step.all) return button(pool.length > 0, { op: 'trashField', uids: pool }, pool);
      if (!step.orHand) return choose(pool, step.count, { op: 'trashField', uids: picked });
      // « … or 1 card from your hand » : l'opération dépend de la carte choisie.
      const op: EffectOp = mine.hand.includes(picked[0]) ? { op: 'trash', uids: picked } : { op: 'trashField', uids: picked };
      return choose([...pool, ...mine.hand], step.count, op);
    }
    case 'trashSelf':
      return button(
        !!state.cards[uid] && (mine.characters.includes(uid) || mine.stage.includes(uid)) && (!step.minCost || currentCost(state, state.cards[uid]) >= step.minCost),
        { op: 'trashField', uids: [uid] },
      );
    case 'restOwn': {
      if (step.self) {
        const card = state.cards[uid];
        return button(!!card && !card.rested && !card.statuses?.includes('noRest'), { op: 'rest', uids: [uid] });
      }
      const don = step.don ? mine.cost.filter((u) => state.cards[u].cardId === DON_CARD_ID) : [];
      const pool = step.cards
        ? [...own, ...mine.stage].filter((u) => !(step.notSelf && u === uid))
        : step.leaderOrStage
          ? [...mine.leader, ...mine.stage]
          : step.leader
            ? mine.leader
            : mine.characters;
      // Le filtre porte sur les cartes, pas sur les DON!! proposées à leur place.
      const targets = [...pool.filter((u) => !step.filter || fits(u, step.filter)), ...don].filter((u) => !state.cards[u].rested);
      return choose(targets, step.count, { op: 'rest', uids: picked }, step.count);
    }
    case 'koOwn': {
      const targets = (step.stage ? mine.stage : mine.characters).filter(
        (u) => !(step.notSelf && u === uid) && (!step.filter || fits(u, step.filter)),
      );
      return choose(targets, step.count, { op: 'ko', uids: picked }, step.upTo ? 1 : step.count);
    }
    case 'restOpponentDon':
      return button(theirs.cost.some((u) => !state.cards[u].rested), { op: 'restOpponentDon', count: step.count });
    case 'costMod': {
      const pool = (step.side === 'own' ? mine.characters : theirs.characters).filter(
        (u) => !step.filter || (step.filter.maxCost !== undefined && Object.keys(step.filter).length === 1 ? costOk(state.cards[u], step.filter.maxCost) : fits(u, step.filter)),
      );
      const op = (uids: string[]): EffectOp => ({ op: 'costMod', uids, amount: step.amount, duration: step.duration });
      if (step.all) return button(pool.length > 0, op(pool), pool);
      return choose(pool, step.count, op(picked));
    }
    case 'millSelf':
      return button(mine.deck.length > 0, { op: 'mill', count: step.count });
    case 'lifePeek': {
      const side = selection.lifeSide ?? (step.own ? me : opponentOf(me));
      const hasLife = state.players[side].zones.life.length > 0;
      return buttons([
        move('top', hasLife, { op: 'lifePeek', owner: side, toBottom: false }),
        move('bottom', hasLife, { op: 'lifePeek', owner: side, toBottom: true }),
      ]);
    }
    case 'lifeOrder': {
      const side = selection.lifeSide ?? (step.opponent ? opponentOf(me) : me);
      const life = state.players[side].zones.life;
      const order = selection.order;
      const list = order && order.length === life.length && order.every((u) => life.includes(u)) ? order : life;
      return button(life.length > 0, { op: 'lifeOrder', owner: side, order: list }, list);
    }
    case 'lifeFaceDown':
      return button(true, { op: 'lifeFaceDown' });
    case 'changeTarget': {
      const targets = (step.self ? [uid] : step.leader ? own : mine.characters).filter((u) => {
        const data = getCard(state.cards[u].cardId);
        if (step.type && !mine.leader.includes(u) && !data?.subTypes.toLowerCase().includes(step.type.toLowerCase())) return false;
        return u !== state.battle?.target && (!step.name || (!!data && sameName(data.name, step.name) && (data.power ?? 0) >= (step.minPower ?? 0)));
      });
      return choose(state.battle ? targets : [], 1, { op: 'changeTarget', uid: picked[0] });
    }
    case 'basePower': {
      const base = (target: string, value: number): EffectOp => ({ op: 'basePower', uid: target, value, duration: step.duration });
      if (step.target === 'opponent') return pick(theirs.characters, 1, [move('apply', some, base(picked[0], step.value ?? 0))]);
      if (step.target === 'chosen') return pick(own, 1, [move('apply', some, base(picked[0], step.value ?? 0))]);
      if (step.target === 'named') {
        const named = own.filter((u) => sameName(getCard(state.cards[u].cardId)?.name ?? '', step.name ?? ''));
        return buttons([move('apply', named.length > 0, ...named.map((u) => base(u, step.value ?? 0)))], named);
      }
      const leader = mine.leader[0];
      const target = step.target === 'leader' ? (leader && (!step.filter || matchesFilter(getCard(state.cards[leader].cardId), step.filter)) ? leader : '') : uid;
      const oppLeader = theirs.leader[0];
      const attacker = state.battle ? state.cards[state.battle.attacker] : undefined;
      const value = step.copyAttacker
        ? attacker && currentPower(state, attacker) + (state.battle?.attackBonus ?? 0)
        : step.copyOpponentLeader ? (oppLeader ? currentPower(state, state.cards[oppLeader]) : undefined) : step.value;
      return { ...button(!!target && value !== undefined, base(target, value ?? 0)), value };
    }
    case 'copyPower':
      return pick(theirs.characters, 1, [
        move('apply', some, ...(some ? [{ op: 'basePower', uid, value: currentPower(state, state.cards[picked[0]]), duration: 'turn' } as EffectOp] : [])),
      ]);
    case 'swapPower': {
      const zones = step.side === 'own' ? mine : theirs;
      const pool = [...(step.leader ? zones.leader : []), ...zones.characters].filter((u) => !step.filter || fits(u, step.filter));
      return pick(pool, 2, [move('apply', picked.length === 2, { op: 'swapPower', uids: [picked[0], picked[1]], ...(step.battle ? { battle: true } : {}) })]);
    }
    case 'giveOppDon': {
      const available = theirs.cost.some((u) => state.cards[u].cardId === DON_CARD_ID && (!step.rested || state.cards[u].rested));
      return pick(theirs.characters, 1, [
        move('apply', some && available, { op: 'giveOppDon', target: picked[0], count: step.count, ...(step.rested ? { rested: true } : {}) }),
      ]);
    }
    case 'revealTop': {
      const deck = step.life ? mine.life : step.opponent ? theirs.deck : mine.deck;
      return button(deck.length > 0, { op: 'reveal', top: step.count, ...(step.opponent ? { opponent: true } : {}), ...(step.life ? { life: true } : {}) });
    }
    case 'revealHand': {
      const pool = mine.hand.filter((u) => matchesFilter(getCard(state.cards[u].cardId), step.filter));
      return choose(pool, step.count, { op: 'reveal', uids: picked }, step.count);
    }
    case 'revealOpponentHand':
      return button(theirs.hand.length > 0, { op: 'reveal', opponentHand: true, ...(step.count ? { random: { count: step.count, seed } } : {}) });
    case 'chooseCost':
      return button(true, { op: 'chooseCost', cost: selection.cost ?? 0 });
    case 'revealedToBottom': {
      const subject = pendingEffect()?.subject;
      return button(!!subject && mine.deck.includes(subject), { op: 'topBottom', top: [], bottom: subject ? [subject] : [] });
    }
    case 'status': {
      const statuses = [step.status, ...(step.also ? [step.also] : [])];
      const op = (uids: string[]): EffectOp => ({ op: 'status', uids, statuses, duration: step.duration, ...(step.battle ? { battle: true } : {}) });
      // « ne se redresse pas » : retiré à la phase de Redressement suivante, pas en fin de tour.
      if (step.self) return button(true, step.status === 'noRefresh' ? { op: 'noRefresh', uids: [uid] } : op([uid]));
      const pool = (
        step.side === 'own'
          ? own.filter((u) => ownOk(u, step.who))
          : [...(step.leader ? theirs.leader : []), ...(step.characters || !step.leader ? theirs.characters : [])]
      ).filter((u) => costOk(state.cards[u], step.maxCost, step.maxPower) && (!step.rested || state.cards[u].rested) && !(step.other && pendingEffect()?.targets?.includes(u)));
      // « rested Leader or up to 1 … Characters » : le Leader n'est pas soumis aux limites des Personnages.
      if (step.restedLeader) pool.unshift(...theirs.leader.filter((u) => state.cards[u].rested));
      // « None of your Characters can be K.O.'d … » : toutes les cartes visées d'un coup.
      if (step.all) return button(pool.length > 0, op(pool), pool);
      return choose(pool, step.count, op(picked));
    }
    case 'onTargets': {
      if (step.then === 'koSelf') return button(mine.characters.includes(uid), { op: 'ko', uids: [uid] });
      const memo = pendingEffect()?.targets ?? [];
      const characters = [...mine.characters, ...theirs.characters];
      const pool = (step.then === 'keyword' || step.then === 'power' ? [...mine.leader, ...theirs.leader, ...characters] : characters).filter((u) => costOk(state.cards[u], step.maxCost, step.maxPower));
      const op = (uids: string[]): EffectOp =>
        step.then === 'keyword'
          ? { op: 'keyword', uids, keywords: [step.keyword!], turns: step.turns ?? 0 }
          : step.then === 'noKO'
            ? { op: 'status', uids, statuses: ['noKO'], duration: 'turn' }
            : step.then === 'power'
              ? { op: 'power', uid: uids[0], uids, amount: step.amount ?? 0, battle: false }
              : step.then === 'bounce'
              ? { op: 'bounce', uids }
              : step.then === 'noRefresh'
              ? { op: 'noRefresh', uids }
              : step.then === 'bottom'
              ? { op: 'bottomDeck', uids }
              : { op: 'ko', uids };
      // La cible de l'étape précédente est connue : un seul coup ; sinon on la désigne (sauf `memoOnly`).
      if (memo.length || step.memoOnly) {
        const valid = memo.filter((u) => pool.includes(u));
        return { ...button(valid.length > 0, op(valid)), fixed: valid };
      }
      return choose(pool, 1, op(picked));
    }
    case 'fieldToLife': {
      const targets = [...(step.own ? [] : theirs.characters), ...mine.characters].filter(
        (u) => costOk(state.cards[u], step.maxCost) && (!step.filter || fits(u, step.filter)),
      );
      return pick(targets, step.count, [
        move('top', some, { op: 'fieldToLife', uids: picked, top: true, faceUp: step.faceUp }),
        ...(step.topOnly ? [] : [move('bottom', some, { op: 'fieldToLife', uids: picked, top: false, faceUp: step.faceUp })]),
      ]);
    }
    case 'powerZero': {
      // Malus égal à la puissance actuelle : la carte tombe à 0 pendant ce tour.
      const ops = picked.map((u): EffectOp => ({ op: 'power', uid: u, amount: -currentPower(state, state.cards[u]), battle: false }));
      return pick(theirs.characters, step.count, [move('apply', some, ...ops)]);
    }
    case 'selfToHand':
      return button(mine.trash.includes(uid), { op: 'fromTrash', uids: [uid] });
    case 'noPlayCharacters':
      return button(true, { op: 'noPlayCharacters', minCost: step.minCost });
    case 'selfBan':
      return button(true, { op: 'selfBan', ban: step.ban });
    case 'restDonNext':
      return button(true, { op: 'restDonNext', count: step.count });
    case 'revealTrigger': {
      const pool = mine.hand.filter((u) => {
        const data = getCard(state.cards[u].cardId);
        return matchesFilter(data, step.filter) && hasTiming(data, 'Trigger');
      });
      return choose(pool, 1, { op: 'revealTrigger', uid: picked[0] });
    }
    case 'unblockableSelect':
      return choose(
        (step.leader ? own : mine.characters).filter((u) => fits(u, step.filter)),
        1,
        { op: 'keyword', uids: picked, keywords: ['Unblockable'], turns: 0 },
      );
    case 'koShield':
      return button(true, { op: 'koShield', count: step.count });
    case 'negateOnPlay':
      return button(true, { op: 'negateOnPlay' });
    case 'winGame':
      return button(true, { op: 'winGame' });
    case 'delayed':
      return button(true, { op: 'delay', when: step.when, text: step.text });
    case 'noBlocker':
      return button(!!state.battle, { op: 'noBlocker', maxPower: step.maxPower, maxCost: step.maxCost, minPower: step.minPower });
    case 'shuffleDeck':
      return button(true, { op: 'shuffle', seed });
    case 'powerOwn':
    case 'powerOpponent': {
      const pool =
        step.kind === 'powerOwn'
          ? step.self
            ? own.filter((u) => u === uid)
            : own
                .filter((u) => ownOk(u, step.who))
                .filter((u) => step.maxBasePower === undefined || (getCard(state.cards[u].cardId)?.power ?? 0) <= step.maxBasePower)
          : [
              // « Give up to 1 Character +/− power » : n'importe quel Personnage.
              ...(step.any ? mine.characters : []),
              // Malus : seulement les cibles écrites sur la carte (« Characters » exclut le Leader).
              ...(step.leader || step.characters === undefined ? theirs.leader : []),
              ...(step.characters !== false ? theirs.characters : []),
            ]
              .filter((u) => step.kind !== 'powerOpponent' || costOk(state.cards[u], step.maxCost))
              .filter((u) => step.kind !== 'powerOpponent' || !step.withDon || state.cards[u].attachedDon.length > 0)
              .filter((u) => step.kind !== 'powerOpponent' || !step.attribute || matchesFilter(withGained(getCard(state.cards[u].cardId), state.cards[u]), { attribute: step.attribute }));
      const battle = step.kind === 'powerOwn' ? step.duration === 'battle' : !!step.battle;
      const duration = step.long;
      // « +1000 power per 1 cost on the revealed card » (OP15-119).
      const revealed = pendingEffect()?.subject;
      const subject = revealed ? getCard(state.cards[revealed].cardId) : undefined;
      // « for every … » : cartes de ce type sur mon terrain, DON!! de cette carte, Personnages renvoyés.
      let times = 1;
      if (step.kind === 'powerOwn') {
        if (step.perSubjectCost) times = subject?.cost ?? 0;
        if (step.perReturned) times = pendingEffect()?.returned ?? 0;
      } else {
        if (step.perField) times = [...mine.leader, ...mine.characters, ...mine.stage].filter((u) => matchesOnField(state, state.cards[u], step.perField!)).length;
        if (step.perOwnDon) times = state.cards[uid]?.attachedDon.length ?? 0;
      }
      const amount = step.amount * times;
      // « Your Leader and all of your Characters » : un seul coup, appliqué à toutes les cartes visées.
      if (step.all) return button(pool.length > 0, { op: 'power', uid: pool[0], uids: pool, amount, battle, duration }, pool);
      return choose(pool, Math.max(1, step.count ?? 1), { op: 'power', uid: picked[0], uids: picked, amount, battle, duration });
    }
    case 'search': {
      const looked = mine.deck.slice(0, step.look);
      const rest = looked.filter((u) => !picked.includes(u));
      const order = bottom.filter((u) => rest.includes(u));
      const restMode = step.rest ?? 'bottom';
      const op: EffectOp = {
        op: 'search',
        take: picked,
        look: step.look,
        bottom: order,
        dest: step.dest,
        rest: restMode,
        ...(step.rested ? { rested: true } : {}),
        ...(step.faceUp ? { faceUp: true } : {}),
        ...(step.reveal ? { reveal: true } : {}),
        // « top or bottom » : les cartes non marquées « dessous » reviennent dessus.
        top: restMode === 'topOrBottom' ? rest.filter((u) => !order.includes(u)) : undefined,
      };
      const finalOp: EffectOp = restMode === 'topOrBottom' || step.dest === 'play' || restMode !== 'bottom' ? op : { ...op, top: undefined };
      return {
        pool: looked,
        max: step.take,
        canPick: (u) => picked.includes(u) || (matchesFilter(getCard(state.cards[u].cardId), step.filter) && fitsPick(u, step.take, step.filter)),
        moves: [move('apply', true, finalOp)],
      };
    }
    case 'playFromDeck': {
      // Seules les cartes de la zone qui correspondent à l'effet sont proposées (l'effet lui-même exclu).
      const from = step.from ?? 'deck';
      const pool = from === 'deckOrTrash' ? [...mine.deck, ...mine.trash] : from === 'handOrTrash' ? [...mine.hand, ...mine.trash] : mine[from];
      // « a different color than the returned Character », « the same card name as the trashed card ».
      const memo = pendingEffect();
      const returned = step.otherColor ? getCard(state.cards[memo?.targets?.[0] ?? '']?.cardId ?? '') : undefined;
      const trashed = step.sameAsTrashed ? (memo?.trashedCards ?? []).map((u) => getCard(state.cards[u].cardId)?.name ?? '') : undefined;
      const matching = pool.filter((u) => {
        const data = getCard(state.cards[u].cardId);
        if (u === uid || !matchesFilter(data, step.filter)) return false;
        if (step.otherColor && (!returned || !data || data.colors.some((c) => returned.colors.includes(c)))) return false;
        return !trashed || trashed.some((n) => sameName(n, data?.name ?? ''));
      });
      return pick(
        matching,
        step.count,
        [
          move('apply', step.cost ? picked.length === step.count : from.startsWith('deck') || some, { op: 'playFromDeck', uids: picked, seed, from, ...(step.rested ? { rested: true } : {}) }),
          ...(step.orLife ? [move('life', some, { op: 'toLife', uids: picked, faceUp: true })] : []),
        ],
        (u) => fitsPick(u, step.count, step.filter),
      );
    }
    case 'playSelf': {
      const at = (['trash', 'hand', 'life', 'deck'] as const).find((z) => mine[z].includes(uid));
      return button(!!at, { op: 'playSelf', uid, ...(step.rested ? { rested: true } : {}) });
    }
    case 'restDon': {
      const active = mine.cost.filter((u) => !state.cards[u].rested);
      if (step.upTo) return button(active.length > 0, { op: 'restDon', count: selection.amount ?? active.length }, active);
      return button(active.length >= step.count, { op: 'restDon', count: step.count }, active);
    }
    case 'setActive': {
      if (step.orSelf) {
        const rested = [uid, ...mine.cost].filter((u) => state.cards[u]?.rested);
        return choose(rested, 1, { op: 'setActive', uids: picked });
      }
      if (step.self || step.don) {
        const rested = step.self ? [uid].filter((u) => state.cards[u]?.rested) : mine.cost.filter((u) => state.cards[u].rested).slice(0, step.count);
        return button(rested.length > 0, { op: 'setActive', uids: rested }, rested);
      }
      const targets = (step.leader ? mine.leader : [...mine.leader, ...mine.characters, ...mine.stage]).filter(
        (u) => state.cards[u].rested && (!step.filter || fits(u, step.filter)),
      );
      if (step.all || step.leader) return button(targets.length > 0, { op: 'setActive', uids: targets }, targets);
      return choose(targets, step.count, { op: 'setActive', uids: picked });
    }
    case 'life': {
      if (step.action === 'handToLife') {
        const place = (bottomCard: boolean): EffectOp => ({ op: 'life', action: 'handToLife', count: picked.length, uids: picked, bottom: bottomCard, faceUp: step.faceUp, reveal: step.reveal });
        return pick(
          mine.hand.filter((u) => !step.filter || matchesFilter(getCard(state.cards[u].cardId), step.filter)),
          step.count,
          [move('apply', some, place(false)), ...(step.bottomAllowed ? [move('bottom', some, place(true))] : [])],
        );
      }
      const source =
        step.action === 'deckToLife' ? mine.deck : step.action === 'opponentLifeToHand' || step.action === 'opponentLifeTrash' ? theirs.life : mine.life;
      const apply = (bottomCard: boolean): EffectOp => ({ op: 'life', action: step.action, count: step.count, bottom: bottomCard });
      return buttons([
        move('apply', source.length > 0, apply(false)),
        ...((step.action === 'lifeToHand' || step.action === 'lifeTrash') && step.bottomAllowed ? [move('bottom', source.length > 0, apply(true))] : []),
      ]);
    }
    case 'opponentHand':
      return button((step.own ? mine : theirs).hand.length > 0, {
        op: 'opponentHand', count: step.count, dest: step.dest, chooser: step.chooser, seed, optional: step.optional, own: step.own,
      });
    case 'opponentTrashToDeck':
      return button(theirs.trash.length > 0, { op: 'opponentTrashToDeck', count: step.count, category: step.filter?.category });
    case 'oppLifeToBottom':
      return button(theirs.life.length > 0, { op: 'oppLifeToBottom', count: step.count });
    case 'moveDon':
      return choose(
        mine.characters.filter((u) => ownOk(u, step.who, false)),
        1,
        { op: 'moveDon', target: picked[0], count: step.count },
      );
    case 'giveAnyDon': {
      // La DON!! vient de la zone de coût du propriétaire de la cible (épuisée d'abord pour moi).
      const free = (zones: typeof mine) => zones.cost.filter((u) => state.cards[u].cardId === DON_CARD_ID);
      const pool = [...(free(mine).length ? own : []), ...(free(theirs).length ? [...theirs.leader, ...theirs.characters] : [])];
      const target = picked[0];
      const op: EffectOp = own.includes(target)
        ? { op: 'giveDon', target, count: step.count, ...(free(mine).some((u) => state.cards[u].rested) ? {} : { active: true }) }
        : { op: 'giveOppDon', target, count: step.count };
      return pick(pool, 1, [move('apply', some, op)]);
    }
    case 'peekOpponentDeck':
      return button(theirs.deck.length > 0, { op: 'peekDeck' }, theirs.deck.slice(0, 1));
    case 'costZero': {
      const targets = theirs.characters.filter((u) => !getCard(state.cards[u].cardId)?.text.trim());
      return pick(targets, step.count, [
        move('apply', some, ...(some ? [{ op: 'costMod', uids: picked, amount: -currentCost(state, state.cards[picked[0]]), duration: 'turn' } as EffectOp] : [])),
      ]);
    }
    case 'discount':
      return button(true, { op: 'discount', filter: step.filter, minCost: step.minCost, amount: step.amount });
    case 'playPair': {
      const cost = (u: string) => getCard(state.cards[u].cardId)?.cost ?? 0;
      const pool = mine[step.from].filter((u) => matchesFilter(getCard(state.cards[u].cardId), step.filter));
      // Deux cartes : l'une doit respecter le second plafond de coût.
      const canAdd = (u: string) => step.secondMaxCost === undefined || picked.length === 0 || Math.min(cost(u), ...picked.map(cost)) <= step.secondMaxCost;
      const restable = picked.length === 2 ? picked.filter((u) => step.restedMaxCost === undefined || cost(u) <= step.restedMaxCost) : [];
      return pick(
        pool,
        2,
        [
          ...(picked.length === 1 ? [move('apply', true, { op: 'playPair', uids: picked })] : []),
          ...restable.map((u) => move(`rested:${u}`, true, { op: 'playPair', uids: picked, rested: u })),
        ],
        canAdd,
      );
    }
    case 'trashFaceUpLife':
      return button(true, { op: 'trashFaceUpLife' }, mine.life.filter((u) => state.cards[u].faceUp));
    case 'toLife': {
      const matching = [...(step.from === 'trash' ? [] : mine.hand), ...mine.trash].filter((u) => matchesFilter(getCard(state.cards[u].cardId), step.filter));
      return choose(matching, step.count, { op: 'toLife', uids: picked, faceUp: step.faceUp });
    }
    case 'lifeToDeck':
      return choose(mine.life, step.count, { op: 'lifeToDeck', uids: picked });
    case 'lifeFlip': {
      const flip = (u: string): EffectOp => ({ op: 'lifeFlip', uid: u, faceUp: step.faceUp });
      if (step.where === 'any') {
        return pick(mine.life.filter((u) => state.cards[u].faceUp !== step.faceUp), 1, [move('apply', some, flip(picked[0]))]);
      }
      // Plusieurs Vies : toutes celles du dessus, d'un coup (« turn 2 cards … face-up »).
      if ((step.count ?? 1) > 1) {
        const cards = mine.life.slice(0, step.count);
        const ok = cards.length === step.count && cards.every((u) => state.cards[u].faceUp !== step.faceUp);
        return buttons([move('top', ok, ...cards.map(flip))]);
      }
      const top = mine.life[0];
      const last = mine.life[mine.life.length - 1];
      return buttons([
        move('top', !!top && state.cards[top].faceUp !== step.faceUp, flip(top)),
        ...(step.where === 'topOrBottom' ? [move('bottom', !!last && state.cards[last].faceUp !== step.faceUp, flip(last))] : []),
      ]);
    }
    case 'playRevealed': {
      const subject = pendingEffect()?.subject;
      const matches = !!subject && matchesFilter(getCard(state.cards[subject].cardId), step.filter);
      return {
        ...button(matches && (mine.deck.includes(subject!) || mine.life.includes(subject!)), { op: 'playRevealed', uid: subject ?? '', rested: step.rested }),
        subject,
      };
    }
    case 'bottomOwn': {
      const others = mine.characters.filter((u) => u !== uid);
      return button(others.length > 0, { op: 'bottomDeck', uids: others }, others);
    }
    case 'extraTurn':
      return button(true, { op: 'extraTurn' });
    case 'searchDeck':
      return choose(mine.deck.filter((u) => matchesFilter(getCard(state.cards[u].cardId), step.filter)), step.count, { op: 'searchDeck', uids: picked });
    case 'handRedraw':
      return button(mine.hand.length > 0, { op: 'handRedraw', ...(step.shuffle ? { seed } : {}) });
    case 'opponentReturns':
    case 'opponentPlays': {
      // La main adverse est filtrée sans être montrée : seul l'adversaire voit les cartes proposées.
      const candidates =
        step.kind === 'opponentReturns'
          ? theirs.characters.filter((u) => (!step.active || !state.cards[u].rested) && costOk(state.cards[u], step.maxCost))
          : theirs.hand.filter((u) => matchesFilter(getCard(state.cards[u].cardId), step.filter));
      return button(step.kind === 'opponentReturns' ? candidates.length > 0 : theirs.hand.length > 0, {
        op: 'opponentChoice', count: step.count, dest: step.kind === 'opponentPlays' ? 'play' : step.bottom ? 'fieldBottom' : 'bounce', uids: candidates,
      });
    }
    case 'pickOpponentTrash':
      return choose(theirs.trash, step.count, { op: 'pickOpponentTrash', uids: picked });
    case 'trashToDeck': {
      const matching = mine.trash.filter((u) => !step.filter || matchesFilter(getCard(state.cards[u].cardId), step.filter));
      return pick(matching, step.count, [
        move('apply', step.upTo ? some : picked.length === step.count, { op: 'trashToDeck', uids: picked, ...(step.shuffle ? { seed } : {}) }),
      ]);
    }
    case 'opponentHandToDeck':
      return button(theirs.hand.length > 0, { op: 'opponentHandToDeck', seed });
    case 'activateEvent': {
      const matching = mine[step.from ?? 'hand'].filter((u) => !step.filter || matchesFilter(getCard(state.cards[u].cardId), step.filter));
      return pick(matching, step.count, [move('apply', picked.length === 1, { op: 'activateEvent', uid: picked[0] })]);
    }
    case 'fromTrash': {
      const matching = mine.trash.filter((u) => matchesFilter(getCard(state.cards[u].cardId), step.filter));
      return choose(matching, step.count, { op: 'fromTrash', uids: picked }, 1, (u) => fitsPick(u, step.count, step.filter));
    }
    case 'bottomDeck': {
      if (step.self) return button(mine.characters.includes(uid) || (!!step.cost && mine.stage.includes(uid)), { op: 'bottomDeck', uids: [uid] });
      const zone = step.stage ? 'stage' : 'characters';
      const pool = [...(step.own ? [] : theirs[zone]), ...(step.opponentOnly ? [] : mine[zone])].filter(
        (u) => !(step.notSelf && u === uid) && costOk(state.cards[u], step.maxCost, step.maxPower) && (!step.filter || fits(u, step.filter)),
      );
      if (step.all) return button(pool.length > 0, { op: 'bottomDeck', uids: pool }, pool);
      return choose(pool, step.count, { op: 'bottomDeck', uids: picked });
    }
    case 'lookTopOrBottom': {
      const looked = mine.deck.slice(0, step.look);
      return button(true, { op: 'topBottom', top: looked.filter((u) => !bottom.includes(u)), bottom }, looked);
    }
  }
}
