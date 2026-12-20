// Effets de cartes automatisés (mode assisté) : « un mot-clé = une automatisation ou une règle ».
//
// Le texte anglais de chaque carte (`data/cards.json`) est découpé en mots-clés ([Rush], [On Summon],
// [When Attacking], [Activate: Main], [Once Per Turn], [Your Turn], [Recovery], [SUPPORT]…) puis en
// formules connues (« K.O. the chosen card », « Summon this card », « Negate that card »…), chacune
// traduite en une opération du moteur (`Op`). Une formule inconnue devient une opération `manual` :
// le journal demande de l'appliquer à la main. L'inventaire et la fiabilité sont dans
// docs/REGLES.md, section 8 ; `cardRules(id).manual` liste ce qui reste à la main pour une carte.

import { cardDef, isCharacter, isEx, type CardDef } from './catalog';
import { drawCards, knockOut, log, moveTo, setLife } from './ops';
import {
  allCharacters,
  allLeadersAndCharacters,
  cardName,
  currentPower,
  findCardLocation,
  isOnField,
  opponentOf,
} from './queries';
import { resolveRules } from '../rules/config';
import type { ChainLink, GameState, PendingChoice, PlayerId, ZoneId } from './types';

// ---------- Forme des effets ----------

/** Moment d'une capacité imprimée. */
export type Trigger = 'activateMain' | 'onSummon' | 'whenAttacking';

/** « Choose … » : cartes à désigner. */
export interface TargetSpec {
  min: number;
  max: number;
  what: 'character' | 'leaderOrCharacter';
  rested?: boolean;
  nonEx?: boolean;
  text: string;
}

/** Condition sur une carte : un des noms ou des types, et éventuellement « non-EX ». */
export interface Cond {
  names: string[];
  traits: string[];
  nonEx: boolean;
  /** « card with the same name as this card ». */
  sameName?: boolean;
}

export type Op =
  | { k: 'summonSelf' }
  | { k: 'interrupt' }
  | { k: 'negateLink' }
  | { k: 'koAll' }
  | { k: 'koChosen' }
  | { k: 'gainLife'; n: number }
  | { k: 'loseLife'; n: number }
  | { k: 'bounceChosen' }
  | { k: 'doubleChosen' }
  | { k: 'shieldChosen' }
  | { k: 'chakraLock' }
  | { k: 'powChosen'; n: number }
  | { k: 'draw'; n: number }
  | { k: 'putBack'; n: number }
  | { k: 'reveal'; cond: Cond; then: 'summon' | 'noAttackChosen' }
  | { k: 'noAttackChosen' }
  | { k: 'lookTop' }
  | { k: 'summonFrom'; zones: ZoneId[]; cond: Cond; max: number; optional: boolean; negated: boolean }
  | { k: 'teamUp'; names: string[]; pow: number; dmg: number }
  | { k: 'manual'; text: string }
  // Suites internes d'un choix en attente.
  | { k: '_summonChosen'; negated: boolean }
  | { k: '_toDeckTop' }
  | { k: '_toDeckBottom' };

export interface Effect {
  text: string;
  /** Coût en Chakra payé à l'activation (« Flip N of your CHAKRA face-down »). */
  cost: number;
  choose?: TargetSpec;
  ops: Op[];
}

export interface Ability extends Effect {
  trigger: Trigger;
  once: boolean;
}

export interface CardRules {
  /** Mots-clés trouvés sur la carte (sans crochets). */
  keywords: string[];
  rush: boolean;
  cannotNormalSummon: boolean;
  /** [Your Turn] « If this Character has N or more power, this Character gains [Rush] ». */
  rushAtPower?: number;
  hasRecovery: boolean;
  abilities: Ability[];
  support?: Effect;
  /** [Summon Requirements] d'un EX, ou null si le texte n'est pas reconnu. */
  requirements?: Requirement[] | null;
  /** Morceaux de texte non automatisés (à appliquer à la main). */
  manual: string[];
}

export interface Requirement {
  count: number;
  trait?: string;
  minPower?: number;
}

