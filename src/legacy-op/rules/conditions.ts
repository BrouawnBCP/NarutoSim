/**
 * Lecture générique des conditions « If … » : on compte des « choses » (DON!!, Vie, main, Personnages
 * filtrés…) chez un joueur, puis on compare à un nombre ou à la même chose chez l'adversaire.
 *   « you have 2 or less Life cards », « your opponent has a Character with a cost of 5 or more »,
 *   « the number of DON!! cards on your field is equal to or less than the number on your opponent's field »,
 *   « you have fewer cards in your hand than your opponent », « there are no rested Characters »…
 * Renvoie null quand la phrase n'est pas comprise (le joueur vérifie lui-même).
 */
import { getCard } from '../../cards/cardData';
import type { CardInstance, GameState, PlayerId } from '../game/types';
import { currentCost, matchesFilter, parseFilter, withGained } from './cardRules';
import { sameName } from './passives';

const opp = (p: PlayerId): PlayerId => (p === 'p1' ? 'p2' : 'p1');

/** Puissance sans les passifs (évite une récursion passif → condition → puissance → passif). */
function roughPower(state: GameState, card: CardInstance): number {
  const base = getCard(card.cardId)?.power ?? 0;
  const don = state.turn.activePlayer === card.owner ? card.attachedDon.length * 1000 : 0;
  const timed = card.powerMods?.reduce((s, m) => s + m.amount, 0) ?? 0;
  return base + don + card.powerModifier + timed;
}

function donOnField(state: GameState, p: PlayerId): number {
  const z = state.players[p].zones;
  return z.cost.length + [...z.leader, ...z.characters].reduce((n, u) => n + (state.cards[u]?.attachedDon.length ?? 0), 0);
}

type Zone = 'field' | 'hand' | 'deck' | 'trash' | 'life';

/** Mots qu'un filtre de cartes sait lire ; s'il reste autre chose, la description n'est pas comprise. */
const FILTER_WORDS =
  /"[^"]*"|\{[^}]*\}|\[[^\]]*\]|\([^)]*\)|<[^>]*>|\b(?:type|types|attribute|characters?|events?|stages?|cards?|with|without|including|a|an|and|or|cost|costs|of|\d+|more|less|fewer|base|power|red|green|blue|purple|black|yellow|multicolored|other|than)\b|[,\s]/gi;

type PowerTest = { n: number; how?: string; base: boolean };

/** Retire la puissance d'une description : « with 6000 power or more », « 6000 base power », « a power of 5000 or less ». */
function takePower(desc: string): { power?: PowerTest; rest: string } {
  const m = /(?:with |and )?(\d+)( base)? power(?: or (more|less))?/i.exec(desc) ?? /(?:with |and )?a( base)? power of (\d+)(?: or (more|less))?/i.exec(desc);
  if (!m) return { rest: desc };
  const first = /^\D*a( base)? power of/i.test(m[0]);
  const power = first ? { n: +m[2], how: m[3], base: !!m[1] } : { n: +m[1], how: m[3], base: !!m[2] };
  return { power, rest: desc.replace(m[0], ' ') };
}

function powerOk(p: number, t: PowerTest): boolean {
  return t.how ? (/less/i.test(t.how) ? p <= t.n : p >= t.n) : p === t.n;
}

/**
 * « the revealed card has a cost of 2 or less », « that card's type includes "X" », « the trashed card
 * has a cost of 6 or more », « the revealed card has the chosen cost » : la carte révélée ou défaussée
 * par l'effet en cours (`subject`). null tant qu'aucune carte n'a été révélée.
 */
function subjectCondition(possessive: boolean, what: string, state: GameState, card: CardInstance): boolean | null {
  const effect = state.pending.find((p) => p.kind === 'effect' && p.uid === card.uid);
  if (effect?.kind !== 'effect') return null;
  const subject = effect.subject ? state.cards[effect.subject] : undefined;
  const data = subject ? withGained(getCard(subject.cardId), subject) : undefined;
  let k: RegExpExecArray | null;
  if (possessive) {
    if ((k = /^type includes? "([^"]+)"$/i.exec(what))) return data ? data.subTypes.toLowerCase().includes(k[1].toLowerCase()) : null;
    return null;
  }
  if (/^has the chosen cost$/i.test(what)) return data && effect.chosenCost !== undefined ? (data.cost ?? -1) === effect.chosenCost : null;
  let desc: string;
  if ((k = /^has (.+)$/i.exec(what))) desc = `card with ${k[1]}`;
  else if ((k = /^is an? (.+)$/i.exec(what))) desc = k[1];
  else return null;
  const { power, rest } = takePower(desc);
  if (rest.replace(FILTER_WORDS, '')) return null;
  if (!data) return null;
  if (!matchesFilter(data, parseFilter(rest))) return false;
  return power ? powerOk(data.power ?? 0, power) : true;
}