// ---------- Analyse du texte ----------

const KEYWORD = /^\[(Activate: Main|Once Per Turn|On Summon|When Attacking|Your Turn|Recovery|Rush)\]\s*/;

function parseCond(text: string): Cond {
  return {
    names: [...text.matchAll(/\[([^\]]+)\]/g)].map((m) => m[1]),
    traits: [...text.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]),
    nonEx: /non-EX|other than an EX/i.test(text),
    sameName: /same name as this card/i.test(text) || undefined,
  };
}

/** Formules reconnues, essayées dans l'ordre à la position courante du texte. */
const PHRASES: [RegExp, (m: RegExpExecArray) => Op][] = [
  [/Summon this card/iy, () => ({ k: 'summonSelf' })],
  [/interrupt that attack/iy, () => ({ k: 'interrupt' })],
  [/Negate that card/iy, () => ({ k: 'negateLink' })],
  [/K\.O\. all Characters/iy, () => ({ k: 'koAll' })],
  [/K\.O\. the chosen cards?/iy, () => ({ k: 'koChosen' })],
  [/you gain (\d+) Life/iy, (m) => ({ k: 'gainLife', n: +m[1] })],
  [/reduce your life by (\d+)/iy, (m) => ({ k: 'loseLife', n: +m[1] })],
  [/Return the chosen card to the owner's hand/iy, () => ({ k: 'bounceChosen' })],
  [/the chosen card's power is doubled during this turn/iy, () => ({ k: 'doubleChosen' })],
  [/the chosen card will not be affected by your opponent's Support effects during this turn/iy, () => ({ k: 'shieldChosen' })],
  [/from this turn until the end of your next turn's End Phase, you cannot turn your CHAKRA face-up/iy, () => ({ k: 'chakraLock' })],
  [/The chosen card gets \+(\d+) power during this turn/iy, (m) => ({ k: 'powChosen', n: +m[1] })],
  [/Draw (\d+) cards?/iy, (m) => ({ k: 'draw', n: +m[1] })],
  [/look at the top card of your deck and place it on the top or bottom of your deck/iy, () => ({ k: 'lookTop' })],
  [/place (\d+) cards? from your hand on the top of your deck/iy, (m) => ({ k: 'putBack', n: +m[1] })],
  [
    /Reveal the top card of your deck, and if the revealed card (?:is|has) (.+?), (summon that card|the chosen card cannot attack during your opponent's next turn)/iy,
    (m) => ({ k: 'reveal', cond: parseCond(m[1]), then: /^summon/i.test(m[2]) ? 'summon' : 'noAttackChosen' }),
  ],
  [/the chosen card cannot attack during your opponent's next turn/iy, () => ({ k: 'noAttackChosen' })],
  [
    /Summon (up to )?(\d+) (.+?) from your (deck or trash|trash|deck)( with its effects negated)?(?=\.|$)/iy,
    (m) => ({
      k: 'summonFrom',
      optional: !!m[1],
      max: +m[2],
      cond: parseCond(m[3]),
      zones: m[4].toLowerCase() === 'deck or trash' ? ['deck', 'trash'] : [m[4].toLowerCase() as ZoneId],
      negated: !!m[5],
    }),
  ],
  [
    /If you have ((?:\[[^\]]+\](?: and )?)+) on your field, this Character, .+? gain \[Rush\] and \+(\d+) power\/\+(\d+) damage during this turn/iy,
    (m) => ({ k: 'teamUp', names: [...m[1].matchAll(/\[([^\]]+)\]/g)].map((x) => x[1]), pow: +m[2], dmg: +m[3] }),
  ],
];

const CONNECTOR = /\s*(?:[,.;:]|\band\b|\bThen\b,?)\s*/iy;

function parseBody(text: string): Effect {
  let rest = text.trim();
  let cost = 0;
  const flip = /^Flip (\d+) of your CHAKRA face-down and choose /i.exec(rest);
  if (flip) {
    cost = +flip[1];
    rest = 'Choose ' + rest.slice(flip[0].length);
  }
  let choose: TargetSpec | undefined;
  const c = /^Choose (up to )?(\d+) (rested )?(non-EX )?(Leader or Character|Characters?)\s*:\s*/i.exec(rest);
  if (c) {
    const n = +c[2];
    choose = {
      min: c[1] ? 0 : n,
      max: n,
      what: /Leader/i.test(c[5]) ? 'leaderOrCharacter' : 'character',
      rested: !!c[3] || undefined,
      nonEx: !!c[4] || undefined,
      text: c[0].replace(/:\s*$/, ''),
    };
    rest = rest.slice(c[0].length);
  }
  const ops: Op[] = [];
  let i = 0;
  while (i < rest.length) {
    let matched = false;
    for (const [re, build] of PHRASES) {
      re.lastIndex = i;
      const m = re.exec(rest);
      if (m) {
        ops.push(build(m));
        i = re.lastIndex;
        matched = true;
        break;
      }
    }
    if (matched) continue;
    CONNECTOR.lastIndex = i;
    const sep = CONNECTOR.exec(rest);
    if (sep && sep[0].length > 0) {
      i = CONNECTOR.lastIndex;
      continue;
    }
    // Formule inconnue : jusqu'à la fin de la phrase, à la main.
    const end = rest.indexOf('.', i);
    const piece = rest.slice(i, end < 0 ? rest.length : end + 1).trim();
    ops.push({ k: 'manual', text: piece });
    i = end < 0 ? rest.length : end + 1;
  }
  return { text, cost, choose, ops };
}

export function parseRequirements(text: string | undefined): Requirement[] | null {
  const m = /^Place (.+) in your trash\.?$/i.exec(text?.trim() ?? '');
  if (!m) return null;
  const reqs: Requirement[] = [];
  for (const part of m[1].split(/\s+and\s+/)) {
    const r = /^(\d+) of your (?:\{(.+?)\} type )?Characters?(?: with (\d+) or more power)?$/i.exec(part.trim());
    if (!r) return null;
    reqs.push({ count: +r[1], trait: r[2], minPower: r[3] ? +r[3] : undefined });
  }
  return reqs;
}

function analyse(def: CardDef): CardRules {
  const rules: CardRules = { keywords: [], rush: false, cannotNormalSummon: false, hasRecovery: false, abilities: [], manual: [] };
  for (const line of def.text ?? []) {
    let body = line.trim();
    const kws: string[] = [];
    for (let m = KEYWORD.exec(body); m; m = KEYWORD.exec(body)) {
      kws.push(m[1]);
      body = body.slice(m[0].length);
    }
    rules.keywords.push(...kws);
    if (/^(This card )?cannot be summoned normally\.?$/i.test(body)) {
      rules.cannotNormalSummon = true;
      rules.keywords.push('Cannot be summoned normally');
      continue;
    }
    if (kws.includes('Rush') && !body) {
      rules.rush = true;
      continue;
    }
    if (kws.includes('Recovery')) {
      // Règle du jeu (action `recovery`), pas un effet à analyser.
      rules.hasRecovery = true;
      continue;
    }
    if (kws.includes('Your Turn')) {
      const r = /^If this Character has (\d+) or more power, this Character gains \[Rush\]\.?$/i.exec(body);
      if (r) rules.rushAtPower = +r[1];
      else rules.manual.push(line);
      continue;
    }
    const trigger: Trigger | null = kws.includes('Activate: Main')
      ? 'activateMain'
      : kws.includes('On Summon')
        ? 'onSummon'
        : kws.includes('When Attacking')
          ? 'whenAttacking'
          : null;
    if (!trigger) {
      if (body && !/^When using Chakra|^You may rest this card to summon/i.test(body)) rules.manual.push(line);
      continue;
    }
    const effect = parseBody(body);
    rules.abilities.push({ ...effect, trigger, once: kws.includes('Once Per Turn') });
    for (const op of effect.ops) if (op.k === 'manual') rules.manual.push(op.text);
  }
  if (def.support) {
    rules.keywords.push('SUPPORT');
    rules.support = parseBody(def.support.text);
    for (const op of rules.support.ops) if (op.k === 'manual') rules.manual.push(op.text);
  }
  if (def.summonRequirements) {
    rules.keywords.push('Summon Requirements');
    rules.requirements = parseRequirements(def.summonRequirements);
    if (!rules.requirements) rules.manual.push(def.summonRequirements);
  }
  return rules;
}

const cache = new Map<string, CardRules>();
const EMPTY: CardRules = { keywords: [], rush: false, cannotNormalSummon: false, hasRecovery: false, abilities: [], manual: [] };

/** Règles automatisées d'une carte imprimée (analyse mise en cache). */
export function cardRules(cardId: string): CardRules {
  const def = cardDef(cardId);
  if (!def) return EMPTY;
  const key = `${cardId}|${def.name}|${(def.text ?? []).join('|')}|${def.support?.text ?? ''}`;
  let r = cache.get(key);
  if (!r) cache.set(key, (r = analyse(def)));
  return r;
}

// ---------- Requêtes ----------

export function matches(def: CardDef | undefined, cond: Cond, sourceName?: string): boolean {
  if (!def || !isCharacter(def)) return false;
  if (cond.nonEx && isEx(def)) return false;
  if (cond.sameName) return def.name === sourceName;
  if (!cond.names.length && !cond.traits.length) return true;
  return cond.names.includes(def.name) || (def.traits ?? []).some((t) => cond.traits.includes(t));
}

/** [Rush] : imprimé, gagné ce tour par un effet, ou [Your Turn] selon la POW. */
export function hasRush(state: GameState, uid: string): boolean {
  const card = state.cards[uid];
  if (!card) return false;
  if (card.rushTurn === state.turn.number) return true;
  if (card.negated) return false;
  const r = cardRules(card.cardId);
  if (r.rush) return true;
  return r.rushAtPower !== undefined && state.turn.activePlayer === card.owner && currentPower(state, uid) >= r.rushAtPower;
}

/** Cartes désignables pour un « Choose … ». */
export function targetCandidates(state: GameState, spec: TargetSpec): string[] {
  const pool = spec.what === 'character' ? allCharacters(state) : allLeadersAndCharacters(state);
  return pool.filter((uid) => {
    const card = state.cards[uid];
    if (spec.rested && !card.rested) return false;
    if (spec.nonEx && isEx(cardDef(card.cardId))) return false;
    return true;
  });
}

/** Raison du refus d'un choix de cibles, ou null. */
export function checkTargets(state: GameState, spec: TargetSpec | undefined, targets: readonly string[] | undefined): string | null {
  const list = targets ?? [];
  if (!spec) return list.length ? "cet effet ne choisit pas de carte" : null;
  if (new Set(list).size !== list.length) return 'une même carte choisie deux fois';
  const candidates = targetCandidates(state, spec);
  const needed = Math.min(spec.min, candidates.length);
  if (list.length < needed || list.length > spec.max) {
    return spec.min === spec.max ? `choisis ${spec.max} carte(s)` : `choisis de ${spec.min} à ${spec.max} carte(s)`;
  }
  if (list.some((uid) => !candidates.includes(uid))) return `cible non valable (${spec.text})`;
  return null;
}

/** Les [Summon Requirements] sont-ils remplis par ces Personnages envoyés à la défausse ? */
export function requirementsMet(state: GameState, player: PlayerId, reqs: readonly Requirement[], sacrifices: readonly string[]): boolean {
  const slots = reqs.flatMap((r) => Array<Requirement>(r.count).fill(r));
  if (sacrifices.length !== slots.length || new Set(sacrifices).size !== sacrifices.length) return false;
  if (sacrifices.some((uid) => !state.players[player].zones.characters.includes(uid))) return false;
  const fits = (uid: string, r: Requirement) =>
    (!r.trait || (cardDef(state.cards[uid].cardId)?.traits ?? []).includes(r.trait)) &&
    (r.minPower === undefined || currentPower(state, uid) >= r.minPower);
  const assign = (i: number, used: Set<string>): boolean => {
    if (i === slots.length) return true;
    return sacrifices.some((uid) => !used.has(uid) && fits(uid, slots[i]) && assign(i + 1, new Set([...used, uid])));
  };
  return assign(0, new Set());
}

// ---------- Application ----------

export interface Ctx {
  player: PlayerId;
  source: string;
  chosen: string[];
  /** Effet de Soutien (pour « not affected by your opponent's Support effects »). */
  fromSupport: boolean;
  link?: ChainLink;
}

/** La carte subit-elle cet effet ? (protection de Suigetsu) */
function affected(state: GameState, uid: string, ctx: Ctx): boolean {
  const shield = state.cards[uid]?.shield;
  return !(ctx.fromSupport && shield && shield.turn === state.turn.number && shield.against === ctx.player);
}

/**
 * Fait apparaître un Personnage par un effet (pas la carte Apparition) ; déclenche ses [On Summon]
 * sauf si ses effets sont annulés. Sans place (5 Personnages en mode assisté) : un Soutien (« Summon
 * this card ») part à la défausse comme après usage ; une carte du deck ou de la défausse y reste [?].
 */
export function summonCharacter(state: GameState, uid: string, opts: { negated?: boolean } = {}): boolean {
  const card = state.cards[uid];
  if (!card) return false;
  const zones = state.players[card.owner].zones;
  if (state.settings.assisted && zones.characters.length >= resolveRules(state.settings.rules).characterLimit) {
    const from = findCardLocation(state, uid)?.zone;
    if (from === 'support' || from === 'hand') {
      moveTo(state, uid, 'trash', true);
      log(state, card.owner, `${cardName(state, uid)} n'a pas de place : à la défausse`);
    } else {
      log(state, card.owner, `${cardName(state, uid)} n'a pas de place (${resolveRules(state.settings.rules).characterLimit} Personnages) : reste où il est`);
    }
    return false;
  }
  moveTo(state, uid, 'characters', true);
  card.playedTurn = state.turn.number;
  if (opts.negated) card.negated = true;
  log(state, card.owner, `fait apparaître ${cardName(state, uid)}${opts.negated ? ' (effets annulés)' : ''}`);
  fireTrigger(state, uid, 'onSummon');
  return true;
}

/** Déclenche les capacités d'un moment ([On Summon], [When Attacking]) d'une carte en jeu. */
export function fireTrigger(state: GameState, uid: string, trigger: Trigger): void {
  const card = state.cards[uid];
  if (!card || card.negated) return;
  for (const ability of cardRules(card.cardId).abilities) {
    if (ability.trigger !== trigger) continue;
    log(state, card.owner, `[${trigger === 'onSummon' ? 'On Summon' : 'When Attacking'}] ${cardName(state, uid)}`);
    if (ability.choose) {
      const candidates = targetCandidates(state, ability.choose);
      if (!candidates.length) {
        log(state, card.owner, 'aucune carte à choisir : effet sans suite');
        continue;
      }
      ask(state, {
        player: card.owner,
        source: uid,
        prompt: ability.text,
        candidates,
        min: Math.min(ability.choose.min, candidates.length),
        max: ability.choose.max,
        then: ability.ops,
      });
    } else {
      runOps(state, ability.ops, { player: card.owner, source: uid, chosen: [], fromSupport: false });
    }
  }
}

/** « cannot attack during your opponent's next turn ». */
function noAttack(state: GameState, me: PlayerId, uids: string[]): void {
  const turn = state.turn.activePlayer === me ? state.turn.number + 1 : state.turn.number + 2;
  for (const uid of uids) {
    state.cards[uid].cannotAttackTurn = turn;
    log(state, me, `${cardName(state, uid)} ne pourra pas attaquer au prochain tour adverse`);
  }
}

function ask(state: GameState, choice: PendingChoice): void {
  state.pending = [...(state.pending ?? []), choice];
}

/** Applique les opérations d'un effet, dans l'ordre ; un choix à faire met la suite en attente. */
export function runOps(state: GameState, ops: readonly Op[], ctx: Ctx): void {
  const me = ctx.player;
  const turn = state.turn.number;
  const chosen = () => ctx.chosen.filter((uid) => state.cards[uid] && affected(state, uid, ctx));
  for (let i = 0; i < ops.length; i++) {
    if (state.gameOver) return;
    const op = ops[i];
    switch (op.k) {
      case 'summonSelf':
        summonCharacter(state, ctx.source);
        break;
      case 'interrupt':
        if (state.battle) {
          state.battle.interrupted = true;
          log(state, me, "interrompt l'attaque");
        }
        break;
      case 'negateLink': {
        const target = ctx.link?.respondsTo !== undefined ? state.chain[ctx.link.respondsTo] : undefined;
        if (target) {
          target.negated = true;
          log(state, me, `annule ${cardName(state, target.uid)}`);
        }
        break;
      }
      case 'koAll':
        for (const uid of allCharacters(state)) if (affected(state, uid, ctx)) knockOut(state, uid);
        break;
      case 'koChosen':
        for (const uid of chosen()) if (isOnField(state, uid)) knockOut(state, uid);
        break;
      case 'gainLife':
        setLife(state, me, state.players[me].life + op.n);
        break;
      case 'loseLife':
        setLife(state, me, state.players[me].life - op.n);
        break;
      case 'bounceChosen':
        for (const uid of chosen()) {
          if (!isOnField(state, uid)) continue;
          moveTo(state, uid, 'hand', false);
          log(state, me, `renvoie ${cardName(state, uid)} dans la main de son propriétaire`);
        }
        break;
      case 'doubleChosen':
        for (const uid of chosen()) {
          state.cards[uid].powerModifier += currentPower(state, uid);
          log(state, me, `POW de ${cardName(state, uid)} doublée : ${currentPower(state, uid)}`);
        }
        break;
      case 'shieldChosen':
        for (const uid of chosen()) {
          state.cards[uid].shield = { turn, against: opponentOf(me) };
          log(state, me, `${cardName(state, uid)} ignore les Soutiens adverses ce tour`);
        }
        break;
      case 'chakraLock': {
        // « jusqu'à la fin de la phase End de ton prochain tour ».
        const until = state.turn.activePlayer === me ? turn + 2 : turn + 1;
        state.players[me].chakraLockUntil = until;
        log(state, me, `ne peut plus retourner ses Chakra face visible jusqu'à la fin du tour ${until}`);
        break;
      }
      case 'powChosen':
        for (const uid of chosen()) {
          state.cards[uid].powerModifier += op.n;
          log(state, me, `${cardName(state, uid)} : +${op.n} POW ce tour`);
        }
        break;
      case 'draw':
        log(state, me, `pioche ${drawCards(state, me, op.n)} carte(s)`);
        break;
      case 'putBack': {
        const hand = state.players[me].zones.hand;
        const n = Math.min(op.n, hand.length);
        if (n > 0) {
          ask(state, { player: me, source: ctx.source, prompt: `Place ${n} card(s) from your hand on the top of your deck.`, candidates: [...hand], min: n, max: n, then: [{ k: '_toDeckTop' }, ...ops.slice(i + 1)] });
          return;
        }
        break;
      }
      case 'reveal': {
        const top = state.players[me].zones.deck[0];
        if (!top) {
          log(state, me, 'deck vide : rien à révéler');
          break;
        }
        const name = cardName(state, top);
        const ok = matches(cardDef(state.cards[top].cardId), op.cond);
        log(state, me, `révèle ${name}${ok ? '' : ' (condition non remplie, la carte reste sur le deck)'}`);
        if (!ok) break;
        if (op.then === 'summon') summonCharacter(state, top);
        else noAttack(state, me, chosen());
        break;
      }
      case 'noAttackChosen':
        noAttack(state, me, chosen());
        break;
      case 'lookTop': {
        const top = state.players[me].zones.deck[0];
        if (!top) break;
        log(state, me, 'regarde la carte du dessus de son deck');
        ask(state, {
          player: me,
          source: ctx.source,
          prompt: 'Look at the top card of your deck: choose it to place it on the bottom (otherwise it stays on top).',
          candidates: [top],
          min: 0,
          max: 1,
          then: [{ k: '_toDeckBottom' }, ...ops.slice(i + 1)],
        });
        return;
      }
      case 'summonFrom': {
        const sourceName = cardName(state, ctx.source);
        const candidates = op.zones.flatMap((z) => state.players[me].zones[z]).filter((uid) => matches(cardDef(state.cards[uid].cardId), op.cond, sourceName));
        if (!candidates.length) {
          log(state, me, 'aucune carte à faire apparaître');
          break;
        }
        ask(state, {
          player: me,
          source: ctx.source,
          prompt: `Summon ${op.optional ? 'up to ' : ''}${op.max} card(s) from your ${op.zones.join(' or ')}.`,
          candidates,
          min: op.optional ? 0 : Math.min(1, candidates.length),
          max: op.max,
          then: [{ k: '_summonChosen', negated: op.negated }, ...ops.slice(i + 1)],
        });
        return;
      }
      case 'teamUp': {
        const field = state.players[me].zones.characters;
        const partners = op.names.map((n) => field.find((uid) => uid !== ctx.source && cardName(state, uid) === n));
        if (partners.some((p) => !p)) {
          log(state, me, `condition non remplie (${op.names.join(' et ')} en jeu)`);
          break;
        }
        for (const uid of [ctx.source, ...(partners as string[])]) {
          const card = state.cards[uid];
          if (!card) continue;
          card.powerModifier += op.pow;
          card.dmgModifier = (card.dmgModifier ?? 0) + op.dmg;
          card.rushTurn = turn;
        }
        log(state, me, `${[ctx.source, ...(partners as string[])].map((u) => cardName(state, u)).join(', ')} : [Rush], +${op.pow} POW et +${op.dmg} DMG ce tour`);
        break;
      }
      case 'manual':
        log(state, me, `à appliquer à la main : ${op.text}`);
        break;
      case '_summonChosen':
        for (const uid of ctx.chosen) if (state.cards[uid]) summonCharacter(state, uid, { negated: op.negated });
        break;
      case '_toDeckBottom':
        for (const uid of ctx.chosen) moveTo(state, uid, 'deck', false);
        log(state, me, ctx.chosen.length ? 'place la carte du dessus sous son deck' : 'laisse la carte sur le dessus de son deck');
        break;
      case '_toDeckTop':
        for (const uid of ctx.chosen) moveTo(state, uid, 'deck', false, true);
        if (ctx.chosen.length) log(state, me, `remet ${ctx.chosen.length} carte(s) sur son deck`);
        break;
    }
  }
}

/** Réponse au premier choix en attente. Renvoie la raison d'un refus, ou null. */
export function checkChoice(state: GameState, player: PlayerId, uids: readonly string[]): string | null {
  const choice = state.pending?.[0];
  if (!choice) return 'aucun choix en attente';
  if (choice.player !== player) return "ce choix revient à l'adversaire";
  if (new Set(uids).size !== uids.length) return 'une même carte choisie deux fois';
  if (uids.length < choice.min || uids.length > choice.max) return choice.min === choice.max ? `choisis ${choice.max} carte(s)` : `choisis de ${choice.min} à ${choice.max} carte(s)`;
  if (uids.some((u) => !choice.candidates.includes(u) || !findCardLocation(state, u))) return 'carte non proposée';
  return null;
}

export function resolveChoice(state: GameState, player: PlayerId, uids: string[]): void {
  const [choice, ...rest] = state.pending ?? [];
  if (!choice) return;
  state.pending = rest.length ? rest : undefined;
  runOps(state, choice.then as Op[], { player, source: choice.source, chosen: uids, fromSupport: false });
}