/**
 * Nombre de « choses » décrites par `thing` chez `who` (le sujet de la phrase). Les possessifs
 * « your opponent's » / « your » / « their » dans la description priment sur le sujet.
 */
export function countThing(thing: string, who: PlayerId, state: GameState, card: CardInstance): number | null {
  const me = card.owner;
  let t = thing.trim().replace(/\.$/, '').replace(/^the /i, '');
  // Possessif en tête : « your opponent's Life cards », « your Life cards ».
  let m: RegExpExecArray | null;
  if ((m = /^your opponent's /i.exec(t))) (who = opp(me)), (t = t.slice(m[0].length));
  else if ((m = /^your /i.exec(t))) (who = me), (t = t.slice(m[0].length));
  // Lieu en fin : « on your field », « in your opponent's hand », « in their trash ».
  let zone: Zone | undefined;
  m = /\s+(?:on|in) (your opponent's|your|their|the) (field|hand|deck|trash|life area)$/i.exec(t);
  if (m) {
    // « your opponent's » → l'adversaire ; « your » → soi ; « their » / « the » → le sujet.
    if (/opponent/i.test(m[1])) who = opp(me);
    else if (/^your$/i.test(m[1])) who = me;
    zone = m[2].toLowerCase() === 'life area' ? 'life' : (m[2].toLowerCase() as Zone);
    t = t.slice(0, m.index);
  }
  const z = state.players[who].zones;

  if ((m = /^(?:(rested|active) )?DON!! cards?$/i.exec(t))) {
    if (!m[1]) return donOnField(state, who);
    const rested = /rested/i.test(m[1]);
    return z.cost.filter((u) => state.cards[u].rested === rested).length;
  }
  if (/^given DON!! cards?$/i.test(t) || /^DON!! cards? given$/i.test(t)) return donOnField(state, who) - z.cost.length;
  if (/^Life cards?$/i.test(t) || (zone === 'life' && /^cards?$/i.test(t))) return z.life.length;
  if ((m = /^face-(up|down) Life cards?$/i.exec(t))) return z.life.filter((u) => state.cards[u].faceUp === /up/i.test(m![1])).length;
  if (/^cards?$/i.test(t) && zone && zone !== 'field') return z[zone].length;
  if (/^cards? in (?:your|their) hand$/i.test(t)) return z.hand.length;
  // « 6 or more rested cards » : DON!!, Leader, Personnages et Terrain couchés (ou actifs).
  if ((m = /^(rested|active) cards?$/i.exec(t)) && (!zone || zone === 'field')) {
    const rested = /rested/i.test(m[1]);
    return [...z.cost, ...z.leader, ...z.characters, ...z.stage].filter((u) => state.cards[u].rested === rested).length;
  }

  // Cartes filtrées : Personnages (terrain), Événements de la défausse…
  let rest = t;
  const state_ = /^(rested|active) /i.exec(rest);
  if (state_) rest = rest.slice(state_[0].length);
  let excludeSelf = false;
  const than = /,? other than this (?:Character|card)$/i.exec(rest);
  if (than) (excludeSelf = true), (rest = rest.slice(0, than.index));
  if (/^other (?!than)/i.test(rest)) (excludeSelf = true), (rest = rest.slice('other '.length));
  const p_ = takePower(rest);
  const power = p_.power;
  rest = p_.rest;
  const leftover = rest.replace(FILTER_WORDS, '');
  if (leftover) return null;
  const filter = parseFilter(rest);
  const multi = /\bmulticolored\b/i.test(rest);
  let pool: string[];
  if (zone && zone !== 'field') pool = z[zone];
  else if (/\bcharacters?\b/i.test(rest)) pool = z.characters;
  else if (/\bstages?\b/i.test(rest)) pool = z.stage;
  else if (zone === 'field') pool = [...z.characters, ...z.stage];
  // « you don't have [Penguin] », « 2 or more [Prisoner of Impel Down] cards » : un nom seul vise le terrain.
  else if (filter.names?.length) pool = [...z.characters, ...z.stage];
  else return null;
  // Dans une condition, « [Ace] Character with … » exige le nom ET le reste (matchesFilter accepte
  // le nom OU la catégorie, comme pour « [Sanji] or Event card » dans une recherche).
  const { names, ...others } = filter;
  const byName = names?.length && !filter.anyOf ? names : undefined;
  return pool.filter((u) => {
    const c = state.cards[u];
    const data = withGained(getCard(c.cardId), c);
    if (!data) return false;
    // Cartes en jeu : coût actuel (« a Character with a cost of 6 or more » compte les coûts modifiés).
    const live = !zone || zone === 'field' ? { cost: currentCost(state, c) } : undefined;
    if (byName ? !byName.some((n) => sameName(data.name, n)) || !matchesFilter(data, others, live) : !matchesFilter(data, filter, live)) return false;
    if (excludeSelf && u === card.uid) return false;
    if (multi && data.colors.length < 2) return false;
    if (state_ && c.rested !== /rested/i.test(state_[1])) return false;
    if (power && !powerOk(power.base || (zone && zone !== 'field') ? data.power ?? 0 : roughPower(state, c), power)) return false;
    return true;
  }).length;
}

/** « 2 or more », « 3 or less », « at least 2 », « 4 », « a », « no » → test sur un nombre. */
function amount(raw: string): ((n: number) => boolean) | null {
  const s = raw.trim();
  let m: RegExpExecArray | null;
  // « 0 or 3 or more » : l'un ou l'autre.
  if ((m = /^(\d+) or (\d+ or (?:more|less|fewer))$/i.exec(s))) {
    const n = +m[1];
    const other = amount(m[2])!;
    return (v) => v === n || other(v);
  }
  if ((m = /^(\d+) or (more|less|fewer)$/i.exec(s))) {
    const n = +m[1];
    return /more/i.test(m[2]) ? (v) => v >= n : (v) => v <= n;
  }
  if ((m = /^(?:at least|a minimum of) (\d+)$/i.exec(s))) return (v) => v >= +m![1];
  if ((m = /^(?:exactly )?(\d+)$/i.exec(s))) return (v) => v === +m![1];
  if (/^(?:an?|any|one or more)$/i.test(s)) return (v) => v >= 1;
  if (/^no$/i.test(s)) return (v) => v === 0;
  return null;
}

const AMOUNT = '(\\d+ or \\d+ or (?:more|less|fewer)|\\d+ or (?:more|less|fewer)|(?:at least|a minimum of|exactly) \\d+|\\d+|an?|any|no)';

function compareQty(a: number, how: string, b: number): boolean | null {
  const h = how.toLowerCase().replace(/\s+/g, ' ').trim();
  // « at least 3 less than » : a ≤ b − 3 ; « at least 2 more than » : a ≥ b + 2.
  const gap = /^at least (\d+) (less|fewer|more|greater) than$/.exec(h);
  if (gap) return /less|fewer/.test(gap[2]) ? a <= b - +gap[1] : a >= b + +gap[1];
  if (/^(?:equal to or )?(?:less|fewer) than$|^(?:less|fewer) than or equal to$/.test(h)) return /equal/.test(h) ? a <= b : a < b;
  if (/^(?:equal to or )?(?:more|greater) than$|^(?:more|greater) than or equal to$/.test(h)) return /equal/.test(h) ? a >= b : a > b;
  if (/^(?:equal to|the same as)$/.test(h)) return a === b;
  return null;
}

/** « the number of X », avec le deuxième terme elliptique (« the number on your opponent's field »). */
function quantity(phrase: string, prev: string | undefined, state: GameState, card: CardInstance): { n: number; thing: string } | null {
  const me = card.owner;
  let p = phrase.trim().replace(/^the /i, '');
  let m: RegExpExecArray | null;
  if ((m = /^number of (.+)$/i.exec(p))) p = m[1];
  else if ((m = /^number (?:(on|in) .+)$/i.exec(p)) && prev) {
    // « the number on your opponent's field » : même chose que le premier terme, autre lieu.
    p = prev.replace(/\s+(?:on|in) (?:your opponent's|your|their|the) (?:field|hand|deck|trash|life area)$/i, '') + ' ' + m[0].slice('number '.length);
  } else if (/^(?:that of your opponent|your opponent's)$/i.test(p) && prev) {
    p = "your opponent's " + prev.replace(/^your (?:opponent's )?/i, '').replace(/ (on|in) your /i, " $1 your opponent's ");
  } else if (/^your opponent's (?:field|hand|deck|trash)$/i.test(p) && prev) {
    p = prev.replace(/\s+(?:on|in) (?:your opponent's|your|their|the) (?:field|hand|deck|trash|life area)$/i, '') + ` ${/field/i.test(p) ? 'on' : 'in'} ${p}`;
  } else return null;
  const n = countThing(p, me, state, card);
  return n === null ? null : { n, thing: p };
}

/** Nom, type ou attribut entre guillemets, accolades, crochets ou parenthèses. */
const QUOTED = /"([^"]+)"|\{([^}]+)\}|\[([^\]]+)\]|\(([^)]+)\)|<([^>]+)>/g;
const quoted = (s: string) => [...s.matchAll(QUOTED)].map((x) => x[1] ?? x[2] ?? x[3] ?? x[4] ?? x[5]);

/**
 * Ce qui suit « your Leader » : « has the "FILM" or "Straw Hat Crew" type », « is [Uta] »,
 * « has the "FILM" type or the "Strike" attribute », « is [Boa Hancock] or multicolored »,
 * « type includes "CP" », « is active »…
 */
function leaderMatches(what: string, state: GameState, leader: CardInstance): boolean | null {
  const data = withGained(getCard(leader.cardId), leader)!;
  // Alternatives : « … type or is [Uta] », « … or multicolored », « … type or a type including "X" ».
  const alts = what.split(/ or (?=is |has |multicolou?red|a type|the (?:"[^"]*"|\([^)]*\)|\{[^}]*\}|\[[^\]]*\]|<[^>]*>) attribute)/i);
  if (alts.length > 1) {
    const vals = alts.map((a) => leaderMatches(a, state, leader));
    if (vals.some((v) => v === true)) return true;
    return vals.every((v) => v === false) ? false : null;
  }
  const w = what.trim().replace(/^(?:is|has) /i, '');
  const types = data.subTypes.toLowerCase();
  let k: RegExpExecArray | null;
  if (/^(?:active|rested)$/i.test(w)) return leader.rested === /rested/i.test(w);
  if (/^multicolou?red$/i.test(w)) return data.colors.length > 1;
  if ((k = /^(red|green|blue|purple|black|yellow)$/i.exec(w))) return data.colors.some((x) => x.toLowerCase() === k![1].toLowerCase());
  if ((k = /^(?:a power of )?(\d+) power or (more|less)$|^(\d+) or (more|less) power$/i.exec(w))) {
    const n = Number(k[1] ?? k[3]);
    const p = roughPower(state, leader);
    return /more/i.test(k[2] ?? k[4]) ? p >= n : p <= n;
  }
  // « the "FILM" or "Straw Hat Crew" type », « the [Fish-Man] or [Merfolk] type ».
  if ((k = /^the (.+) type$/i.exec(w)) && !k[1].replace(QUOTED, '').replace(/,|\bor\b|\s/gi, '')) {
    const names = quoted(k[1]);
    if (names.length) return names.some((n) => types.includes(n.toLowerCase()));
  }
  // « a type including "Baroque Works" », « type includes "CP" ».
  if ((k = /^(?:a )?type (?:including|includes) "([^"]+)"$/i.exec(w))) return types.includes(k[1].toLowerCase());
  // « the "Wisdom" attribute », « the (Slash) attribute ».
  if ((k = /^the (.+) attribute$/i.exec(w)) && !k[1].replace(QUOTED, '').replace(/,|\bor\b|\s/gi, '')) {
    const names = quoted(k[1]);
    if (names.length) return names.some((n) => data.attribute.toLowerCase().includes(n.toLowerCase()));
  }
  // « is [Uta] », « is "Shirahoshi" ».
  if (/^(?:\[[^\]]+\]|"[^"]+")$/.test(w)) return sameName(data.name, quoted(w)[0]);
  return null;
}

/** Fautes fréquentes des textes de cartes, corrigées avant la lecture. */
export function normalizeCond(cond: string): string {
  return cond
    .trim()
    .replace(/\.$/, '')
    .replace(/^your have\b/i, 'you have')
    .replace(/\b1ith\b/g, 'with')
    .replace(/\btype include "/gi, 'type includes "')
    .replace(/\bPiratess\b/g, 'Pirates');
}

/**
 * Découpe « A and B » / « A or B » en conditions entières. Le sujet est repris quand il manque :
 * « … and have 10 DON!! cards » → « you have 10 DON!! cards », « you have 7 or more DON!! cards on your
 * field and 5 or less cards in your hand » → « … / you have 5 or less cards in your hand ».
 * « you and your opponent », « 0 or 3 or more » ne sont pas coupés.
 */
function splitParts(c: string, word: 'and' | 'or'): string[] {
  const re = new RegExp(`(?<!\\byou|\\beither you|\\d),? ${word} (?=you |your |there |this |the |have |has |\\d|an? (?!type))`, 'gi');
  const parts = c.split(re);
  for (let i = 1; i < parts.length; i++) {
    const prev = /^(you have|your opponent has|you don't have|you do not have) /i.exec(parts[i - 1])?.[1];
    if (/^(?:have|has) /i.test(parts[i])) parts[i] = (/opponent/i.test(prev ?? '') ? 'your opponent ' : 'you ') + parts[i];
    else if (/^(?:\d|an? )/i.test(parts[i]) && prev) parts[i] = `${prev} ${parts[i]}`;
  }
  return parts;
}

/**
 * Condition composée : « A and B » (toutes vraies), « A or B » (une seule suffit). `ev` évalue une
 * condition simple ; null si une partie n'est pas comprise et ne suffit pas à conclure.
 */
export function combineCondition(c: string, ev: (part: string) => boolean | null): boolean | null {
  const either = (p: string): boolean | null => {
    const v = ev(p);
    if (v !== null) return v;
    const alts = splitParts(p, 'or');
    if (alts.length < 2) return null;
    const vals = alts.map(ev);
    if (vals.some((x) => x === true)) return true;
    return vals.every((x) => x === false) ? false : null;
  };
  const parts = splitParts(c, 'and');
  if (parts.length < 2) return either(c);
  const vals = parts.map(either);
  if (vals.some((v) => v === false)) return false;
  return vals.every((v) => v === true) ? true : null;
}

/** Conditions lues d'un seul bloc (avant le découpage « A and B ») ; null si ce n'en est pas une. */
export function wholeCondition(cond: string, state: GameState, card: CardInstance): boolean | null {
  const me = card.owner;
  const c = cond.trim().replace(/\.$/, '');
  const z = state.players[me].zones;
  const oz = state.players[opp(me)].zones;
  const leader = state.cards[z.leader[0]];
  const leaderData = getCard(leader?.cardId ?? '');
  const types = (u: string) => (getCard(state.cards[u].cardId)?.subTypes ?? '').toLowerCase();
  let m: RegExpExecArray | null;
  if (/^this Character (?:has|was) played on this turn$/i.test(c)) return card.playedTurn === state.turn.number;
  if ((m = /^your Leader has (\d+) power or more and the "([^"]+)" type$/i.exec(c)))
    return !!leader && roughPower(state, leader) >= +m[1] && types(leader.uid).includes(m[2].toLowerCase());
  // La limite « une fois par tour » est tenue par la réaction.
  if ((m = /^(.+?) and haven't drawn a card using this Leader's effect during this turn$/i.exec(c))) return evalGeneric(m[1], state, card);
  if (/^all of your DON!! cards are rested$/i.test(c)) return z.cost.every((u) => state.cards[u].rested);
  if ((m = /^your opponent has a Leader or Character with a base power of (\d+) or more$/i.exec(c)))
    return [...oz.leader, ...oz.characters].some((u) => (getCard(state.cards[u].cardId)?.power ?? 0) >= +m![1]);
  if ((m = /^your Leader has the \[([^\]]+)\] type and is active$/i.exec(c))) return !!leader && !leader.rested && types(leader.uid).includes(m[1].toLowerCase());
  if ((m = /^you have \[([^\]]+)\] and \[([^\]]+)\] in your trash$/i.exec(c)))
    return [m[1], m[2]].every((name) => z.trash.some((u) => sameName(getCard(state.cards[u].cardId)?.name ?? '', name)));
  if ((m = /^the total cost of your Characters is (\d+) or more$/i.exec(c))) return z.characters.reduce((n, u) => n + currentCost(state, state.cards[u]), 0) >= +m[1];
  if ((m = /^your Leader's colors include (\w+)$/i.exec(c))) return !!leaderData?.colors.some((x) => x.toLowerCase() === m![1].toLowerCase());
  if ((m = /^that Character has the \(([^)]+)\) attribute$/i.exec(c))) {
    const effect = state.pending.find((p) => p.kind === 'effect' && p.uid === card.uid);
    const target = effect?.kind === 'effect' ? effect.targets?.[0] : undefined;
    const aimed = state.cards[target ?? ''];
    const data = aimed && withGained(getCard(aimed.cardId), aimed);
    return data ? data.attribute.toLowerCase().includes(m[1].toLowerCase()) : null;
  }
  if ((m = /^you have no Characters with a type including "([^"]+)" and a cost of (\d+) or more$/i.exec(c)))
    return !z.characters.some((u) => types(u).includes(m![1].toLowerCase()) && currentCost(state, state.cards[u]) >= +m![2]);
  if ((m = /^Leader with the \{([^}]+)\} type or a type including "([^"]+)"$/i.exec(c))) return !!leader && [m[1], m[2]].some((t) => types(leader.uid).includes(t.toLowerCase()));
  if ((m = /^your Leader is \{([^}]+)\}$/i.exec(c))) return sameName(leaderData?.name ?? '', m[1]);
  if ((m = /^you only have Characters with a cost of (\d+) or more$/i.exec(c))) return z.characters.every((u) => currentCost(state, state.cards[u]) >= +m![1]);
  return null;
}

/** Condition générique ; null si elle n'est pas comprise. */
export function evalGeneric(cond: string, state: GameState, card: CardInstance): boolean | null {
  const me = card.owner;
  const c = cond.trim().replace(/\.$/, '').replace(/^the /i, '');
  let m: RegExpExecArray | null;

  if ((m = /^your Leader's card name includes "([^"]+)"$/i.exec(c))) {
    const name = getCard(state.cards[state.players[me].zones.leader[0]]?.cardId ?? '')?.name ?? '';
    return name.toLowerCase().includes(m[1].toLowerCase());
  }

  // « you have [Gecko Moria] with 10000 power or more on your field » : au moins une.
  if ((m = /^you have (\[[^\]]+\] with .+)$/i.exec(c))) {
    const n = countThing(m[1], me, state, card);
    if (n !== null) return n >= 1;
  }

  // Quantité comparée à une autre : « the number of X is equal to or less than the number of Y ».
  if ((m = /^(number .+?) is ((?:equal to or )?(?:less|fewer|more|greater) than(?: or equal to)?|at least \d+ (?:less|fewer|more|greater) than|equal to|the same as) (.+)$/i.exec(c))) {
    const a = quantity(m[1], undefined, state, card);
    if (!a) return null;
    const b = quantity(m[3].replace(/^the /i, ''), a.thing, state, card);
    return b ? compareQty(a.n, m[2], b.n) : null;
  }
  // Quantité comparée à un nombre : « the number of X is 3 or more ».
  if ((m = new RegExp(`^(number .+?) is ${AMOUNT}$`, 'i').exec(c))) {
    const a = quantity(m[1], undefined, state, card);
    const test = amount(m[2]);
    return a && test ? test(a.n) : null;
  }
  // « you have fewer Life cards than your opponent », « your opponent has more cards in their hand than you ».
  if ((m = /^(you|your opponent) (?:has|have) (less|fewer|more|the same number of) (.+?) (?:than|as) (you|your opponent)(?: does| do)?$/i.exec(c))) {
    const a = /opponent/i.test(m[1]) ? opp(me) : me;
    const b = /opponent/i.test(m[4]) ? opp(me) : me;
    // « in your hand » se lit pour le sujet : on retire le possessif et on compte chez chacun.
    const thing = m[3].replace(/\s+(?:on|in) (?:your|their) (field|hand|deck|trash)$/i, ' in the $1').replace(/ in the field$/, ' on the field');
    const x = countThing(thing, a, state, card);
    const y = countThing(thing, b, state, card);
    if (x === null || y === null) return null;
    return /same/i.test(m[2]) ? x === y : /more/i.test(m[2]) ? x > y : x < y;
  }
  // « you and your opponent have a total of 5 or less Life cards ».
  if ((m = new RegExp(`^you and your opponent have a total of ${AMOUNT} (.+)$`, 'i').exec(c))) {
    const test = amount(m[1]);
    const x = countThing(m[2], me, state, card);
    const y = countThing(m[2], opp(me), state, card);
    return test && x !== null && y !== null ? test(x + y) : null;
  }
  // « either you or your opponent has 10 DON!! cards on the field ».
  if ((m = new RegExp(`^either you or your opponent has ${AMOUNT} (.+)$`, 'i').exec(c))) {
    const test = amount(m[1]);
    const x = countThing(m[2], me, state, card);
    const y = countThing(m[2], opp(me), state, card);
    return test && x !== null && y !== null ? test(x) || test(y) : null;
  }
  // « you have a total of 4 or less cards in your Life area and hand ».
  if ((m = new RegExp(`^(you|your opponent) (?:has|have) a total of ${AMOUNT} cards in (?:your|their) (Life area|hand|trash|deck) and (?:your |their )?(Life area|hand|trash|deck)$`, 'i').exec(c))) {
    const test = amount(m[2]);
    const z = state.players[/opponent/i.test(m[1]) ? opp(me) : me].zones;
    const size = (k: string) => (/life/i.test(k) ? z.life : z[k.toLowerCase() as 'hand' | 'trash' | 'deck']).length;
    return test ? test(size(m[3]) + size(m[4])) : null;
  }
  // « your deck has 0 cards », « your opponent's hand has 5 or more cards ».
  if ((m = new RegExp(`^your (opponent's )?(deck|hand|trash|Life area) has ${AMOUNT} cards?$`, 'i').exec(c))) {
    const test = amount(m[3]);
    const z = state.players[m[1] ? opp(me) : me].zones;
    return test ? test((/life/i.test(m[2]) ? z.life : z[m[2].toLowerCase() as 'hand' | 'trash' | 'deck']).length) : null;
  }
  // « you have [Kotori] and [Satori] », « you have [Ace] and [Luffy] Characters with 6000 base power » : chacun.
  if ((m = /^you have ((?:\[[^\]]+\],? (?:and )?)+\[[^\]]+\])( Characters?.*)?$/i.exec(c))) {
    const desc = (m[2] ?? ' Character').trim().replace(/^Characters\b/i, 'Character');
    const counts = [...m[1].matchAll(/\[([^\]]+)\]/g)].map((x) => countThing(`[${x[1]}] ${desc}`, me, state, card));
    if (counts.some((n) => n === null)) return null;
    return counts.every((n) => n! >= 1);
  }
  // « you only have Characters with a type including "GERMA" » (OP11-043) : vrai aussi sans Personnage.
  if ((m = /^you only have Characters with a type including "([^"]+)"$/i.exec(c))) {
    const type = m[1].toLowerCase();
    return state.players[me].zones.characters.every((u) => !!getCard(state.cards[u].cardId)?.subTypes.toLowerCase().includes(type));
  }
  // « you only have "Celestial Dragons" type Characters », « the only Characters on your field are {X} type Characters ».
  if ((m = /^(?:you only have (.+ Characters)|only Characters on your field are (.+ Characters))$/i.exec(c))) {
    const all = state.players[me].zones.characters.length;
    const n = countThing(m[1] ?? m[2], me, state, card);
    // Sans aucun Personnage, la condition est remplie (aucun Personnage d'un autre type).
    return n === null ? null : n === all;
  }
  // « you have 2 or less Life cards », « your opponent has a Character with … », « you have no … ».
  if ((m = new RegExp(`^(you|your opponent) (has|have|do not have|don't have|does not have|doesn't have) ${AMOUNT} (.+)$`, 'i').exec(c))) {
    const who = /opponent/i.test(m[1]) ? opp(me) : me;
    const test = amount(m[3]);
    const n = countThing(m[4], who, state, card);
    if (!test || n === null) return null;
    return /not|n't/i.test(m[2]) ? !test(n) : test(n);
  }
  // « you have no … » sans nombre devant reconnu par AMOUNT (« you don't have any … »).
  if ((m = /^(you|your opponent) (?:do not|don't|does not|doesn't) have (?:any )?(.+)$/i.exec(c))) {
    const n = countThing(m[2], /opponent/i.test(m[1]) ? opp(me) : me, state, card);
    return n === null ? null : n === 0;
  }
  // « there is a Character with a cost of 0 », « there are 2 or more rested Characters » (les deux camps).
  if ((m = new RegExp(`^there (?:is|are) ${AMOUNT} (.+)$`, 'i').exec(c))) {
    const test = amount(m[1]);
    const thing = m[2];
    const mine = countThing(thing, me, state, card);
    const theirs = /\b(?:your|their)\b/i.test(thing) ? 0 : countThing(thing, opp(me), state, card);
    if (!test || mine === null || theirs === null) return null;
    return test(mine + theirs);
  }
  // Leader : « your Leader is active / rested / multicolored », « your opponent's Leader has … ».
  if ((m = /^(your|your opponent's) Leader(?: (is|has) |'s )(.+)$/i.exec(c))) {
    const who = /opponent/i.test(m[1]) ? opp(me) : me;
    const uid = state.players[who].zones.leader[0];
    const leader = uid ? state.cards[uid] : undefined;
    if (!leader || !getCard(leader.cardId)) return null;
    return leaderMatches(m[2] ? `${m[2]} ${m[3]}` : m[3], state, leader);
  }
  // Carte révélée / défaussée par l'effet : « the revealed card has … », « that card's type includes … ».
  if ((m = /^(?:the )?(?:revealed card|trashed card|that card)('s | )(.+)$/i.exec(c))) return subjectCondition(m[1] === "'s ", m[2], state, card);

  // ---- Mémoire du tour ----
  // « this Character was played on this turn ».
  if (/^this (?:Character|Stage|card) (?:was|has been) played (?:on |during )?this turn$/i.test(c)) return card.playedTurn === state.turn.number;
  // « it is your second turn or later » : tours du joueur, le premier joueur jouant les tours impairs.
  if ((m = /^it is your (first|second|third|fourth|fifth|\d+)(?:st|nd|rd|th)? turn or later$/i.exec(c))) {
    const want = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5 }[m[1].toLowerCase()] ?? +m[1];
    const n = state.turn.number;
    const first = (state.turn.firstPlayer ?? 'p1') === me;
    const mine = first ? Math.ceil(n / 2) : Math.floor(n / 2);
    return mine >= want;
  }
  // « you have activated an Event with a base cost of 3 or more during this turn ».
  if ((m = new RegExp(`^(you|your opponent) (?:have|has) activated ${AMOUNT} (.*?) during this turn$`, 'i').exec(c))) {
    const who = /opponent/i.test(m[1]) ? opp(me) : me;
    const test = amount(m[2]);
    const desc = m[3].replace(/\bbase cost\b/gi, 'cost');
    if (!test || !/\bevents?\b/i.test(desc) || desc.replace(FILTER_WORDS, '')) return null;
    const filter = parseFilter(desc);
    const log = state.players[who].eventsActivated;
    const ids = log && log.turn === state.turn.number ? log.cardIds : [];
    return test(ids.filter((id) => matchesFilter(getCard(id), filter)).length);
  }
  // « this Leader battles your opponent's Character during this turn ».
  if (/^this (?:Leader|Character|card) (?:battles|battled|has battled) (?:one of )?your opponent's Characters? (?:during|this) (?:this )?turn$/i.test(c))
    return card.battledCharacterTurn === state.turn.number;

  // « this Character / Leader / card is rested / active », « this Character has 7000 power or more ».
  if ((m = /^this (?:Character|Leader|card|Stage) (?:is (active|rested)|has (?:a power of )?(\d+) power or (more|less))$/i.exec(c))) {
    if (m[1]) return card.rested === /rested/i.test(m[1]);
    const p = roughPower(state, card);
    return /more/i.test(m[3]) ? p >= +m[2] : p <= +m[2];
  }
  return null;
}
