// Lecture des règles d'une carte à partir de son texte (optcgapi, en anglais) :
// mots-clés, valeur de Contre, Trigger, puissance en jeu, et effets reconnus.
//
// Les textes ont une structure régulière : « [On Play] … [Trigger] … ». On découpe le texte selon
// ces marqueurs de moment, puis on reconnaît les familles d'effets les plus courantes. Le reste
// (conditions, coûts « You may … : », effets rares) est laissé au joueur, comme sur une vraie table.

import { getCard, type CardData } from '../../cards/cardData';
import { cloneData } from '../../game/clone';
import type { BanKind, CardInstance, GameState, PlayerId } from '../game/types';
import { cardNamed, checkCondition, handCounterBonus, normalizeKeywords, passiveCost, passiveEffects, sameName } from './passives';
export { sameName };

export type Keyword = 'Rush' | 'Rush: Character' | 'Blocker' | 'Double Attack' | 'Banish' | 'Unblockable';

const KEYWORDS: readonly Keyword[] = ['Rush', 'Rush: Character', 'Blocker', 'Double Attack', 'Banish', 'Unblockable'];

/** Moments où un effet se déclenche ou peut être activé. */
export type Timing =
  | 'On Play'
  | 'When Attacking'
  | 'Activate: Main'
  | 'Trigger'
  | 'Counter'
  | 'On K.O.'
  | 'End of Your Turn'
  | "On Your Opponent's Attack"
  | 'On Block';

const TIMINGS: readonly Timing[] = [
  'On Block',
  'On Play',
  'When Attacking',
  'Activate: Main',
  'Trigger',
  'Counter',
  'On K.O.',
  'End of Your Turn',
  "On Your Opponent's Attack",
];

/**
 * Marqueur de moment, seulement en début de capacité (début de texte ou de ligne, après un autre
 * marqueur, une fin de phrase ou un texte de rappel) : « a card with a [Trigger] » ou
 * « this card's [On Play] effect » au milieu d'une phrase ne coupent pas l'effet.
 */
const TIMING_MARKER = /(?<=^|[\n.:)\]/]\s*)\[(On Play|When Attacking|Activate: ?Main|Trigger|Counter|On K\.O\.|End of Your Turn|On Your Opponent's Attack|On Block)\]/g;

/**
 * Début d'une autre capacité (après une fin de phrase ou un retour à la ligne) dont le moment n'est
 * pas dans TIMINGS : il termine l'effet qui précède.
 */
const OTHER_ABILITY = /(?<=[\n.)]\s*)\[(?:Your Turn|Opponent's Turn|Once Per Turn|DON!! ?[x×] ?\d+|Main|Start of Your Turn|End of Your Opponent's Turn)\]/i;

/**
 * Coquilles des textes optcgapi et tournures équivalentes ramenées à la forme reconnue
 * (« poser » → « power », « Look at the top 5 cards of your deck » → « Look at 5 cards from the top… »).
 */
const TEXT_FIXES: [RegExp, string][] = [
  [/\bposer\b/g, 'power'],
  [/\btour opponent's\b/g, "your opponent's"],
  [/\bup to 1o\b/g, 'up to 1'],
  [/\bSAtage\b/g, 'Stage'],
  [/\bAd up to\b/g, 'Add up to'],
  [/\[Usopp from\b/g, '[Usopp] from'],
  [/\bPiratess\b/g, 'Pirates'],
  [/\bK\.O up\b/g, 'K.O. up'],
  [/\bcost or (\d+) or less\b/g, 'cost of $1 or less'],
  [/(power or (?:more|less))-(\d)/g, '$1 −$2'],
  // Tiret demi-cadratin devant un nombre : signe moins (« –2 cost »).
  [/–(?=\d)/g, '−'],
  [/\bLook at the top (\d+) cards of your deck\b/gi, 'Look at $1 cards from the top of your deck'],
  [/\bLook at up to (\d+) cards from the top\b/gi, 'Look at $1 cards from the top'],
  [/\bDraw card\(s\)/g, 'Draw cards'],
  [/\bgains Rush during\b/g, 'gains [Rush] during'],
  [/\bUp to (\d+) (\{[^}]+\} type Leader or Character cards?) on your field\b/g, 'Up to $1 of your $2'],
  // « you may X. If you do, Y » : X est le coût de Y (OP14-070, OP14-021, OP11-035, OP11-024).
  [/\byou may (return 1 DON!! card from your field to your DON!! deck|add 1 card from the top of your Life cards to your hand|rest 1 of your DON!! cards|trash 1 card from your hand and rest 1 of your DON!! cards)\. If you do, /gi, 'You may $1: '],
  // Coût écrit sans « You may » (Kuzan OP09-101).
  [/\[On Play\] Place (?=1 of your opponent's Characters[^.:]*Life cards face-up:)/g, '[On Play] You may place '],
];

/** Retire les mentions d'errata ajoutées par optcgapi et corrige les coquilles connues. */
function cleanText(text: string): string {
  let out = cleaned.get(text);
  if (out === undefined) cleaned.set(text, (out = fixText(text)));
  return out;
}

/** Les textes des cartes ne changent pas : chacun n'est nettoyé et lu qu'une fois (l'IA les relit sans cesse). */
const cleaned = new Map<string, string>();
const parsed = new Map<string, EffectStep[]>();

function fixText(text: string): string {
  let out = text.replace(/\s*This card has been officially errata'd\.?/gi, '');
  for (const [re, by] of TEXT_FIXES) out = out.replace(re, by);
  // Coût en DON!! « ① », « (2) (You may rest …) » ramené à « (2) », collé à ses deux-points.
  out = out
    .replace(/\](\s*)(\d)\s*(?=\(You may rest the specified)/g, ']$1($2) ')
    .replace(/[\u2460-\u2464\u2780-\u2784]/g, (c) => `(${(c.charCodeAt(0) - (c >= '\u2780' ? 0x2780 : 0x2460)) + 1})`)
    .replace(/\((\d+)\)\s*\(You may rest the specified[^)]*\)/g, '($1)');
  // Coquilles qui cachaient un moment ou un nom : « [On play] », « [When Attacking: », « Piratess », apostrophe courbe.
  out = out
    .replace(/’/g, "'")
    .replace(/\[On play\]/g, '[On Play]')
    .replace(/\[On your Opponent's Attack\]/g, "[On Your Opponent's Attack]")
    .replace(/\[DON!! ?[x×] ?(\d+)\]/g, '[DON!! x$1]')
    .replace(/\[When Attacking (\(\d\))/g, '[When Attacking] $1')
    .replace(/(^|\n)Trigger (?=Play this card)/g, '$1[Trigger] ')
    // « Your opponent may X. If they do not, Y » : l'adversaire choisit entre les deux.
    .replace(/Your opponent may (trash 1 card from the top of their Life cards|return 1 of their active DON!! cards to their DON!! deck|trash 3 cards from their hand)\. If they do not, ([^\n]*)/gi, (_, what: string, other: string) => {
      const first = /Life/i.test(what)
        ? "Trash 1 card from the top of your opponent's Life cards."
        : /DON/i.test(what)
          ? 'Your opponent returns 1 DON!! card from their field to their DON!! deck.'
          : 'Your opponent trashes 3 cards from their hand.';
      return `Your opponent chooses one:\n• ${first}\n• ${other[0].toUpperCase()}${other.slice(1)}`;
    })
    .replace(/\[When Attacking:/g, '[When Attacking]')
    .replace(/Piratess/g, 'Pirates')
    .replace(/\bKO'd\b/g, "K.O.'d")
    .replace(/\bK\.O'd\b/g, "K.O.'d");
  return normalizeKeywords(out).trim();
}

/**
 * Mots-clés écrits en tête du texte ou d'une ligne (« [Blocker] (…) [Rush] (…) ») : toujours actifs.
 * En tête de ligne aussi : certaines cartes les placent après une autre capacité (OP16-033).
 */
function leadingKeywords(text: string): Keyword[] {
  const found: Keyword[] = [];
  for (const line of cleanText(text).split('\n')) {
    // Règle de construction écrite avant le mot-clé (« Under the rules of this game, you may have any number of this card in your deck. [Blocker] »).
    let rest = line.trim().replace(/^Under the rules of this game,[^.]*\.\s*/i, '');
    for (;;) {
      const m = /^\[(Rush: Character|Rush|Blocker|Double Attack|Banish|Unblockable)\]\s*(\([^)]*\))?\s*/.exec(rest);
      if (!m) break;
      found.push(m[1] as Keyword);
      rest = rest.slice(m[0].length);
    }
    // Mot-clé écrit après une autre phrase de la ligne : son texte de rappel entre parenthèses le trahit
    // (« … gains +2000 power. [Blocker] (After your opponent declares an attack, …) »).
    for (const m of rest.matchAll(/(.{0,7})\[(Rush: Character|Rush|Blocker|Double Attack|Banish|Unblockable)\]\s*\((?:This card|After your opponent|When this card)/g)) {
      if (!/gains? $/i.test(m[1]) && !found.includes(m[2] as Keyword)) found.push(m[2] as Keyword);
    }
  }
  return found;
}

/** Mots-clés obtenus avec des DON!! attachées : « [DON!! x1] This Character gains [Rush]. » */
function donKeywords(text: string): { keyword: Keyword; don: number }[] {
  const out: { keyword: Keyword; don: number }[] = [];
  const re = /\[DON!! x(\d+)\][^[]*?(?:This (?:Character|Leader)|this card) gains \[(Rush: Character|Rush|Blocker|Double Attack|Banish|Unblockable)\]/gi;
  for (const m of cleanText(text).matchAll(re)) out.push({ don: Number(m[1]), keyword: m[2] as Keyword });
  return out;
}

/**
 * La carte a-t-elle ce mot-clé en ce moment ? Les mots-clés liés aux DON!! ne comptent que
 * pendant le tour de son propriétaire (les DON!! attachées n'agissent que pendant son tour).
 */
export function hasKeyword(state: GameState, card: CardInstance, keyword: Keyword): boolean {
  const data = getCard(card.cardId);
  if (!data) return false;
  // Statut manuel « imblocable » (ex. « gains [Unblockable] during this turn »).
  if (keyword === 'Unblockable' && card.statuses?.includes('unblockable')) return true;
  // Mots-clés gagnés par un effet (« gains [Double Attack] during this turn »).
  if (card.gainedKeywords?.some((k) => k.keyword === keyword)) return true;
  // Effet annulé (« negate the effect of … ») : la carte perd les mots-clés et effets écrits sur elle.
  if (card.statuses?.includes('negated')) return false;
  if (leadingKeywords(data.text).includes(keyword)) return true;
  const ownersTurn = state.turn.activePlayer === card.owner;
  if (ownersTurn && donKeywords(data.text).some((k) => k.keyword === keyword && card.attachedDon.length >= k.don)) return true;
  // Mots-clés passifs sous condition (« If you have 2 or less Life cards, this Character gains [Blocker] »).
  return passiveEffects(state, card).keywords.includes(keyword);
}

export function keywordsOf(data: CardData | undefined): Keyword[] {
  if (!data) return [];
  return KEYWORDS.filter((k) => leadingKeywords(data.text).includes(k) || donKeywords(data.text).some((d) => d.keyword === k));
}

/**
 * Puissance en jeu : base + 1000 par DON!! attachée (pendant le tour du propriétaire seulement)
 * + modificateurs (jetons, effets « pendant ce tour »).
 */
export function currentPower(state: GameState, card: CardInstance): number {
  const base = getCard(card.cardId)?.power ?? 0;
  const don = state.turn.activePlayer === card.owner ? card.attachedDon.length * 1000 : 0;
  const timed = card.powerMods?.reduce((s, m) => s + m.amount, 0) ?? 0;
  return base + don + card.powerModifier + timed + passivePower(state, card);
}

/**
 * Coût actuel d'une carte en jeu : coût imprimé + modificateurs d'effets (« −4 cost during this turn »)
 * + effets permanents (« Give all of your opponent's Characters −1 cost »), jamais négatif.
 */
export function currentCost(state: GameState, card: CardInstance): number {
  const base = getCard(card.cardId)?.cost ?? 0;
  return Math.max(0, base + (card.costMods?.reduce((s, m) => s + m.amount, 0) ?? 0) + passiveCost(state, card));
}

/**
 * Durée d'un effet temporaire, relative au joueur qui l'applique : ce tour, jusqu'au début de son
 * prochain tour, ou jusqu'à la fin du prochain tour adverse.
 */
export type Duration = 'turn' | 'startOfMyNext' | 'oppNextEnd' | 'myNextEnd';

export function parseDuration(text: string): Duration {
  if (/until the start of your next turn/i.test(text)) return 'startOfMyNext';
  if (/until the end of your opponent's next (?:turn|End Phase)/i.test(text)) return 'oppNextEnd';
  if (/until the end of your next (?:turn|End Phase)/i.test(text)) return 'myNextEnd';
  return 'turn';
}

/** Numéro du tour à la fin duquel un effet de `player` de cette durée tombe. */
export function durationUntil(state: GameState, player: string, duration: Duration): number {
  const n = state.turn.number;
  const mine = state.turn.activePlayer === player;
  if (duration === 'startOfMyNext') return mine ? n + 1 : n;
  if (duration === 'oppNextEnd') return mine ? n + 1 : n + 2;
  if (duration === 'myNextEnd') return mine ? n + 2 : n + 1;
  return n;
}

const DURATION_LABELS: Record<Duration, string> = {
  turn: 'pendant ce tour',
  startOfMyNext: "jusqu'au début de ton prochain tour",
  oppNextEnd: "jusqu'à la fin du prochain tour adverse",
  myNextEnd: "jusqu'à la fin de ton prochain tour",
};

/**
 * Bonus de puissance des effets passifs remplis (mode assisté seulement : en bac à sable,
 * les joueurs posent eux-mêmes leurs jetons ±1000).
 */
export function passivePower(state: GameState, card: CardInstance): number {
  return state.settings?.assisted ? passiveEffects(state, card).power : 0;
}

/** Valeur de Contre d'une carte en main, avec les bonus passifs (ex. Franky OP18-021 : Stages +3000). */
export function counterValue(state: GameState, card: CardInstance): number {
  const bonus = state.settings?.assisted ? handCounterBonus(state, card) : 0;
  return (getCard(card.cardId)?.counter ?? 0) + bonus;
}

/**
 * Texte de l'effet [Main] d'un Événement (« [Main] / [Counter] … » compris), jusqu'à la capacité
 * suivante : « a card with a [Trigger] » au milieu d'une phrase ne le coupe pas.
 */
export function mainText(data: CardData | undefined): string | null {
  const text = cleanText(data?.text ?? '');
  const m = /\[Main\](?:\s*\/\s*\[Counter\])?\s*/i.exec(text);
  if (!m) return null;
  const rest = text.slice(m.index + m[0].length);
  const end = rest.search(/(?<=[.)\n]\s*)\[(?:Counter|Trigger|On Play|Activate: ?Main)\]/);
  return (end < 0 ? rest : rest.slice(0, end)).trim() || null;
}

/** Texte de l'effet d'un moment donné (sans le marqueur), ou null. */
export function effectText(data: CardData | undefined, timing: Timing): string | null {
  if (!data?.text) return null;
  const text = cleanText(data.text);
  const marks = [...text.matchAll(TIMING_MARKER)];
  for (let i = 0; i < marks.length; i++) {
    const name = marks[i][1].replace('Activate:Main', 'Activate: Main') as Timing;
    if (name !== timing) continue;
    // « [On Play] / [When Attacking] … » : les marqueurs collés partagent le texte qui suit.
    let j = i;
    while (j + 1 < marks.length && /^[\s/]*$/.test(text.slice((marks[j].index ?? 0) + marks[j][0].length, marks[j + 1].index))) j++;
    const start = (marks[j].index ?? 0) + marks[j][0].length;
    let end = marks[j + 1]?.index ?? text.length;
    // Une autre capacité commence (« … from their hand. [On Your Opponent's Attack] [Once Per Turn] … ») :
    // l'effet s'arrête là, même si ce moment n'est pas géré par l'assistant.
    const next = OTHER_ABILITY.exec(text.slice(start, end));
    if (next) end = start + next.index;
    return text.slice(start, end).trim();
  }
  return null;
}

export function hasTiming(data: CardData | undefined, timing: Timing): boolean {
  return effectText(data, timing) !== null;
}

export { TIMINGS };

// ---------- Règles de début de partie données par le Leader ----------

/** « Under the rules of this game, your DON!! deck consists of 6 cards. » (10 par défaut). */
export function donDeckSize(data: CardData | undefined): number {
  const m = /your DON!! deck consists of (\d+) cards?/i.exec(data?.text ?? '');
  return m ? Number(m[1]) : 10;
}

/** Effet « At the start of the game, … » d'un Leader (résolu après les mulligans), ou null. */
export function startOfGameText(data: CardData | undefined): string | null {
  const m = /At the start of the game,?\s*([\s\S]*?)(?=\[(?:On Play|When Attacking|Activate: ?Main|DON!! x\d+|Your Turn|Opponent's Turn|Once Per Turn|End of Your Turn)\]|$)/i.exec(
    cleanText(data?.text ?? ''),
  );
  return m ? m[1].trim() : null;
}

/** Réactions reconnues : un événement de la partie déclenche l'effet d'une carte en jeu. */
export type ReactionKind =
  | 'playedFromTrash'
  | 'donReturned'
  | 'opponentCharacterKO'
  | 'characterKO'
  | 'ownCharacterKO'
  | 'leaderBattle'
  | 'opponentEvent'
  | 'ownEvent'
  | 'selfRested'
  | 'handTrashed'
  | 'opponentLifeRemoved'
  | 'anyLifeRemoved'
  | 'drawOutside'
  | 'battleKO'
  | 'attackDamage'
  | 'dealDamage'
  | 'selfKO'
  | 'selfKOByEffect'
  | 'selfKOByOpponent'
  | 'removedByYourEffect'
  | 'ownRemoved'
  | 'opponentBounced'
  | 'opponentAttack'
  | 'opponentBlocker'
  | 'opponentPlay'
  | 'ownPlay'
  | 'restedByYourEffect'
  | 'selfRestedByOpponent'
  | 'lifeZero'
  | 'lifeToHand'
  | 'damageOrKO'
  | 'leaderAttack'
  | 'battleEnd'
  | 'selfBattles'
  | 'givenDon'
  | 'turnStart'
  | 'handTrashedBy'
  | 'triggerActivated';

/** Texte d'une réaction : jusqu'à la ligne ou la capacité suivante (« gains [Banish] » reste dedans). */
const BODY = String.raw`((?:(?!\[(?:On Play|When Attacking|Activate: ?Main|Main|Counter|Trigger|On K\.O\.|End of Your Turn|Your Turn|Opponent's Turn|Once Per Turn|DON!! ?[xX] ?\d+|On Block|On Your Opponent's Attack)\])[^\n])*)`;
const MARKS = String.raw`((?:\[[^\]]+\]\s*)*)`;
const reaction = (when: string) => new RegExp(`${MARKS}${when}${BODY}`, 'i');

/** Réactions dont l'événement doit concerner la carte elle-même (« When this Character … »). */
export const SELF_REACTIONS: ReadonlySet<ReactionKind> = new Set<ReactionKind>([
  'selfRested', 'battleKO', 'attackDamage', 'selfKO', 'selfKOByEffect', 'selfKOByOpponent', 'selfRestedByOpponent', 'leaderAttack', 'battleEnd', 'selfBattles',
]);

/** Réaction « [coût :] When … , effet » ; les groupes nommés précisent la carte concernée. */
const when = (event: string) => new RegExp(`${MARKS}(?<cost>You may [^.:\\n\\[]*: )?(?:${event})[,.] ${BODY}`, 'i');
const ACTIVATED = String.raw`(?:When|This effect can be activated when)`;

const REACTIONS: Record<ReactionKind, RegExp> = {
  playedFromTrash: /((?:\[[^\]]+\]\s*)*)When a (?:(?<subject>\{[^}]+\} type )Character card|Character) is played from your trash, ([^\n]*?)(?=\n|\[(?:On|When|Activate|Trigger|Counter|Main)|$)/i,
  selfKOByOpponent: when(String.raw`When this Character is K\.O\.'d by your opponent's effect`),
  selfKOByEffect: when(String.raw`When this Character is K\.O\.'d by an effect`),
  selfKO: when(String.raw`When this Character is K\.O\.'d(?! by)`),
  removedByYourEffect: when(`${ACTIVATED} a Character is removed from the field by your effect`),
  ownRemoved: when(`${ACTIVATED} your (?<subject>[^,.]*?Character(?: card)?[^,.]*?) is removed from the field(?: by (?<by>an effect|your opponent's effect))?(?<orko> or K\\.O\\.'d)?`),
  opponentBounced: when(String.raw`When your opponent's Character is returned to the owner's hand by your effect`),
  opponentAttack: when(`${ACTIVATED} your opponent(?<chara>'s Character)? attacks`),
  opponentBlocker: when(String.raw`When your opponent activates (?:(?<evFirst>an Event or )|a )?\[Blocker\](?<orEvent> or an Event)?`),
  triggerActivated: when(String.raw`When a \[Trigger\] activates`),
  opponentPlay: when(`${ACTIVATED} your opponent plays a Character(?: with a base cost of (?<mincost>\\d+) or more(?<byeffect>, or when your opponent plays a Character using a Character's effect)?[^.]*)?`),
  ownPlay: when(String.raw`(?:When|This effect can be activated when) you play a Character(?<nobase> with no base effect from your hand)?(?<trig> with a \[Trigger\])?`),
  restedByYourEffect: when('If a Character is rested by your effect'),
  selfRestedByOpponent: when(String.raw`(?:When this Character becomes rested by your opponent's Character's effect|This effect can be activated when this Character is rested by your opponent's effect)`),
  lifeZero: when('When your number of Life cards becomes 0'),
  lifeToHand: when('When a card is added to your hand from your Life'),
  damageOrKO: when(String.raw`When you take damage or your Character with (?<minpower>\d+) base power or more is K\.O\.'d`),
  leaderAttack: when(String.raw`When this Leader attacks your opponent's Leader`),
  battleEnd: when(String.raw`(?:At the end of a battle in which this Character battles your opponent's Character(?: with a cost of (?<maxcost>\d+) or less)?|If this Character battles your opponent's Character)`),
  selfBattles: when(String.raw`When this Character battles "(?<attr>[^"]+)" attribute Characters`),
  givenDon: when('When this Leader or 1 of your Characters is given a DON!! card'),
  turnStart: when(String.raw`This effect can be activated at the start of your turn`),
  handTrashedBy: when(String.raw`When a card is trashed from your hand by your (?:"(?<stype>[^"]+)" type card's|\[(?<sname>[^\]]+)\] Leader's) effect`),
  donReturned: new RegExp(String.raw`((?:\[[^\]]+\]\s*)*)When (?:a|\d+ or more) DON!! cards? on your field (?:is|are) returned to your DON!! deck(?<own> by your effect)?, ` + BODY, 'i'),
  // « [Your Turn] [Once Per Turn] When your opponent activates an Event, … » (OP11-012, OP06-044).
  // « [Your Turn] [Once Per Turn] Draw 1 card when your opponent activates an Event » (OP01-004) : phrase inversée.
  opponentEvent: new RegExp(`${MARKS}(?:(?:When|This effect can be activated when) your opponent activates an Event(?<ortrig> or \\[Trigger\\])?[,.] ${BODY}|(Draw \\d+ cards?) when your opponent activates an Event)`, 'i'),
  ownEvent: reaction(String.raw`When you activate an Event, `),
  // « [Your Turn] When this Character becomes rested, … » (OP14-027, ST32-003).
  selfRested: reaction(String.raw`When this Character becomes rested, `),
  handTrashed: reaction(String.raw`When a card is trashed from your hand by an effect, `),
  opponentLifeRemoved: reaction(String.raw`When a card is removed from your opponent's Life cards, `),
  // « This effect can be activated when a card is removed from your or your opponent's Life cards. If … » (OP11-041).
  anyLifeRemoved: reaction(String.raw`(?:When|This effect can be activated when) a card is removed from your or your opponent's Life cards[,.] `),
  drawOutside: reaction(String.raw`When you draw a card outside of your Draw Phase, `),
  battleKO: reaction(String.raw`When this Character battles and K\.O\.'s your opponent's Character, `),
  attackDamage: reaction(String.raw`When this (?:Character|Leader)'s attack deals damage to your opponent's Life, `),
  dealDamage: reaction(String.raw`When you deal damage to your opponent's Life, `),
  opponentCharacterKO: new RegExp(String.raw`((?:\[[^\]]+\]\s*)*)(?<cost>You may [^.:\n\[]*: )?When (?:one of )?your opponent's Characters? is K\.O\.'d, ` + BODY, 'i'),
  characterKO: new RegExp(String.raw`((?:\[[^\]]+\]\s*)*)When a Character is K\.O\.'d, ` + BODY, 'i'),
  // « When one of your Characters with the <Wisdom> attribute and without [Blocker] is K.O.'d, … »
  // (Nico Robin EB05-010) : seuls les K.O. des Personnages du joueur qui remplissent la condition.
  ownCharacterKO: new RegExp(String.raw`((?:\[[^\]]+\]\s*)*)When (?:one of )?your (?<kinds>(?:\{[^}]+\} (?:or )?)+type )?Characters?(?<cond> (?:with|without)[^,]*?)? is K\.O\.'d,? ` + BODY, 'i'),
  // « When your Leader with a type including "Rocks Pirates" attacks or is attacked, … » (Edward.Newgate OP17-040).
  leaderBattle: new RegExp(String.raw`((?:\[[^\]]+\]\s*)*)When (?:your|this) Leader(?: with a type including "(?<type>[^"]+)"| with the \{(?<type2>[^}]+)\} type)? attacks or is attacked, ` + BODY, 'i'),
};

/** Réaction d'une carte : son texte et ses restrictions ([Your Turn], [Once Per Turn]…), ou null. */
export function reactionInfo(
  data: CardData | undefined,
  kind: ReactionKind,
): {
  text: string;
  once: boolean;
  yourTurn: boolean;
  opponentsTurn: boolean;
  don: number;
  leaderType?: string;
  /** Condition sur le Personnage mis K.O. (`ownCharacterKO`). */
  koFilter?: SearchFilter;
  /** « without [Blocker] » / « with [Blocker] » sur le Personnage mis K.O. */
  koBlocker?: boolean;
  /** Condition sur la carte qui a déclenché la réaction (« your {X} type Character is removed … »). */
  subjectFilter?: SearchFilter;
  byOpponent?: boolean;
  orEvent?: boolean;
  /** « your opponent's Character attacks » : pas l'attaque du Leader. */
  characterOnly?: boolean;
  /** DON!! « returned … by your effect » : pas quand l'adversaire les fait rendre. */
  ownEffectOnly?: boolean;
  /** « removed from the field » (… or K.O.'d, ou sans « by … effect ») : un K.O. au combat compte aussi. */
  orKO?: boolean;
  /** « … or plays a Character using a Character's effect » : le coût minimal ne compte alors pas. */
  orByEffect?: boolean;
  /** « When 2 or more DON!! cards … are returned ». */
  minDonReturned?: number;
  noBaseEffect?: boolean;
  needTrigger?: boolean;
  /** « activates an Event or [Trigger] » : le [Trigger] compte aussi. */
  orTrigger?: boolean;
  minCost?: number;
  maxCost?: number;
  minPower?: number;
  attribute?: string;
  source?: { type?: string; name?: string };
} | null {
  const m = REACTIONS[kind].exec(cleanText(data?.text ?? ''));
  if (!m) return null;
  const markers = m[1];
  const cond = m.groups?.cond;
  const blocker = cond ? /\b(with|without) \[Blocker\]/i.exec(cond) : null;
  // Texte : le dernier groupe trouvé (une réaction peut avoir deux tournures).
  const body = [...m].slice(2).reverse().find((g) => g !== undefined) ?? '';
  const g = m.groups ?? {};
  const kinds = g.kinds ?? '';
  const subject = g.subject ? parseFilter(g.subject) : undefined;
  if (subject) delete subject.category;
  const num = (v: string | undefined) => (v === undefined ? undefined : Number(v));
  return {
    // Coût écrit devant « When » : « You may rest this Stage: … ».
    text: `${g.cost ?? ''}${body.trim()}`,
    leaderType: g.type ?? g.type2,
    koFilter: cond || kinds ? parseFilter(`${kinds}Characters${(cond ?? '').replace(/\s*(?:and )?(?:with|without) \[Blocker\]/i, '')}`) : undefined,
    subjectFilter: subject,
    byOpponent: /opponent/i.test(g.by ?? '') || undefined,
    orEvent: !!(g.orEvent || g.evFirst) || undefined,
    orKO: !!g.orko || (kind === 'ownRemoved' && !g.by) || undefined,
    characterOnly: !!g.chara || undefined,
    ownEffectOnly: !!g.own || undefined,
    orByEffect: !!g.byeffect || undefined,
    minDonReturned: kind === 'donReturned' ? num(/When (\d+) or more DON!!/i.exec(m[0])?.[1]) : undefined,
    noBaseEffect: !!g.nobase || undefined,
    needTrigger: !!g.trig || undefined,
    orTrigger: !!g.ortrig || undefined,
    minCost: num(g.mincost),
    maxCost: num(g.maxcost),
    minPower: num(g.minpower),
    attribute: g.attr,
    source: g.stype || g.sname ? { type: g.stype, name: g.sname } : undefined,
    koBlocker: blocker ? /^with$/i.test(blocker[1]) : undefined,
    once: /Once Per Turn/i.test(markers) || /haven't drawn a card using this Leader's effect/i.test(body),
    yourTurn: /\[Your Turn\]/i.test(markers),
    opponentsTurn: /\[Opponent's Turn\]/i.test(markers),
    don: Number(/DON!! x(\d+)/i.exec(markers)?.[1] ?? 0),
  };
}

/** Texte d'une réaction « When a Character is played from your trash, … » (Leader Saint Gunko…). */
export function reactionText(data: CardData | undefined, kind: ReactionKind): string | null {
  return reactionInfo(data, kind)?.text ?? null;
}

/**
 * [Your Turn] / [Opponent's Turn] écrit devant le moment (« [Your Turn] [On Play] … ») ou au début
 * de son texte : l'effet ne vaut que pendant ce tour-là.
 */
export function timingRestriction(data: CardData | undefined, timing: string): 'yourTurn' | 'opponentsTurn' | null {
  const text = cleanText(data?.text ?? '');
  const esc = timing.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(': ', ': ?');
  const before = new RegExp(`\\[(Your Turn|Opponent's Turn)\\][\\s/]*(?:\\[[^\\]]+\\][\\s/]*)*\\[${esc}\\]`, 'i').exec(text);
  const inside = /^\[(Your Turn|Opponent's Turn)\]/i.exec(
    (timing === 'Main' || timing === 'Start of Game' || timing === 'Reaction' ? '' : effectText(data, timing as Timing)) ?? '',
  );
  const found = before?.[1] ?? inside?.[1];
  if (!found) return null;
  return /^your/i.test(found) ? 'yourTurn' : 'opponentsTurn';
}

/**
 * [Once Per Turn] écrit devant le moment (« [Once Per Turn] [When Attacking] … ») ou au début de son
 * texte (« [Activate:Main] [Once Per Turn] … », « [Your Turn] [Once Per Turn] … ») : une fois par tour.
 */
export function isOncePerTurn(data: CardData | undefined, timing: string): boolean {
  if (timing === 'Main' || timing === 'Start of Game' || timing === 'Reaction') return false;
  const text = cleanText(data?.text ?? '');
  const esc = timing.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(': ', ': ?');
  if (new RegExp(`\\[Once Per Turn\\][\\s/]*(?:\\[[^\\]]+\\][\\s/]*)*\\[${esc}\\]`, 'i').test(text)) return true;
  return /^(?:\[[^\]]+\]\s*)*\[Once Per Turn\]/i.test(effectText(data, timing as Timing) ?? '');
}

/**
 * [DON!! xN] écrit devant le moment (« [DON!! x1] [When Attacking] … ») ou au début de son texte
 * (« [Activate:Main] [DON!! x2] … ») : nombre de DON!! à avoir attachées, ou 0. Accepte les
 * variantes d'optcgapi (« DON!! X1 », « DON!!×1 », « DON!!x1 »).
 */
export function donRequirement(data: CardData | undefined, timing: string): number {
  if (timing === 'Main' || timing === 'Start of Game' || timing === 'Reaction') return 0;
  const text = cleanText(data?.text ?? '');
  const esc = timing.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(': ', ': ?');
  const don = String.raw`\[DON!! ?[x×] ?(\d+)\]`;
  const before = new RegExp(`${don}[\\s/]*(?:\\[[^\\]]+\\][\\s/]*)*\\[${esc}\\]`, 'i').exec(text);
  const inside = new RegExp(`^(?:\\[[^\\]]+\\]\\s*)*${don}`, 'i').exec(effectText(data, timing as Timing) ?? '');
  return Number(before?.[1] ?? inside?.[1] ?? 0);
}

/** Il manque des DON!! attachées pour cet effet : nombre requis, sinon 0. */
export function missingDon(card: CardInstance, timing: string, attached = card.attachedDon.length): number {
  const need = donRequirement(getCard(card.cardId), timing);
  return attached < need ? need : 0;
}

/** L'effet [Once Per Turn] de cette carte a-t-il déjà été utilisé ce tour ? */
export function usedThisTurn(state: GameState, card: CardInstance, timing: string): boolean {
  return card.usedOnce?.[timing] === state.turn.number && isOncePerTurn(getCard(card.cardId), timing);
}

// ---------- Effets à choix ----------

/** « Choose one: • A • B » (le joueur choisit) ou « Your opponent chooses one: … » (l'adversaire). */
export interface EffectChoice {
  chooser: 'self' | 'opponent';
  /** Texte avant le choix (coûts, étapes toujours faites). */
  before: string;
  options: string[];
  /** Texte après les options (« Then, add 1 card… ») : fait quelle que soit l'option. */
  after: string;
}

export function parseChoice(text: string): EffectChoice | null {
  const m = /^([\s\S]*?)\b(your opponent chooses one|choose one)\s*:\s*([\s\S]*)$/i.exec(text);
  if (!m) return null;
  const options = m[3]
    .split(/\s*•\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (options.length < 2) return null;
  // « Then, … » après la dernière option : commun à toutes (OP06-116, OP05-096).
  let after = '';
  const last = options.length - 1;
  const then = /(?<=\n|\.)\s*Then,/.exec(options[last]);
  if (then) {
    after = options[last].slice(then.index).trim();
    options[last] = options[last].slice(0, then.index).trim();
  }
  return { chooser: /opponent/i.test(m[2]) ? 'opponent' : 'self', before: m[1].trim(), options, after };
}

// ---------- Effets reconnus ----------

/** Déplacements de cartes de Vie reconnus. */
export type LifeAction = 'deckToLife' | 'lifeToHand' | 'handToLife' | 'opponentLifeToHand' | 'opponentLifeTrash' | 'lifeTrash';

/**
 * Une étape d'effet que l'assistant sait appliquer (le joueur choisit les cibles). `cond` : condition
 * « If … , » de la phrase où elle se trouve (vérifiée par l'assistant quand il la comprend).
 */
export type EffectStep = StepBody & TargetLimits & {
  /** Phrase qui laisse un choix (« up to », « you may »…) : jamais appliquée sans le joueur. */
  optional?: boolean;
  /** Une seule des étapes ainsi marquées peut se faire (« … instead of drawing 1 card »). */
  either?: boolean;
  cond?: string;
  /** Limites « maxCost » / « maxPower » de l'étape sur les valeurs imprimées (« base cost », « base power »). */
  baseCost?: boolean;
  basePower?: boolean;
  /** « cost equal to or less than the number of … » : plafond compté au moment de résoudre (`liveStep`). */
  capBy?: CapCounter;
  /** « choose … a cost of 6 or less instead » : plafond relevé quand la condition est vraie. */
  upgrade?: { cond: string; maxCost: number };
  /** « trash cards from the top of your Life cards until you have 1 » : Vies à garder. */
  keepLife?: number;
  /** « +1000 power … for every card trashed » : montant multiplié par les cartes défaussées par l'effet. */
  perTrashed?: boolean;
  /** « Draw a card for each of your {X} type Characters » : nombre multiplié par ces Personnages. */
  perOwn?: SearchFilter;
  /** « Trash / draw cards until you have N cards in your hand » : nombre calculé au moment de résoudre. */
  handSize?: number;
  /** « +N power for every … » : montant multiplié par ce que l'effet a déjà mis K.O., replacé ou épuisé. */
  per?: { what: 'ko' | 'placed' | 'rested'; every: number };
  /** « Leader and (up to) N Character » : maximum par type de cible (et non N + 1 cibles au choix). */
  quota?: { leader: number; characters: number };
};

/** Précisions sur les cartes qu'une étape peut viser, au-delà des plafonds « maxCost » / « maxPower ». */
export interface TargetLimits {
  exactCost?: number;
  minCost?: number;
  exactPower?: number;
  minPower?: number;
  /** « with a DON!! card given », « that has 2 or more DON!! cards given ». */
  minDon?: number;
  /** « other than [X] ». */
  exclude?: string;
  /** « … and a [Trigger] ». */
  withTrigger?: boolean;
  /** « your opponent's rested Characters » pour un malus. */
  targetRested?: boolean;
}

/** Une précision écrite après « Characters » (« with a base power of 6000 or less », « other than [X] »). */
const LIMIT = String.raw`(?:,? (?:with|and|that has) (?:a (?:base )?(?:cost|power) of \d+(?: or (?:less|more))?|a (?:base )?cost \d+ or less|(?:a|\d+ or more) DON!! cards? given|\d+ (?:base )?power(?: or (?:less|more))?|a \[Trigger\])| other than \[[^\]]+\])`;

function limitsOf(text: string): TargetLimits & { maxCost?: number; maxPower?: number } {
  const out: TargetLimits & { maxCost?: number; maxPower?: number } = {};
  const cost = /cost (?:of )?(\d+)( or less| or more)?/i.exec(text);
  if (cost) out[!cost[2] ? 'exactCost' : /less/i.test(cost[2]) ? 'maxCost' : 'minCost'] = Number(cost[1]);
  const power = /power of (\d+)( or less| or more)?/i.exec(text) ?? /(\d+) (?:base )?power( or less| or more)?/i.exec(text);
  if (power) out[!power[2] ? 'exactPower' : /less/i.test(power[2]) ? 'maxPower' : 'minPower'] = Number(power[1]);
  const don = /(a|\d+ or more) DON!! cards? given/i.exec(text);
  if (don) out.minDon = parseInt(don[1], 10) || 1;
  const exclude = /other than \[([^\]]+)\]/i.exec(text)?.[1];
  if (exclude) out.exclude = exclude;
  if (/a \[Trigger\]/i.test(text)) out.withTrigger = true;
  return out;
}

export type CapCounter = 'oppLife' | 'ownLife' | 'totalLife' | 'ownDon' | 'oppDon';

/** Ce que l'effet en cours a déjà fait (cartes défaussées, K.O., replacées, DON!! épuisées). */
export interface EffectCounts {
  trashed?: number;
  ko?: number;
  placed?: number;
  rested?: number;
}

/** Compteurs reconnus ; leur rang donne le coût factice (9000 + rang) lu par les expressions des étapes. */
const CAPS: { by: CapCounter; text: string; label: string }[] = [
  { by: 'oppLife', text: "the number of your opponent's Life cards", label: 'le nombre de Vies adverses' },
  { by: 'ownLife', text: 'your number of Life cards', label: 'ton nombre de Vies' },
  { by: 'totalLife', text: "the total of your and your opponent's Life cards", label: 'le total des Vies des deux joueurs' },
  { by: 'ownDon', text: 'the number of DON!! cards on your field', label: 'tes DON!! sur le terrain' },
  { by: 'oppDon', text: "the number of DON!! cards on your opponent's field", label: 'les DON!! sur le terrain adverse' },
];
const CAP_BASE = 9000;

/** « with a cost equal to or less than X » devient « with a cost of 900n or less ». */
function markCaps(text: string): string {
  const marked = CAPS.reduce(
    (t, cap, i) =>
      t.replace(
        new RegExp(`cost (?:of (\\d+) or more that is )?equal to or less than ${cap.text}`, 'gi'),
        (_, min) => `cost of ${CAP_BASE + i} or less${min ? ` with a cost of ${min} or more` : ''}`,
      ),
    text,
  );
  // « from your hand with a cost … » : le coût rejoint la description de la carte, avant la zone.
  return marked.replace(/(from your (?:hand|trash|deck)) (with a cost of 900\d or less(?: with a cost of \d+ or more)?)/gi, '$2 $1');
}

/** Retient le compteur d'une étape lue avec un coût factice. */
function readCap(step: EffectStep): EffectStep {
  const max = 'maxCost' in step ? step.maxCost : 'filter' in step ? step.filter?.maxCost : undefined;
  return max !== undefined && max >= CAP_BASE ? { ...step, capBy: CAPS[max - CAP_BASE].by } : step;
}

/** L'étape avec ses valeurs du moment : plafond de coût compté, bonus par carte défaussée. */
export function liveStep(step: EffectStep, state: GameState, player: PlayerId, counts: EffectCounts): EffectStep {
  const trashed = counts.trashed ?? 0;
  let live = step;
  if (step.per && live.kind === 'powerOwn') live = { ...live, amount: live.amount * Math.floor((counts[step.per.what] ?? 0) / step.per.every) };
  if (step.handSize !== undefined) {
    const size = state.players[player].zones.hand.length;
    if (live.kind === 'draw') live = { ...live, count: Math.max(0, step.handSize - size) };
    if (live.kind === 'trashFromHand') live = { ...live, count: Math.max(0, size - step.handSize) };
    if (live.kind === 'opponentHand') {
      const theirs = state.players[player === 'p1' ? 'p2' : 'p1'].zones.hand.length;
      live = { ...live, count: Math.max(0, theirs - step.handSize) };
    }
  }
  if (step.keepLife !== undefined && live.kind === 'life') live = { ...live, count: Math.max(0, state.players[player].zones.life.length - step.keepLife) };
  if (step.upgrade && live.kind === 'koOpponent') {
    const leader = state.cards[state.players[player].zones.leader[0]];
    if (leader && checkCondition(step.upgrade.cond, state, leader) === true) live = { ...live, maxCost: step.upgrade.maxCost };
  }
  if (step.perTrashed && live.kind === 'powerOwn') live = { ...live, amount: live.amount * trashed };
  if (step.perTrashed && (live.kind === 'millSelf' || live.kind === 'draw')) live = { ...live, count: live.count * trashed };
  if (step.perOwn && (live.kind === 'draw' || live.kind === 'trashFromHand' || live.kind === 'powerOwn')) {
    const matching = state.players[player].zones.characters.filter((u) => matchesOnField(state, state.cards[u], step.perOwn!)).length;
    live = live.kind === 'powerOwn' ? { ...live, amount: live.amount * matching } : { ...live, count: live.count * matching };
  }
  const mine = state.players[player].zones;
  const theirs = state.players[player === 'p1' ? 'p2' : 'p1'].zones;
  const don = (z: typeof mine) => z.cost.length + [...z.leader, ...z.characters].reduce((n, u) => n + state.cards[u].attachedDon.length, 0);
  if (live.kind === 'returnDon' && live.matchOpponent) live = { ...live, count: Math.max(0, don(mine) - don(theirs)) };
  if (step.capBy) {
    const value = {
      oppLife: theirs.life.length,
      ownLife: mine.life.length,
      totalLife: mine.life.length + theirs.life.length,
      ownDon: don(mine),
      oppDon: don(theirs),
    }[step.capBy];
    const cap = (f: SearchFilter): SearchFilter => ({
      ...f,
      ...(f.maxCost !== undefined && f.maxCost >= CAP_BASE ? { maxCost: value } : {}),
      // « X or Y with a cost equal to … » : le plafond vaut pour chaque possibilité.
      ...(f.anyOf ? { anyOf: f.anyOf.map((a) => (f.maxCost !== undefined && f.maxCost >= CAP_BASE ? { ...a, maxCost: value } : cap(a))) } : {}),
    });
    if ('maxCost' in live && live.maxCost !== undefined) live = { ...live, maxCost: value };
    if ('filter' in live && live.filter) live = { ...live, filter: cap(live.filter) };
  }
  return live;
}

/** Précision affichée sous une étape plafonnée ou multipliée. */
export function stepNote(step: EffectStep, counts: EffectCounts): string | null {
  const trashed = counts.trashed ?? 0;
  if (step.per) {
    const what = { ko: 'Personnage mis K.O.', placed: 'carte replacée sous le deck', rested: 'DON!! épuisée' }[step.per.what];
    return `Par ${step.per.every > 1 ? `tranche de ${step.per.every} : ` : ''}${what} par cet effet : ${counts[step.per.what] ?? 0}`;
  }
  if (step.capBy) return `Coût maximal : ${CAPS.find((c) => c.by === step.capBy)!.label}`;
  if (step.perOwn) return 'Compté sur tes Personnages concernés';
  if (step.perTrashed) return `Par carte défaussée par cet effet : ${trashed}`;
  return null;
}

type StepBody =
  /** `opponent` : « your opponent returns 1 DON!! card from their field to their DON!! deck ». */
  /** `active` : seulement des DON!! actives de la zone de coût (« return 2 of your active DON!! cards », EB02-061). */
  /** `matchOpponent` : « until you have the same number … as your opponent » ; `count` est calculé (`liveStep`). */
  | { kind: 'returnDon'; count: number; opponent?: boolean; active?: boolean; orMore?: boolean; matchOpponent?: boolean }
  /** `opponent` : « your opponent draws 1 card ». */
  | { kind: 'draw'; count: number; opponent?: boolean }
  /** `upTo` : facultatif (« trash up to… », « you may trash… », « any number »). */
  /** `orDon` : « … or rest N of your DON!! cards » ; `orField` : « … or 1 [X] from your hand or field ». */
  | { kind: 'trashFromHand'; count: number; filter?: SearchFilter; upTo?: boolean; orDon?: number; orField?: string }
  /** `opponent` : « your opponent may add 1 DON!! card … » (avec son accord). */
  | { kind: 'addDon'; count: number; rested: boolean; opponent?: boolean }
  /** Toute la main remise dans le deck (`shuffle`, sinon dessous), puis autant de cartes piochées. */
  | { kind: 'handRedraw'; shuffle?: boolean }
  /** « Place 2 cards from your hand at the bottom of your deck » ; `self` : « this card and 1 card… » ; `cost` : « You may … : ». */
  | { kind: 'handToDeck'; count: number; where: 'top' | 'bottom' | 'topOrBottom'; self?: boolean; cost?: boolean; revealed?: boolean }
  /** « Your opponent returns 1 of their active Characters to the owner's hand » : il choisit. */
  | { kind: 'opponentReturns'; count: number; active?: boolean; maxCost?: number; bottom?: boolean }
  /** « Your opponent plays up to 1 Character card … from their hand ». */
  | { kind: 'opponentPlays'; count: number; filter: SearchFilter }
  /** `count` DON!! par cible ; `targets` : nombre de cibles maximum (1 par défaut, 99 = toutes) ; `self` : cette carte. */
  /** `cost` : « You may give 1 of your active DON!! cards to … : », à payer en entier. */
  | { kind: 'giveDon'; count: number; who?: OwnTarget; targets?: number; self?: boolean; active?: boolean; cost?: boolean }
  /** Coût « You may give your active Leader −5000 power during this turn ». */
  | { kind: 'weakenLeader'; amount: number }
  /**
   * « Up to 1 of your [Enel] cards gains [Double Attack] during this turn » : mots-clés gagnés
   * (`choice` : un seul au choix, « [Rush], [Banish] or [Unblockable] »), `turns` 1 = jusqu'au tour adverse suivant.
   */
  | { kind: 'keywordOwn'; count: number; keywords: Keyword[]; choice?: boolean; turns: number; who?: OwnTarget; self?: boolean; battle?: boolean; attribute?: string }
  /** `stage` : Terrains adverses ; `all` : tous ceux qui correspondent (« K.O. all rested Characters… »). */
  /** `total` : maxCost / maxPower portent sur la somme des cartes choisies (« with a total power of 4000 or less »). */
  /** `blocker` : « [Blocker] Characters » ; `active` : « active Characters ». */
  | { kind: 'koOpponent'; count: number; rested?: boolean; active?: boolean; blocker?: boolean; maxCost?: number; maxPower?: number; stage?: boolean; all?: boolean; any?: boolean; type?: string; total?: boolean; costEqualsDon?: boolean; notSelf?: boolean; or?: 'rest' | 'bounce'; orStage?: number }
  /** « Your opponent places N cards from their trash at the bottom of their deck » : il les choisit. */
  | { kind: 'opponentTrashToDeck'; count: number; filter?: SearchFilter }
  /** « Place up to N cards from your opponent's trash at the bottom of the owner's deck ». */
  | { kind: 'pickOpponentTrash'; count: number }
  /**
   * « That Character gains … », « if that Character has 5000 power or less, K.O. it » : s'applique aux
   * cartes visées par l'étape précédente.
   */
  | { kind: 'onTargets'; then: 'keyword' | 'noKO' | 'ko' | 'bottom' | 'koSelf' | 'noRefresh' | 'power' | 'bounce'; amount?: number; keyword?: Keyword; turns?: number; maxPower?: number; maxCost?: number; /** Seulement la carte retenue (« the Character played by this effect »). */ memoOnly?: boolean }
  /** `anyCard` : « Rest up to 1 of your opponent's cards » (Leader, Personnage, Terrain ou DON!!). */
  | { kind: 'restOpponent'; count: number; leader?: boolean; maxCost?: number; maxPower?: number; all?: boolean; anyCard?: boolean; blocker?: boolean; withDon?: boolean; filter?: SearchFilter }
  /**
   * « …will not become active in your opponent's next Refresh Phase » : statut « ne se redresse pas ».
   * `anyCard` : « rested cards » (Leader, Personnages, Terrains, DON!!) ; `don` : DON!! seulement.
   */
  | { kind: 'noRefreshOpponent'; count: number; leader?: boolean; rested?: boolean; maxCost?: number; maxPower?: number; anyCard?: boolean; don?: boolean; withDon?: boolean; all?: boolean; minDon?: number; withStage?: boolean }
  /** `own` : « return up to 1 of your Characters to the owner's hand » ; `self` : « return this Character … ». */
  | { kind: 'bounceOpponent'; count: number; any?: boolean; own?: boolean; self?: boolean; maxCost?: number; maxPower?: number; exactPower?: number; stages?: boolean; stagesOnly?: boolean; names?: string[]; filter?: SearchFilter; orBottom?: boolean; notSelf?: boolean }
  /** `long` : durée au-delà du tour (« until the start of your next turn »). */
  /** `self` : « this Character / this Leader gains … » : la carte qui porte l'effet. */
  | { kind: 'powerOwn'; amount: number; duration: 'turn' | 'battle'; who?: OwnTarget; all?: boolean; count?: number; long?: Duration; self?: boolean; maxBasePower?: number; perSubjectCost?: boolean; perReturned?: boolean }
  | { kind: 'powerOpponent'; amount: number; leader?: boolean; characters?: boolean; all?: boolean; count?: number; long?: Duration; any?: boolean; withDon?: boolean; attribute?: string; maxCost?: number; battle?: boolean; perField?: SearchFilter; perOwnDon?: boolean }
  | { kind: 'oppLifeToBottom'; count: number }
  /** DON!! déjà données, déplacées vers un de ses Personnages. */
  | { kind: 'moveDon'; count: number; who?: OwnTarget }
  /** « Give up to 1 DON!! card from its owner's cost area to its owner's Leader or 1 of their Characters ». */
  | { kind: 'giveAnyDon'; count: number }
  /** « Look at 1 card from the top of your opponent's deck » : vue par moi seul. */
  | { kind: 'peekOpponentDeck' }
  | { kind: 'costZero'; count: number }
  /** « The next time you play … from your hand during this turn, the cost will be reduced by N ». */
  | { kind: 'discount'; filter: SearchFilter; minCost: number; amount: number }
  /** Deux cartes jouées ensemble, l'une épuisée (secondMaxCost : l'une des deux doit coûter ce maximum). */
  | { kind: 'playPair'; from: 'trash' | 'hand'; filter: SearchFilter; secondMaxCost?: number; restedMaxCost?: number }
  /**
   * `dest` : main (défaut) ou jouée sur le terrain (« look at 5 …; play up to 1 … ») ;
   * `rest` : le reste sous le deck (défaut), défaussé, ou au choix dessus / dessous.
   */
  /** `reveal` : la carte prise est montrée à l'adversaire (« reveal up to 1 … and add it to your hand »). */
  | { kind: 'search'; look: number; take: number; filter: SearchFilter; dest?: 'hand' | 'play' | 'life' | 'trash'; rest?: 'bottom' | 'trash' | 'topOrBottom'; rested?: boolean; faceUp?: boolean; reveal?: boolean }
  /** « Trash all your face-up Life cards ». */
  | { kind: 'trashFaceUpLife' }
  /** « Add up to 2 Character cards … from your hand or trash to the top of your Life cards face-up ». */
  | { kind: 'toLife'; count: number; filter: SearchFilter; faceUp?: boolean; from?: 'trash' }
  /** « Look at all your Life cards; place 1 at the top of your deck » (le reste : étape « remettre en ordre »). */
  | { kind: 'lifeToDeck'; count: number }
  /** « Turn 1 card from the top (or bottom) of your Life cards face-up / face-down ». */
  | { kind: 'lifeFlip'; faceUp: boolean; where: 'top' | 'topOrBottom' | 'any'; count?: number }
  /** « If that card is …, you may play that card » (carte révélée juste avant). */
  | { kind: 'playRevealed'; filter: SearchFilter; rested?: boolean }
  /** « Place all of your Characters except this Character at the bottom of your deck ». */
  | { kind: 'bottomOwn' }
  | { kind: 'extraTurn' }
  /** « Reveal up to 1 [X] from your deck and add it to your hand ». */
  | { kind: 'searchDeck'; count: number; filter: SearchFilter }
  /** « Give up to 1 of your opponent's Characters −4 cost during this turn », « … gains +1 cost ». */
  | { kind: 'costMod'; amount: number; side: 'own' | 'opponent'; count: number; all?: boolean; duration: Duration; filter?: SearchFilter }
  /** « Trash 2 cards from the top of your deck ». */
  | { kind: 'millSelf'; count: number; upTo?: boolean }
  /** « Reveal 1 card from the top of your (opponent's) deck » : la carte devient le sujet des « If the revealed card … ». */
  | { kind: 'revealTop'; count: number; opponent?: boolean; life?: boolean }
  /** « Your opponent reveals their hand ». */
  /** `count` : seulement N cartes, tirées au hasard (« choose 2 cards from your opponent's hand … »). */
  | { kind: 'revealOpponentHand'; count?: number }
  /** Coût « You may reveal 3 cards with a type including "Rocks Pirates" from your hand: » (OP17-042). */
  | { kind: 'revealHand'; count: number; filter: SearchFilter }
  /** « Choose a cost » : nombre retenu pour « If the revealed card has the chosen cost ». */
  | { kind: 'chooseCost' }
  /** « Then, place the revealed card at the bottom of your deck ». */
  | { kind: 'revealedToBottom' }
  /** « Look at up to 1 card from the top of your or your opponent's Life cards and place it at the top or bottom ». */
  | { kind: 'lifePeek'; own: boolean; opponent: boolean }
  /** « Look at all of your (opponent's) Life cards and place them back … in any order ». */
  | { kind: 'lifeOrder'; opponent?: boolean }
  /** « Turn all of your Life cards face-down ». */
  | { kind: 'lifeFaceDown' }
  /** « Change the attack target to the selected Character » : nouvelle cible parmi ses cartes. */
  | { kind: 'changeTarget'; leader: boolean; name?: string; minPower?: number; type?: string; /** « make this Character the new target of the attack » (ST37-012). */ self?: boolean }
  /**
   * « Your Leader's base power becomes 7000 until … », « This Character's base power becomes the same
   * as your opponent's Leader('s power) during this turn ».
   */
  | { kind: 'basePower'; target: 'leader' | 'self' | 'opponent' | 'named' | 'chosen'; name?: string; value?: number; copyOpponentLeader?: boolean; copyAttacker?: boolean; duration: Duration; filter?: SearchFilter }
  /** « This Character's base power becomes the same as the selected Character's power » (adverse). */
  | { kind: 'copyPower' }
  /** « Swap the base power of the selected cards with each other » (deux cartes d'un même camp). */
  | { kind: 'swapPower'; side: 'own' | 'opponent'; leader?: boolean; filter?: SearchFilter; battle?: boolean }
  /** « Give up to N of your opponent's (rested) DON!! cards to 1 of your opponent's Characters ». */
  | { kind: 'giveOppDon'; count: number; rested?: boolean }
  /** Statut temporaire : « … cannot attack during this turn », « negate the effect of … ». */
  | {
      kind: 'status';
      status: 'noAttack' | 'noBlock' | 'noKO' | 'noKOBattle' | 'noKOEffect' | 'negated' | 'attackActive' | 'noRest' | 'noRefresh' | 'attackTax';
      /** Une autre carte que les cibles de l'étape précédente (« up to 1 … and up to 1 … cannot attack »). */
      other?: boolean;
      /** Second statut posé sur la même cible (« negate … and that Character cannot attack »). */
      also?: 'noAttack';
      side: 'own' | 'opponent';
      count: number;
      leader?: boolean;
      characters?: boolean;
      self?: boolean;
      all?: boolean;
      maxCost?: number;
      maxPower?: number;
      duration: Duration;
      who?: OwnTarget;
      /** « your opponent's rested Leader » : seulement les cartes épuisées. */
      rested?: boolean;
      /** « rested Leader or up to 1 … Characters » : le Leader adverse, s'il est épuisé, au lieu d'un Personnage. */
      restedLeader?: boolean;
      /** « during this battle » : retiré à la fin du combat. */
      battle?: boolean;
    }
  /** « Rest up to 1 of your opponent's DON!! cards ». */
  | { kind: 'restOpponentDon'; count: number }
  /** « Add up to 1 of your opponent's Characters … to the top or bottom of your opponent's Life cards face-up ». */
  | { kind: 'fieldToLife'; count: number; maxCost?: number; faceUp: boolean; topOnly?: boolean; filter?: SearchFilter; own?: boolean }
  /** « You cannot play Character cards (with a base cost of 7 or more) during this turn ». */
  | { kind: 'noPlayCharacters'; minCost: number }
  /** « Then, you cannot draw cards / attack a Leader / … during this turn ». */
  | { kind: 'selfBan'; ban: BanKind }
  /** « … at the end of this turn / battle » : programmé, puis résolu le moment venu (`text`). */
  | { kind: 'delayed'; when: 'turn' | 'battle'; text: string }
  /** « Your opponent rests N of their active DON!! cards at the start of their next Main Phase ». */
  | { kind: 'restDonNext'; count: number }
  /** « Reveal up to 1 … from your hand. Activate the [Trigger] effect of the revealed card ». */
  | { kind: 'revealTrigger'; filter: SearchFilter }
  /** « If the selected Character attacks during this turn, your opponent cannot activate [Blocker] ». */
  | { kind: 'unblockableSelect'; filter: SearchFilter; leader?: boolean }
  /** « If any of your Characters would be K.O.'d in battle during this turn, you may trash N card … instead ». */
  | { kind: 'koShield'; count: number }
  | { kind: 'winGame' }
  | { kind: 'negateOnPlay' }
  /** « Your opponent cannot activate [Blocker] (… with 2000 or less power) during this battle ». */
  | { kind: 'noBlocker'; maxPower?: number; maxCost?: number; minPower?: number }
  /** Coût « return / place N cards from your trash to your deck » (`shuffle` : mélangé, sinon dessous). */
  /** `upTo` : « any number » (autant de cartes que voulu). */
  | { kind: 'trashToDeck'; count: number; filter?: SearchFilter; shuffle?: boolean; upTo?: boolean }
  /** « Your opponent returns all cards in their hand to their deck and shuffles their deck ». */
  | { kind: 'opponentHandToDeck' }
  /** « Activate up to 1 {X} type Event from your hand » : son effet [Main], sans payer son coût. */
  | { kind: 'activateEvent'; count: number; filter?: SearchFilter; from?: 'trash' }
  | { kind: 'shuffleDeck' }
  /** « Trash up to 1 of your opponent's Characters with a cost of 2 or less » (pas un K.O.). */
  /** `own` : coût « trash 1 of your [Homies] type Characters ». */
  /** `orHand` : « … or 1 card from your hand ». */
  /** `all` : « Trash all of your Characters ». */
  | { kind: 'trashCharacter'; count: number; maxCost?: number; maxPower?: number; own?: boolean; notSelf?: boolean; filter?: SearchFilter; orHand?: boolean; all?: boolean; any?: boolean; /** Effet obligatoire sur les siens (retardé), pas un coût. */ must?: boolean }
  /** Coûts « You may trash this Character: » / « You may rest this Character: » / « rest 1 of your Characters… ». */
  /** `effect` : « trash this Character » comme effet (retardé), pas comme coût. */
  /** `minCost` : « trash this Character with a cost of 20 or more ». */
  | { kind: 'trashSelf'; effect?: boolean; minCost?: number }
  /** `cards` : « 1 of your [Enel] cards » (Leader, Personnage ou Terrain, autre que celle-ci). */
  /** `cards` + `don` : « rest 2 of your cards » (DON!! actives comprises) ; `leader` : « rest your Leader », `don` : « … or 1 of your DON!! cards ». */
  /** `effect` : « Then, rest this Character » (pas un coût). */
  | { kind: 'restOwn'; count: number; self?: boolean; filter?: SearchFilter; leaderOrStage?: boolean; cards?: boolean; notSelf?: boolean; leader?: boolean; don?: boolean; effect?: boolean }
  /** Coût « return 2 total of your currently given DON!! cards to your cost area rested ». */
  | { kind: 'returnGivenDon'; count: number }
  /** Coût « You may K.O. 1 of your Characters (other than this Character) ». */
  /** `stage` : « You may K.O. 1 of your Stages with a cost of 5 or less: » (The Franky Family OP18-072). */
  | { kind: 'koOwn'; count: number; filter?: SearchFilter; notSelf?: boolean; stage?: boolean; upTo?: boolean }
  | { kind: 'playFromDeck'; count: number; filter: SearchFilter; from?: PlayZone; rested?: boolean; cost?: boolean; orLife?: boolean; otherColor?: boolean; sameAsTrashed?: boolean }
  | { kind: 'playSelf'; from: 'trash' | 'hand' | 'any'; rested?: boolean }
  | { kind: 'restDon'; count: number; upTo?: boolean }
  /** `all` : « Set all of your {FILM} type Characters as active » ; `leader` : « set your Leader as active ». */
  | { kind: 'setActive'; count: number; filter?: SearchFilter; don?: boolean; self?: boolean; all?: boolean; leader?: boolean; orSelf?: boolean }
  /** `filter` / `faceUp` : « add up to 1 {X} type card from your hand to the top of your Life cards face-up ». */
  /** `all` : « add / trash all of your Life cards ». */
  | { kind: 'life'; action: LifeAction; count: number; bottomAllowed?: boolean; filter?: SearchFilter; faceUp?: boolean; reveal?: boolean; all?: boolean }
  | { kind: 'fromTrash'; count: number; filter: SearchFilter }
  /** `own` : c'est ta main qui est visée (« your opponent chooses 1 card from your hand »). */
  | { kind: 'opponentHand'; count: number; dest: 'trash' | 'deckBottom'; chooser: 'random' | 'opponent'; optional?: boolean; own?: boolean }
  /** `cost` : coût « place 1 (of your) Character … at the bottom of … deck » ; `own` : un des siens. */
  /** `stage` : des Terrains au lieu de Personnages. */
  | { kind: 'bottomDeck'; self?: boolean; count: number; opponentOnly: boolean; maxCost?: number; maxPower?: number; all?: boolean; cost?: boolean; own?: boolean; notSelf?: boolean; filter?: SearchFilter; stage?: boolean }
  /** « Set the power of up to 1 of your opponent's Characters to 0 during this turn ». */
  | { kind: 'powerZero'; count: number }
  /** « Then, add this card to your hand » (Événement résolu, depuis la défausse). */
  | { kind: 'selfToHand' }
  | { kind: 'lookTopOrBottom'; look: number };

/** Zone d'où « play up to … from your … » joue les cartes. */
export type PlayZone = 'deck' | 'trash' | 'hand' | 'deckOrTrash' | 'handOrTrash';

export interface SearchFilter {
  /** Type entre guillemets, ex. « Straw Hat Crew ». */
  type?: string;
  /** Catégorie demandée (Character, Event, Stage). */
  category?: 'character' | 'event' | 'stage';
  /** Nom exclu (« other than [Nami] »). */
  exclude?: string;
  /** Coût maximal (« with a cost of 4 or less »). */
  maxCost?: number;
  /** Coût exact (« with a cost of 0 »). */
  exactCost?: number;
  /** Couleur demandée (« blue Event »). */
  color?: string;
  /** Noms acceptés en plus (« [Sanji] or Event card ») : une carte de ce nom convient toujours. */
  names?: string[];
  /** Carte avec un [Trigger] (« a card with a [Trigger] »). */
  trigger?: boolean;
  /** Attribut demandé (« with the "Wisdom" attribute », « (Slash) attribute card »). */
  attribute?: string;
  /** « X or Y » : la carte doit correspondre à l'une des descriptions (les autres champs sont ignorés). */
  anyOf?: SearchFilter[];
  /** Plusieurs catégories acceptées (« Event or Stage card »). */
  categories?: ('character' | 'event' | 'stage')[];
  /** Coût minimal (« with a cost of 5 or more »). */
  minCost?: number;
  /** Puissance de base : minimale, maximale ou exacte (« with 6000 power or more »). */
  minPower?: number;
  maxPower?: number;
  exactPower?: number;
  /** Contraintes sur l'ensemble choisi : « with different card names », « a total cost of 9 or less ». */
  distinctNames?: boolean;
  totalMaxCost?: number;
  /** « with a base cost of … », « with … base power … » : valeurs imprimées, pas les valeurs actuelles en jeu. */
  baseCost?: boolean;
  basePower?: boolean;
}

/** Filtre appliqué à une carte en jeu : coût et puissance actuels (sauf « base cost / base power »). */
export function matchesOnField(state: GameState, card: CardInstance, filter: SearchFilter): boolean {
  return matchesFilter(withGained(getCard(card.cardId), card), filter, { cost: currentCost(state, card), power: currentPower(state, card) });
}

/** La fiche d'une carte en jeu, attributs gagnés compris. */
export function withGained(data: CardData | undefined, card: CardInstance): CardData | undefined {
  if (!data || !card.gainedAttributes) return data;
  return { ...data, attribute: [data.attribute, ...card.gainedAttributes.map((a) => a.attribute)].join('/') };
}

/** L'ensemble de cartes choisies respecte-t-il les contraintes de groupe du filtre (noms différents, coût total) ? */
export function groupFits(datas: (CardData | undefined)[], filter: SearchFilter): boolean {
  if (filter.distinctNames) {
    const names = datas.map((d) => d?.name ?? '');
    if (names.some((n, i) => names.slice(0, i).some((m) => sameName(n, m)))) return false;
  }
  if (filter.totalMaxCost !== undefined && datas.reduce((s, d) => s + (d?.cost ?? 0), 0) > filter.totalMaxCost) return false;
  return true;
}

const num = (s: string | undefined) => (s === undefined ? undefined : Number(s));

/** Cartes à soi visées par un bonus : « [Enel] cards », « Characters or [Silvers Rayleigh] », « {Wano} type Leader or Characters ». */
export interface OwnTarget {
  names: string[];
  type?: string;
  /** « "Fish-Man" or "Merfolk" type » : l'un de ces types. */
  types?: string[];
  /** « with both the {Animal} and {Alabasta} types » : tous ces types. */
  allTypes?: string[];
  leader: boolean;
  characters: boolean;
  /** « your [Nami] Leader » / « your [Enel] Characters » : le nom ET ce rôle sont exigés. */
  nameRole?: 'leader' | 'character';
  /** Nom exclu (« other than [Edward.Newgate] »). */
  exclude?: string;
  /** « without a [When Attacking] effect » (et son plafond de coût). */
  without?: Timing;
  maxCost?: number;
  exactCost?: number;
  minPower?: number;
  maxPower?: number;
  /** « Your Leader with 5000 power or less and … » : plafond pour le Leader seul. */
  leaderMaxPower?: number;
  color?: string;
  /** « with the "Special" or "Wisdom" attribute » : l'un d'eux. */
  attributes?: string[];
  /** « other than this Character ». */
  notSelf?: boolean;
}

function parseOwnTarget(source: string): OwnTarget {
  const no = /without an? \[(On Play|When Attacking)\] effect(?: and with a cost of (\d+) or less)?/i.exec(source);
  if (no) {
    const rest: OwnTarget = parseOwnTarget(source.replace(no[0], ''));
    return { ...rest, without: no[1] as Timing, ...(no[2] ? { maxCost: Number(no[2]) } : {}) };
  }
  // Précisions retirées avant de chercher noms et types (« "Slash" attribute » n'est pas un type).
  const extra: Partial<OwnTarget> = {};
  let raw = source;
  if (/other than this (?:Character|card)/i.test(raw)) {
    extra.notSelf = true;
    raw = raw.replace(/other than this (?:Character|card)/i, '');
  }
  const attribute = /((?:(?:"[^"]+"|\([^)]+\)|<[^>]+>)(?: or )?)+) attribute/i.exec(raw);
  if (attribute) {
    extra.attributes = [...attribute[1].matchAll(/["(<]([^")>]+)[")>]/g)].map((m) => m[1]);
    raw = raw.replace(attribute[0], '');
  }
  const limit = limitsOf(raw.replace(/other than \[[^\]]+\]/gi, ''));
  if (limit.exactCost !== undefined) extra.exactCost = limit.exactCost;
  if (limit.maxCost !== undefined) extra.maxCost = limit.maxCost;
  if (limit.minPower !== undefined) extra.minPower = limit.minPower;
  if (limit.maxPower !== undefined) extra.maxPower = limit.maxPower;
  const color = /\b(red|green|blue|purple|black|yellow)\b/i.exec(raw.replace(/"[^"]*"|\{[^}]*\}|\[[^\]]*\]/g, ''));
  if (color) extra.color = color[1][0].toUpperCase() + color[1].slice(1).toLowerCase();
  const exclude = /other than \[([^\]]+)\]/i.exec(raw)?.[1];
  const text = raw.replace(/other than \[[^\]]+\]/gi, '');
  // « {Wano} type », « with a type including "Whitebeard" » (le type contient ce mot).
  const typeMatch = /(?:\{([^}]+)\}|\[([^\]]+)\]|"([^"]+)") type|type including (?:\{([^}]+)\}|"([^"]+)")/i.exec(text);
  // « {A} or {B} type » : l'un des types ; « both the {A} and {B} types » : les deux.
  const list = /((?:(?:\{[^}]+\}|"[^"]+")(?:,? (?:or|and) |, ))+(?:\{[^}]+\}|"[^"]+")) types?\b/i.exec(text);
  const listed = list ? [...list[1].matchAll(/\{([^}]+)\}|"([^"]+)"/g)].map((m) => m[1] ?? m[2]) : undefined;
  const both = !!listed && /\bboth the\b/i.test(text);
  // « {A} type Characters or … Characters with a type including "B" » : l'un ou l'autre.
  const every = [...text.matchAll(/(?:\{([^}]+)\}|"([^"]+)") type\b|type including (?:\{([^}]+)\}|"([^"]+)")/gi)].map((m) => m[1] ?? m[2] ?? m[3] ?? m[4]);
  const several = !listed && new Set(every).size > 1 && / or /i.test(text) ? every : undefined;
  const type = !listed && !several && typeMatch ? typeMatch[1] ?? typeMatch[2] ?? typeMatch[3] ?? typeMatch[4] ?? typeMatch[5] : undefined;
  const names = [...text.matchAll(/\[([^\]]+)\](?! type)/gi)].map((m) => m[1]);
  const role = /\[[^\]]+\] Leader\b/i.exec(text) ? 'leader' : /\[[^\]]+\] Characters?\b/i.exec(text) ? 'character' : undefined;
  // « [Nami] Leader » : le mot Leader précise le nom, il ne vise pas n'importe quel Leader.
  const rest = text.replace(/(\[[^\]]+\]) (?:Leader|Characters?)\b/gi, '$1');
  const leader = /\bLeader\b/i.test(rest);
  const characters = /\bCharacters?\b/i.test(rest);
  // « [Enel] cards » : seulement ce nom ; « cards » seul ou rien de précis : Leader et Personnages.
  const nothing = !leader && !characters && names.length === 0;
  return { names, type, ...(listed ? (both ? { allTypes: listed } : { types: listed }) : several ? { types: several } : {}), ...extra, leader: leader || nothing, characters: characters || nothing, ...(role ? { nameRole: role } : {}), ...(exclude ? { exclude } : {}) };
}

/** Cette carte à soi peut-elle recevoir le bonus ? */
export function matchesOwnTarget(data: CardData | undefined, isLeader: boolean, who: OwnTarget | undefined): boolean {
  if (!who) return true;
  if (!data) return false;
  if (who.exclude && cardNamed(data, who.exclude)) return false;
  if (who.without && hasTiming(data, who.without)) return false;
  if (who.maxCost !== undefined && (data.cost ?? 0) > who.maxCost) return false;
  if (who.exactCost !== undefined && (isLeader || data.cost !== who.exactCost)) return false;
  if (who.minPower !== undefined && (data.power ?? 0) < who.minPower) return false;
  if (who.maxPower !== undefined && (data.power ?? 0) > who.maxPower) return false;
  if (who.leaderMaxPower !== undefined && isLeader && (data.power ?? 0) > who.leaderMaxPower) return false;
  if (who.color && !data.colors.some((c) => c.toLowerCase() === who.color!.toLowerCase())) return false;
  if (who.attributes && !who.attributes.some((a) => data.attribute.toLowerCase().includes(a.toLowerCase()))) return false;
  if (who.names.some((n) => cardNamed(data, n)) && (!who.nameRole || (who.nameRole === 'leader') === isLeader)) return true;
  if (who.type && !data.subTypes.toLowerCase().includes(who.type.toLowerCase())) return false;
  if (who.types && !who.types.some((t) => data.subTypes.toLowerCase().includes(t.toLowerCase()))) return false;
  if (who.allTypes && !who.allTypes.every((t) => data.subTypes.toLowerCase().includes(t.toLowerCase()))) return false;
  return isLeader ? who.leader : who.characters;
}

/** Reconnaît les étapes courantes dans le texte d'un effet, dans l'ordre où elles apparaissent. */
export function parseEffect(raw: string): EffectStep[] {
  let steps = parsed.get(raw);
  if (!steps) parsed.set(raw, (steps = readSteps(raw)));
  // Une copie : l'appelant reste libre de la modifier.
  return cloneData(steps);
}

/**
 * « Up to 1 A and up to 1 B » sous un même verbe : la phrase est dédoublée (« K.O. up to 1 A and K.O.
 * up to 1 B ») pour que chaque cible ait son étape, avec la condition de la phrase.
 */
const TARGET_PAIRS: [RegExp, string][] = [
  [/(K\.O\. )(up to \d+ of your opponent's [^.:]*?) and (?=up to \d+ of your opponent's )([^.:]*)/gi, '$1$2 and $1$3'],
  [/(Place )(up to \d+ [^.:]*?) and (up to \d+ [^.:]*?)( at the bottom of the owner's deck)/gi, '$1$2$4 and $1$3$4'],
  [/\b(play )(up to \d+ [^.:]*?) and (up to \d+ [^.:]*?)( from your (?:hand or )?trash)/gi, '$1$2$4 and $1$3$4'],
  [/(up to \d+ of your opponent's [^.:]*?) and (up to \d+ of your opponent's [^.:]*?)( cannot attack[^.:]*)/gi, '$1$3 and $2$3'],
];

function readSteps(raw: string): EffectStep[] {
  const source = TARGET_PAIRS.reduce((t, [re, to]) => t.replace(re, to), markCaps(raw));
  const found: { at: number; step: EffectStep }[] = [];
  // Les phrases retardées sont mises de côté (remplacées par des espaces) : une seule étape « programmer ».
  let text = source;
  for (const d of delayedSentences(source)) {
    text = text.slice(0, d.start) + ' '.repeat(d.end - d.start) + text.slice(d.end);
    found.push({ at: d.at, step: { kind: 'delayed', when: d.when, text: d.text } });
  }
  const claim = (re: RegExp, make: (m: RegExpMatchArray) => EffectStep | EffectStep[]) => {
    const m = re.exec(text);
    if (!m) return;
    for (const step of [make(m)].flat()) found.push({ at: m.index as number, step });
    text = text.slice(0, m.index) + ' '.repeat(m[0].length) + text.slice(m.index + m[0].length);
  };
  claim(
    /select all of your opponent's Characters on their field\.\s*Until the end of your opponent's next turn, none of the selected Characters can attack unless your opponent trashes 2 cards from their hand whenever they attack/i,
    () => ({ kind: 'status', status: 'attackTax', side: 'opponent', count: 99, all: true, characters: true, duration: 'oppNextEnd' }),
  );
  // OP04-094, OP12-096 : un seul K.O., au plafond relevé si la condition est vraie.
  claim(/Choose up to 1 of your opponent's Characters with a cost of (\d+) or less and K\.O\. it\.\s*If (you have [^,]+), choose up to 1 of your opponent's Characters with a cost of (\d+) or less instead of a Character with a cost of \d+ or less/i, (m) => ({
    kind: 'koOpponent', count: 1, rested: false, maxCost: Number(m[1]), upgrade: { cond: m[2], maxCost: Number(m[3]) },
  }));
  claim(/K\.O\. up to 1 of your opponent's Characters with a cost of (\d+) or less\.\s*If (you have [^,]+), you may select your opponent's Character with a cost of (\d+) or less instead/i, (m) => ({
    kind: 'koOpponent', count: 1, rested: false, maxCost: Number(m[1]), upgrade: { cond: m[2], maxCost: Number(m[3]) },
  }));
  // « Select … and that card gains +2000. Then, if the selected card attacks … cannot activate [Blocker] » (OP07-057, OP12-077).
  claim(/Select up to 1 of your ((?:[^.[]|\[[^\]]*\])*?cards?) and that card gains \+(\d+) power during this turn\.\s*Then, if the selected card attacks during this turn, your opponent cannot activate \[Blocker\]/i, (m) => [
    { kind: 'powerOwn', amount: Number(m[2]), duration: 'turn', who: parseOwnTarget(m[1]), count: 1 },
    { kind: 'onTargets', then: 'keyword', keyword: 'Unblockable', turns: 0 },
  ]);
  claim(/Select up to 1 of your ((?:[^.[]|\[[^\]]*\])*?) cards?\.\s*Your opponent cannot activate \[Blocker\] if that (?:Leader or )?Character attacks during this turn/i, (m) => ({
    kind: 'unblockableSelect', filter: { ...parseFilter(m[1]), category: undefined }, leader: /Leader/i.test(m[1]),
  }));
  claim(/You may give (\d+) active DON!! cards to 1 of your (\[[^\]]+\]):\s*Your opponent cannot activate \[Blocker\] when the card given these DON!! cards attacks during this turn/i, (m) => [
    { kind: 'giveDon', count: Number(m[1]), active: true, who: parseOwnTarget(m[2]) },
    { kind: 'onTargets', then: 'keyword', keyword: 'Unblockable', turns: 0 },
  ]);
  claim(/(?<=If [^,]+, )your opponent cannot activate \[Blocker\] whenever your Leader attacks during this turn/i, () => ({
    kind: 'keywordOwn', count: 1, keywords: ['Unblockable'], turns: 0, who: { names: [], leader: true, characters: false },
  }));
  claim(/Your opponent cannot activate up to (\d+) \[Blocker\] Character that has (\d+) power or less during this turn/i, (m) => ({
    kind: 'status', status: 'noBlock', side: 'opponent', count: Number(m[1]), characters: true, maxPower: Number(m[2]), duration: 'turn',
  }));
  claim(/up to (\d+) of your opponent's Characters with (\d+) power or less cannot activate \[Blocker\] during this turn/i, (m) => ({
    kind: 'status', status: 'noBlock', side: 'opponent', count: Number(m[1]), characters: true, maxPower: Number(m[2]), duration: 'turn',
  }));
  claim(/activate the \[Main\] effect of up to (\d+) Event card with a cost of (\d+) or less in your trash/i, (m) => ({
    kind: 'activateEvent', count: Number(m[1]), filter: { category: 'event', maxCost: Number(m[2]) }, from: 'trash',
  }));
  claim(/All of your Characters with (\d+) base power or less gain \+(\d+) power until the end of your opponent's next End Phase/i, (m) => ({
    kind: 'powerOwn', amount: Number(m[2]), duration: 'turn', long: 'oppNextEnd', all: true, maxBasePower: Number(m[1]), who: { names: [], leader: false, characters: true },
  }));
  claim(/all of your Characters with a type including "([^"]+)" gain \+(\d+) cost until the end of your opponent's next End Phase/i, (m) => ({
    kind: 'costMod', side: 'own', count: 99, all: true, amount: Number(m[2]), duration: 'oppNextEnd', filter: { type: m[1], category: 'character' },
  }));
  claim(/Your Leader gains \+(\d+) power for each of your Characters during this turn/i, (m) => ({
    kind: 'powerOwn', amount: Number(m[1]), duration: 'turn', count: 1, who: { names: [], leader: true, characters: false }, perOwn: { category: 'character' },
  }));
  claim(/all of your \[([^\]]+)\] cards' base power becomes (\d+) during this turn/i, (m) => ({ kind: 'basePower', target: 'named', name: m[1], value: Number(m[2]), duration: 'turn' }));
  claim(/\bset your \[([^\]]+)\] Leader as active/i, (m) => ({ kind: 'setActive', count: 1, leader: true, filter: { names: [m[1]] } }));
  claim(/All of your opponent's rested Characters with a cost of (\d+) or less will not become active in your opponent's next Refresh Phase/i, (m) => ({
    kind: 'noRefreshOpponent', count: 99, all: true, rested: true, maxCost: Number(m[1]),
  }));
  claim(/Up to (\d+) of your opponent's rested Characters with a cost of (\d+) or less that has (\d+) or more DON!! cards given will not become active in your opponent's next Refresh Phase/i, (m) => ({
    kind: 'noRefreshOpponent', count: Number(m[1]), rested: true, maxCost: Number(m[2]), minDon: Number(m[3]),
  }));
  // « Up to 1 rested Character with 3 or more DON!! cards given will not become active … » (OP15-025).
  claim(/Up to (\d+) rested Characters? with (\d+) or more DON!! cards given will not become active in your opponent's next Refresh Phase/i, (m) => ({
    kind: 'noRefreshOpponent', count: Number(m[1]), rested: true, minDon: Number(m[2]),
  }));
  claim(/your opponent chooses (\d+) of their Characters? with a cost of (\d+) or less and returns? (?:it )?to the owner's hand/i, (m) => ({ kind: 'opponentReturns', count: Number(m[1]), maxCost: Number(m[2]) }));
  claim(/Return up to (\d+) Stage to the owner's hand/i, (m) => ({ kind: 'bounceOpponent', count: Number(m[1]), any: true, stages: true, stagesOnly: true }));
  claim(/reveal a total of up to (\d+) ((?:[^.[]|\[[^\]]*\])*?) and add them to your hand/i, (m) => ({
    kind: 'search', look: Number(/Look at (\d+) cards/i.exec(text)?.[1] ?? 5), take: Number(m[1]), filter: parseFilter(m[2]), rest: restOf(text), reveal: true,
  }));
  claim(/play up to (\d+) Character card with a cost of (\d+) or less that is either \[([^\]]+)\] or has the <([^>]+)> attribute from your hand/i, (m) => ({
    kind: 'playFromDeck', count: Number(m[1]), from: 'hand',
    filter: { anyOf: [{ names: [m[3]], maxCost: Number(m[2]) }, { category: 'character', attribute: m[4], maxCost: Number(m[2]) }] },
  }));
  // « play up to 1 [A], up to 1 [B], and up to 1 [C], with a cost of 4 or less from your trash » (OP16-105) :
  // jusqu'à une carte de chaque nom, donc une étape par nom (un seul filtre à trois noms n'en laisserait jouer qu'une).
  claim(/play up to 1 \[([^\]]+)\], up to 1 \[([^\]]+)\], and up to 1 \[([^\]]+)\], with a cost of (\d+) or less from your trash/i, (m) =>
    [m[1], m[2], m[3]].map((name): EffectStep => ({ kind: 'playFromDeck', count: 1, from: 'trash', filter: { names: [name], maxCost: Number(m[4]) } })),
  );
  claim(/reveal up to 1 card from the top of your Life cards\.\s*This Character gains \+(\d+) power during this turn per 1 cost on the revealed card/i, (m) => [
    { kind: 'revealTop', count: 1, life: true },
    { kind: 'powerOwn', amount: Number(m[1]), duration: 'turn', count: 1, self: true, perSubjectCost: true },
  ]);
  claim(/Change the target of that attack to this Leader or to one of your \{([^}]+)\} type Character cards/i, (m) => ({ kind: 'changeTarget', leader: true, type: m[1] }));
  claim(/Your opponent's \[On Play\] effects are negated until the end of your opponent's next turn/i, () => ({ kind: 'negateOnPlay' }));
  claim(/your opponent rests (\d+) of their active DON!! cards? at the start of their next Main Phase/i, (m) => ({ kind: 'restDonNext', count: Number(m[1]) }));
  claim(/reveal up to 1 ((?:[^.[]|\[[^\]]*\])*?) from your hand\.\s*Activate the \[Trigger\] effect of the revealed card/i, (m) => ({
    kind: 'revealTrigger',
    filter: parseFilter(m[1]),
  }));
  claim(/select up to 1 of your ((?:[^.[]|\[[^\]]*\])*?)\.\s*If the selected Character attacks during this turn, your opponent cannot activate \[Blocker\]/i, (m) => ({
    kind: 'unblockableSelect',
    filter: { ...parseFilter(m[1]), category: 'character' },
  }));
  claim(/If any of your Characters would be K\.O\.'d in battle during this turn, you may trash (\d+) cards? from your hand instead/i, (m) => ({
    kind: 'koShield',
    count: Number(m[1]),
  }));
  claim(/Your Leader and this Character's base power becomes (\d+) during this turn/i, (m) => [
    { kind: 'basePower', target: 'leader', value: Number(m[1]), duration: 'turn' },
    { kind: 'basePower', target: 'self', value: Number(m[1]), duration: 'turn' },
  ]);
  claim(/The base power of your Leader with a type including "([^"]+)" becomes (\d+) during this turn/i, (m) => ({
    kind: 'basePower', target: 'leader', value: Number(m[2]), duration: 'turn', cond: `your Leader's type includes "${m[1]}"`,
  }));
  claim(/set your Leader and all of your Characters as active/i, () => [
    { kind: 'setActive', count: 1, leader: true },
    { kind: 'setActive', count: 99, all: true, filter: { category: 'character' } },
  ]);
  claim(/you may trash (\d+) cards? from your hand or rest (\d+) of your DON!! cards?(?=\s*:)/i, (m) => ({
    kind: 'trashFromHand', count: Number(m[1]), upTo: true, orDon: Number(m[2]),
  }));
  claim(/you may trash (\d+) ((?:(?!\bor\b)[^.:])*?) from your hand or \1 \[([^\]]+)\] from your hand or field(?=\s*:)/i, (m) => ({
    kind: 'trashFromHand', count: Number(m[1]), upTo: true, filter: parseFilter(m[2]), orField: m[3],
  }));
  claim(/K\.O\. up to (\d+) of your opponent's Characters with a cost of (\d+) or your opponent's Stages with a cost of (\d+) or less/i, (m) => ({
    kind: 'koOpponent', count: Number(m[1]), exactCost: Number(m[2]), orStage: Number(m[3]),
  }));
  claim(/Your Leader with (\d+) power or less and up to (\d+) of your Characters gain \+(\d+) power during this turn/i, (m) => ({
    kind: 'powerOwn', amount: Number(m[3]), duration: 'turn', count: Number(m[2]) + 1, quota: { leader: 1, characters: Number(m[2]) },
    who: { names: [], leader: true, characters: true, leaderMaxPower: Number(m[1]) },
  }));
  claim(/\bSet this Character or up to (\d+) of your DON!! cards as active/i, (m) => ({ kind: 'setActive', count: Number(m[1]), don: true, orSelf: true }));
  const add = (re: RegExp, make: (m: RegExpMatchArray) => EffectStep) => {
    for (const m of text.matchAll(re)) {
      const step = make(m);
      // « with a base cost of 4 or less » : coût imprimé ; sinon le coût actuel en jeu (passifs compris).
      if (/base cost/i.test(m[0])) step.baseCost = true;
      if (/base power/i.test(m[0])) step.basePower = true;
      found.push({ at: m.index ?? 0, step });
    }
  };
  // « … from your hand rested », « play this card rested » : la carte arrive épuisée.
  const restedAfter = (m: RegExpMatchArray) => /^,? rested\b/i.test(text.slice((m.index ?? 0) + m[0].length));

  // Coût « DON!! −1 : … » (le « − » peut manquer dans les vieux caches : « DON!! 1: »).
  // « DON!! −2, you may rest this Stage: » (Thousand Sunny) : coût suivi d'un second coût.
  // « DON!! 2, You may trash 1 card from your hand: » (OP09-078, signe perdu, « You » en majuscule).
  add(/DON!!\s*[-−]?(\d+)\s*(?=[:(]|,\s*you may\b)/gi, (m) => ({ kind: 'returnDon', count: Number(m[1]) }));
  // « (1): » en tête de capacité : épuiser 1 DON!! active (OP05-119).
  add(/^(?:\s*\[[^\]]+\])*\s*\((\d+)\)\s*(?=:|You (?:may|can)\b)/g, (m) => ({ kind: 'restDon', count: Number(m[1]) }));
  // « You may return 2 of your active DON!! cards to your DON!! deck: » (EB02-061).
  add(/\breturn (\d+) of your active DON!! cards? to your DON!! deck(?=\s*:)/gi, (m) => ({ kind: 'returnDon', count: Number(m[1]), active: true }));
  // « You may reveal 3 cards with a type including "Rocks Pirates" from your hand: » (OP17-042).
  add(/\b(?:you may|and) reveal (?:a total of )?(\d+) ((?:[^.:[]|\[[^\]]*\])*?) from your hand(?=\s*:)/gi, (m) => ({ kind: 'revealHand', count: Number(m[1]), filter: parseFilter(m[2]) }));
  add(/(?<=draw \d+ cards? and )place the revealed card at the top of your deck/gi, () => ({ kind: 'handToDeck', count: 1, where: 'top', revealed: true }));
  // « negate the effect of …, and K.O. it ».
  add(/(?<=negate the effects? of [^.]*?), and K\.O\. it\b/gi, () => ({ kind: 'onTargets', then: 'ko' }));
  add(/\btrash all Characters\b/gi, () => ({ kind: 'trashCharacter', count: 99, all: true, any: true }));
  add(/(?<=Rest up to \d+ of your opponent's [^.]*?) and that Character will not become active in your opponent's next Refresh Phase/gi, () => ({ kind: 'onTargets', then: 'noRefresh' }));
 add(/\ball of your Characters with (\d+) base power and the \{([^}]+)\} type cannot be K\.O\.'d in battle until the end of your opponent's next End Phase/gi, (m) => ({
    kind: 'status', status: 'noKOBattle', side: 'own', count: 99, all: true, duration: 'oppNextEnd',
    who: { names: [], type: m[2], leader: false, characters: true, minPower: Number(m[1]), maxPower: Number(m[1]) },
  }));
  add(/\byou win the game\b/gi, () => ({ kind: 'winGame' }));
  add(/\byou may return (\d+) DON!! cards? from your field to your DON!! deck(?=\s*:)/gi, (m) => ({ kind: 'returnDon', count: Number(m[1]) }));
  add(/up to 1 of your Leader or Character cards' base power becomes (\d+) during this turn/gi, (m) => ({ kind: 'basePower', target: 'chosen', value: Number(m[1]), duration: 'turn' }));
  add(/This Character's base power becomes the same as the power of your opponent's attacking Leader or Character/gi, () => ({ kind: 'basePower', target: 'self', copyAttacker: true, duration: 'turn' }));
  add(/\bgive that card [-−](\d+) power during this turn/gi, (m) => ({ kind: 'onTargets', then: 'power', amount: -Number(m[1]) }));
  add(/(?<=Negate the effect[^.]*), and return it to the owner's hand/gi, () => ({ kind: 'onTargets', then: 'bounce' }));
  add(/Give up to (\d+) of your opponent's (\d+) cost Characters [-−](\d+) power during this turn/gi, (m) => ({
    kind: 'powerOpponent', amount: -Number(m[3]), leader: false, characters: true, count: Number(m[1]), maxCost: Number(m[2]),
  }));
  add(/\bUp to (\d+) of your opponent's Characters(?: with a (?:base )?cost of (\d+) or less)? cannot activate \[Blocker\] during this turn/gi, (m) => ({
    kind: 'status', status: 'noBlock', side: 'opponent', count: Number(m[1]), characters: true, maxCost: num(m[2]), duration: 'turn',
  }));
  add(/\bAll of your opponent's Characters with a (?:base )?cost of (\d+)(?: or less)? cannot activate \[Blocker\] during this turn/gi, (m) => ({
    kind: 'status', status: 'noBlock', side: 'opponent', count: 99, all: true, characters: true, maxCost: Number(m[1]), duration: 'turn',
  }));
  add(/\bYour Characters with a (?:base )?cost of (\d+) or less cannot be K\.O\.'d in battle during this turn/gi, (m) => ({
    kind: 'status', status: 'noKOBattle', side: 'own', count: 99, all: true, who: { names: [], leader: false, characters: true }, maxCost: Number(m[1]), duration: 'turn',
  }));
  add(/your opponent places (\d+) of their Characters? at the bottom of the owner's deck/gi, (m) => ({ kind: 'opponentReturns', count: Number(m[1]), bottom: true }));
  add(/Add up to (\d+) of your Characters with (?:(\d+) power|a cost of (\d+)) to the top( or bottom)? of the owner's Life cards( face-up)?/gi, (m) => ({
    kind: 'fieldToLife', count: Number(m[1]), own: true, topOnly: !m[4] || undefined, faceUp: !!m[5],
    filter: m[2] !== undefined ? { exactPower: Number(m[2]) } : { exactCost: Number(m[3]) },
  }));
  add(/\bplace (\d+) of your opponent's Characters with a cost of (\d+) or less at the top or bottom of your opponent's Life cards face-up/gi, (m) => ({
    kind: 'fieldToLife', count: Number(m[1]), maxCost: Number(m[2]), faceUp: true,
  }));
  add(/\badd up to (\d+) ((?:[^.:[]|\[[^\]]*\])*?) from your trash to the top of your Life cards( face-up)?/gi, (m) => ({
    kind: 'toLife', count: Number(m[1]), filter: parseFilter(m[2]), from: 'trash', ...(m[3] ? { faceUp: true } : {}),
  }));
  add(/(?<=: )Trash all of your Characters\b/gi, () => ({ kind: 'trashCharacter', count: 99, own: true, all: true }));
  add(/(?<=: )Play (\d+) (\[[^\]]+\]) from your trash/gi, (m) => ({ kind: 'playFromDeck', count: Number(m[1]), filter: parseFilter(m[2]), from: 'trash' }));
  add(/Give up to (\d+) of your currently given DON!! cards to 1 of your ((?:[^.:[]|\[[^\]]*\])*?Characters)/gi, (m) => ({ kind: 'moveDon', count: Number(m[1]), who: parseOwnTarget(m[2]) }));
  add(/Give up to (\d+) DON!! cards? from its owner's cost area to its owner's Leader or 1 of their Characters/gi, (m) => ({ kind: 'giveAnyDon', count: Number(m[1]) }));
  add(/\bLook at 1 card from the top of your opponent's deck/gi, () => ({ kind: 'peekOpponentDeck' }));
  add(/\bThen, rest this Character\b/gi, () => ({ kind: 'restOwn', count: 1, self: true, effect: true }));
  add(/(?<=If you do, )trash this Character\b/gi, () => ({ kind: 'trashSelf', effect: true }));
  add(/\bthis Character's effect is negated during this turn/gi, () => ({ kind: 'status', status: 'negated', side: 'own', count: 1, self: true, duration: 'turn' }));
  add(/trash cards from the top of your Life cards until you have (\d+) Life cards?/gi, (m) => ({ kind: 'life', action: 'lifeTrash', count: 0, keepLife: Number(m[1]) }));
  add(/\bthe selected Character will not become active in your next Refresh Phase/gi, () => ({ kind: 'onTargets', then: 'noRefresh' }));
  // « you and your opponent trash cards from your hands until you each have 5 » (OP05-058).
  add(/you and your opponent trash cards from your hands until you each have (\d+) cards in your hands/gi, (m) => ({ kind: 'trashFromHand', count: 0, handSize: Number(m[1]) }));
  add(/you and your opponent trash cards from your hands until you each have (\d+) cards in your hands/gi, (m) => ({ kind: 'opponentHand', count: 0, dest: 'trash', chooser: 'opponent', handSize: Number(m[1]) }));
  add(/(?<=if that Character has a cost of (\d+) or less, )K\.O\. it\b/gi, (m) => ({ kind: 'onTargets', then: 'ko', maxCost: Number(m[1]) }));
  // « Give up to 1 of your opponent's (Special) attribute Characters −5000 power » (OP11-006).
  add(/\bGive up to (\d+) of your opponent's \(([^)]+)\) attribute Characters? [-−](\d+) power during this turn/gi, (m) => ({
    kind: 'powerOpponent', amount: -Number(m[3]), leader: false, characters: true, count: Number(m[1]), attribute: m[2],
  }));
  // « trash 1 card from the top of each of your and your opponent's Life cards » (OP11-102).
  add(/\btrash (\d+) cards? from the top of each of your and your opponent's Life cards/gi, (m) => ({ kind: 'life', action: 'lifeTrash', count: Number(m[1]) }));
  add(/\btrash (\d+) cards? from the top of each of your and your opponent's Life cards/gi, (m) => ({ kind: 'life', action: 'opponentLifeTrash', count: Number(m[1]) }));
  add(/\bdraw cards equal to the number of cards trashed/gi, () => ({ kind: 'draw', count: 1, perTrashed: true }));
  add(/\bdraw (?:up to )?(\d+|a) cards?(?! for each)/gi, (m) => ({ kind: 'draw', count: /^a$/i.test(m[1]) ? 1 : Number(m[1]) }));
  add(/\byour opponent draws (\d+|a) cards?/gi, (m) => ({ kind: 'draw', count: /^a$/i.test(m[1]) ? 1 : Number(m[1]), opponent: true }));
  add(/\byour opponent returns (\d+) DON!! cards? from their field to their DON!! deck/gi, (m) => ({ kind: 'returnDon', count: Number(m[1]), opponent: true }));
  // « Return DON!! cards … until you have the same number of DON!! cards on your field as your opponent » (OP08-074).
  add(/\breturn DON!! cards from your field to your DON!! deck until you have the same number of DON!! cards on your field as your opponent/gi, () => ({ kind: 'returnDon', count: 0, matchOpponent: true }));
  // « you take 1 damage » / « deal 1 damage to your opponent » : une Vie part en main.
  add(/\byou take (\d+) damage/gi, (m) => ({ kind: 'life', action: 'lifeToHand', count: Number(m[1]) }));
  add(/\bdeal (\d+) damage to your opponent/gi, (m) => ({ kind: 'life', action: 'opponentLifeToHand', count: Number(m[1]) }));
  add(/\byour opponent adds (\d+) cards? from (?:the top of )?their Life (?:cards|area) to their hand/gi, (m) => ({
    kind: 'life',
    action: 'opponentLifeToHand',
    count: Number(m[1]),
  }));
  // « You may trash any number of [FILM] type cards from your hand », « trash all cards from your hand ».
  add(/\btrash (?:any number of|all) ((?:[^.:[]|\[[^\]]*\])*?)cards from your hand/gi, (m) => ({
    kind: 'trashFromHand',
    count: 99,
    upTo: true,
    ...(m[1].trim() ? { filter: parseFilter(m[1]) } : {}),
  }));
  // « trash 1 card from your hand », « trash 1 card with a [Trigger] from your hand »,
  // « trash 1 {Big Mom Pirates} type card from your hand », « trash 1 Event or Stage card… ».
  add(/(\bmay )?\btrash (up to )?(\d+) ((?!of your)[^.:]*?) from your hand/gi, (m) => ({
    kind: 'trashFromHand',
    count: Number(m[3]),
    filter: parseFilter(m[4]),
    ...(m[1] || m[2] ? { upTo: true } : {}),
  }));
  // « …and set it as active, and add up to 4 additional DON!! cards and rest them » (Enel OP15-058) :
  // la seconde ajout, chaînée par « and », sans « from your DON!! deck ».
  add(/(?<!opponent (?:may )?)\bAdd (?:up to )?(\d+) (?:additional )?DON!! cards?(?: from your DON!! deck)? and (rest it|rest them|set it as active|set them as active)/gi, (m) => ({
    kind: 'addDon',
    count: Number(m[1]),
    rested: /rest/i.test(m[2]),
  }));
  // « draw 1 card, and add up to 1 DON!! card as rested from your DON!! deck » (EB05-036).
  add(/Add up to (\d+) DON!! cards? as (rested|active) from your DON!! deck/gi, (m) => ({
    kind: 'addDon',
    count: Number(m[1]),
    rested: /rest/i.test(m[2]),
  }));
  // « Give up to 2 rested DON!! cards to 1 of your [Enel] cards », « … to your Leader or 1 of your Characters ».
  // « Give up to 1 rested DON!! card to each of your [Alabasta] type Characters » : toutes les cartes visées.
  add(/Give up to (\d+) rested DON!! cards? to (each of )?((?:\[[^\]]*\]|[^.:[])*)/gi, (m) => ({
    kind: 'giveDon',
    count: Number(m[1]),
    // « to your Leader and set this Character as active » : la suite n'est pas une cible.
    who: parseOwnTarget(m[3].replace(/,? and (?:set|rest|draw|add|trash|play|K\.O\.)\b.*/i, '')),
    ...(m[2] ? { targets: 99 } : {}),
  }));
  // Plusieurs cibles, « … DON!! card(s) each » : « Give up to a total of 4 of your Leader or Characters 1 rested
  // DON!! Card each » (Mini-Merry), « Give up to 3 of your [Animal] type Characters up to 1 … each »,
  // « Give your Leader and 1 Character / all of your Characters up to 2 … each », « Give this Character up to 2 … ».
  add(
    /Give (?:up to (?:a total of )?(\d+) of your (?!opponent)((?:[^.:[]|\[[^\]]*\])*?)|your Leader and (1 Character|all of your Characters)|this (Leader or 1 of your Characters|Character|Leader)) (?:up to )?(\d+) rested DON!! cards?/gi,
    (m) => {
      const count = Number(m[5]);
      if (m[1]) return { kind: 'giveDon', count, who: parseOwnTarget(m[2]), targets: Number(m[1]) };
      if (m[3])
        return {
          kind: 'giveDon',
          count,
          who: parseOwnTarget('Leader or Characters'),
          ...(/all/i.test(m[3]) ? { targets: 99 } : { targets: 2, quota: { leader: 1, characters: 1 } }),
        };
      if (/or/i.test(m[4])) return { kind: 'giveDon', count, who: parseOwnTarget('Leader or Characters') };
      return { kind: 'giveDon', count, self: true };
    },
  );
  // « Up to 1 of your [Enel] cards gains [Double Attack] during this turn », « Your [Nami] Leader gains
  // [Unblockable] during this turn », « … gains [Rush], [Banish] or [Unblockable] during this turn ».
  add(
    /(?:Up to (\d+) of your (?!opponent)((?:[^.:[]|\[[^\]]*\])*?)|(your (?:\[[^\]]+\] |(?:\{[^}]+\}|"[^"]+"|\[[^\]]+\]) type )?Leader|this Character)) gains? ((?:\[(?:Rush: Character|Rush|Blocker|Double Attack|Banish|Unblockable)\](?:,? (?:and |or )?)?)+)(?: and (?:the [^.]*? attribute|\+\d+ power))? (during this turn|during this battle|until the end of your opponent's next (?:turn|End Phase))/gi,
    (m) => {
      const keywords = [...m[4].matchAll(/\[([^\]]+)\]/g)].map((x) => x[1] as Keyword);
      const subject = m[3] ?? '';
      return {
        kind: 'keywordOwn',
        count: m[1] ? Number(m[1]) : 1,
        keywords,
        choice: keywords.length > 1 && /\bor \[/i.test(m[4]) ? true : undefined,
        turns: /next/i.test(m[5]) ? 1 : 0,
        who: m[2] ? parseOwnTarget(m[2]) : parseOwnTarget(subject.replace(/^this Character$/i, 'Character')),
        ...(/^this Character$/i.test(subject) ? { self: true } : {}),
        ...(/battle/i.test(m[5]) ? { battle: true } : {}),
        // « … and the "Slash" attribute » : attribut gagné en même temps.
        ...(/ and the ["(<]([^")>]+)[")>] attribute/i.test(m[0]) ? { attribute: / and the ["(<]([^")>]+)[")>] attribute/i.exec(m[0])![1] } : {}),
      };
    },
  );
  // « K.O. up to 1 of your opponent's "The Seven Warlords of the Sea" type Characters with a cost of 4 or less ».
  // « K.O. up to 2 of your opponent's Characters with a total power of 4000 or less » (Sabo),
  // « K.O. your opponent's Characters with a total cost of 4 or less » (Loki) : limite sur la somme.
  add(/K\.O\. (?:up to (\d+) of )?your opponent's Characters with a total (cost|power) of (\d+) or less/gi, (m) => ({
    kind: 'koOpponent',
    count: m[1] ? Number(m[1]) : 99,
    total: true,
    maxCost: /cost/i.test(m[2]) ? Number(m[3]) : undefined,
    maxPower: /power/i.test(m[2]) ? Number(m[3]) : undefined,
  }));
  add(new RegExp(String.raw`K\.O\. up to (?:a total of )?(\d+) of your opponent's (rested |active )?(\[Blocker\] )?(?:(\{[^}]+\}|"[^"]+"|\[[^\]]+\]) type )?Characters?\b(?! with a total)((?:` + LIMIT + String.raw`)*)`, 'gi'), (m) => ({
    kind: 'koOpponent',
    count: Number(m[1]),
    rested: /rested/i.test(m[2] ?? ''),
    ...(/active/i.test(m[2] ?? '') ? { active: true } : {}),
    ...(m[3] ? { blocker: true } : {}),
    type: m[4]?.slice(1, -1),
    ...limitsOf(m[5]),
    // « …, or return it to the owner's hand » (OP05-096) : l'autre choix.
    ...(/^,? or return it to the owner's hand/i.test(text.slice((m.index ?? 0) + m[0].length)) ? { or: 'bounce' as const } : {}),
  }));
  // « K.O. or rest up to 1 of your opponent's Characters … » (Fukurou OP18-109) : au choix.
  add(new RegExp(String.raw`K\.O\. or rest up to (\d+) of your opponent's Characters?((?:` + LIMIT + ')*)', 'gi'), (m) => ({
    kind: 'koOpponent',
    count: Number(m[1]),
    ...limitsOf(m[2]),
    or: 'rest',
  }));
  // « K.O. up to 1 of your opponent's Stages with a cost of 3 or less ».
  add(new RegExp(String.raw`K\.O\. up to (\d+) of your opponent's Stages?((?:` + LIMIT + ')*)', 'gi'), (m) => ({
    kind: 'koOpponent',
    count: Number(m[1]),
    stage: true,
    ...limitsOf(m[2]),
  }));
  // « K.O. all rested Characters with a cost of 5 or less », « K.O. all of your opponent's Characters with … ».
  add(/K\.O\. all (of your opponent's )?(rested )?Characters(?: with a (?:base )?cost of (\d+) or less| with (\d+) (?:base )?power or less)?(?! other than)/gi, (m) => ({
    kind: 'koOpponent',
    count: 99,
    all: true,
    any: !m[1],
    rested: !!m[2],
    maxCost: num(m[3]),
    maxPower: num(m[4]),
  }));
  // « Rest this Character and up to 1 of your opponent's Characters » (OP03-028) : la carte elle-même aussi.
  add(/\bRest this Character and (?=up to \d+ of your opponent's)/gi, () => ({ kind: 'restOwn', count: 1, self: true }));
  add(new RegExp(String.raw`\b(?:(?<!K\.O\. or )Rest|(?<=Rest this Character )and) (?:up to (?:a total of )?)?(\d+) of your opponent's (Leader or )?(\[Blocker\] )?Characters?(?: cards?)?( or DON!! cards?)?((?:` + LIMIT + String.raw`)*)`, 'gi'), (m) => ({
    kind: 'restOpponent',
    count: Number(m[1]),
    leader: !!m[2],
    ...(m[3] ? { blocker: true } : {}),
    // « Characters or DON!! cards » (OP06-035) : les DON!! sont aussi des cibles.
    ...(m[4] ? { withDon: true } : {}),
    ...limitsOf(m[5]),
  }));
  // « Rest your opponent's Leader » : le Leader adverse seulement.
  add(/\bRest your opponent's Leader\b/gi, () => ({ kind: 'restOpponent', count: 1, leader: true }));
  // « Then, rest all of your opponent's Characters » (Shanks), « … with a cost of 5 or less ».
  add(/\bRest all (?:of )?your opponent's Characters(?: with a (?:base )?cost of (\d+) or less| with (\d+) (?:base )?power or less)?(?! other than)/gi, (m) => ({
    kind: 'restOpponent',
    count: 99,
    all: true,
    maxCost: num(m[1]),
    maxPower: num(m[2]),
  }));
  add(/Rest up to (\d+) of your opponent's DON!! cards?\b(?! or (?:\{|"|Characters))/gi, (m) => ({ kind: 'restOpponentDon', count: Number(m[1]) }));
  // « … DON!! cards or Characters with a cost of 6 or less » : les deux sont des cibles.
  add(new RegExp(String.raw`\bRest up to (\d+) of your opponent's DON!! cards? or Characters((?:` + LIMIT + ')*)', 'gi'), (m) => ({
    kind: 'restOpponent', count: Number(m[1]), withDon: true, ...limitsOf(m[2]),
  }));
  // « … DON!! cards or {Animal} or {SMILE} type Characters » (EB03-012) : le type ne vaut que pour les Personnages.
  add(/\bRest up to (\d+) of your opponent's DON!! cards? or ((?:(?:\{[^}]+\}|"[^"]+")(?:,? or )?)+ type) Characters?(?: with a (?:base )?cost of (\d+) or less)?/gi, (m) => ({
    kind: 'restOpponent',
    count: Number(m[1]),
    withDon: true,
    filter: parseFilter(m[2]),
    maxCost: num(m[3]),
  }));
  // Coût de modification : « Give up to 1 of your opponent's Characters −4 cost during this turn ».
  add(
    /Give (?:up to (?:a total of )?(\d+) of |(all of ))your opponent's Characters?(?: with a (?:base )?cost of (\d+) or less)? ([-−+])(\d+) cost(?: (during this turn|until the (?:start|end) of your (?:opponent's )?next (?:turn|End Phase)))?/gi,
    (m) => ({
      kind: 'costMod',
      side: 'opponent',
      count: m[2] ? 99 : Number(m[1]),
      all: !!m[2] || undefined,
      amount: (m[4] === '+' ? 1 : -1) * Number(m[5]),
      duration: parseDuration(m[6] ?? ''),
      filter: m[3] ? { maxCost: Number(m[3]) } : undefined,
    }),
  );
  // « Up to 1 of your Characters gains +1 cost until … », « All of your {X} type Characters gain +4 cost … ».
  add(
    /(?:Up to (\d+) of your|(All of your)) ((?:[^.:[]|\[[^\]]*\])*?)(?:Characters?|cards?|(?<=\])) gains? \+(\d+) cost(?: (during this turn|until the (?:start|end) of your (?:opponent's )?next (?:turn|End Phase)))?/gi,
    (m) => ({
      kind: 'costMod',
      side: 'own',
      count: m[2] ? 99 : Number(m[1]),
      all: !!m[2] || undefined,
      amount: Number(m[4]),
      duration: parseDuration(m[5] ?? ''),
      filter: m[3].trim() ? parseFilter(m[3]) : undefined,
    }),
  );
  add(/\btrash (?:up to )?(\d+) cards? from the top of your deck/gi, (m) => ({
    kind: 'millSelf',
    count: Number(m[1]),
    // « you may trash … », « trash up to … » (hors coût « … : ») : facultatif.
    ...((/\byou may $/i.test(text.slice(0, m.index)) || / up to /i.test(m[0])) && !/^[^.]*:/.test(text.slice((m.index ?? 0) + m[0].length)) ? { upTo: true } : {}),
  }));
  add(/\breveal (\d+) cards? from the top of (your|your opponent's) deck/gi, (m) => ({
    kind: 'revealTop',
    count: Number(m[1]),
    ...(/opponent/i.test(m[2]) ? { opponent: true } : {}),
  }));
  add(/\bChoose a cost\b/gi, () => ({ kind: 'chooseCost' }));
  // « Your opponent trashes 1 card from their hand and reveals their hand » (Morgans OP07-090).
  add(/\breveals? their hand\b/gi, () => ({ kind: 'revealOpponentHand' }));
  add(/\bplace the revealed card at the bottom of your deck/gi, () => ({ kind: 'revealedToBottom' }));
  // « Your opponent's rested Leader or up to 1 of your opponent's Characters … cannot attack » (PRB02-017) :
  // une seule cible ; « rested » et les limites ne valent chacun que pour leur côté du « or ».
  claim(
    new RegExp(String.raw`your opponent's rested Leader or up to (\d+) of your opponent's Characters((?:` + LIMIT + String.raw`)*) cannot attack (during this turn|until the (?:start|end) of your (?:opponent's )?next (?:turn|End Phase))`, 'i'),
    (m) => ({
      kind: 'status',
      status: 'noAttack',
      side: 'opponent',
      count: Number(m[1]),
      characters: true,
      restedLeader: true,
      ...limitsOf(m[2]),
      duration: parseDuration(m[3]),
    }),
  );
  // Statuts temporaires : « Up to 1 of your opponent's Leader or Character cards cannot attack during this turn ».
  add(
    // « … cannot be rested until the end of your opponent's next End Phase » : statut « ne peut pas s'épuiser ».
    new RegExp(String.raw`(?:up to (\d+) of )?your opponent's (?:active |(rested ))?(Leader or Character cards?|Leader|Characters?)(?: cards?)?((?:` + LIMIT + String.raw`)*) cannot (attack|be rested)(?: (during this turn|until the (?:start|end) of your (?:opponent's )?next (?:turn|End Phase)))?`, 'gi'),
    (m) => ({
      kind: 'status',
      status: /rested/i.test(m[5]) ? 'noRest' : 'noAttack',
      side: 'opponent',
      count: m[1] ? Number(m[1]) : 1,
      leader: /Leader/i.test(m[3]),
      characters: /Character/i.test(m[3]),
      ...(m[2] ? { rested: true } : {}),
      ...limitsOf(m[4]),
      duration: parseDuration(m[6] ?? ''),
      // Seconde cible d'une paire (voir TARGET_PAIRS) : une autre carte que la première.
      ...(/ cannot attack[^.:]* and $/i.test(text.slice(0, m.index)) ? { other: true } : {}),
    }),
  );
  // « None of your Characters can be K.O.'d by effects until … », « All of your Characters with 1000 base
  // power or less cannot be K.O.'d by your opponent's effects … », « this Character cannot be K.O.'d in battle ».
  add(
    /(?:\b(All|None) of your ((?:[^.:[]|\[[^\]]*\])*?)Characters(?: with (\d+) (?:base )?power or less)?|\b(this (?:Character|Leader))) (?:cannot|can) be K\.O\.'d( in battle| by (?:your opponent's )?effects)?(?: and gains \+\d+ power)?(?: (during this (?:turn|battle)|until the (?:start|end) of your (?:opponent's )?next (?:turn|End Phase)))?/gi,
    (m) => ({
      kind: 'status',
      status: /battle/i.test(m[5] ?? '') ? 'noKOBattle' : /effect/i.test(m[5] ?? '') ? 'noKOEffect' : 'noKO',
      side: 'own',
      count: m[4] ? 1 : 99,
      // « "ODYSSEY" or "Straw Hat Crew" type » : plusieurs types possibles, tous les Personnages sont proposés.
      ...(m[4] ? { self: true } : { all: true, who: { ...parseOwnTarget(/" or "|\} or \{/.test(m[2]) ? 'Characters' : `${m[2]}Characters`), leader: false } }),
      maxPower: num(m[3]),
      duration: parseDuration(m[6] ?? ''),
    }),
  );
  // « this Character cannot be K.O.'d in battle and gains +2000 power until the start of your next turn ».
  add(/\bthis Character cannot be K\.O\.'d[^.]*? and gains \+(\d+) power (during this (?:turn|battle)|until the (?:start|end) of your (?:opponent's )?next (?:turn|End Phase))/gi, (m) => ({
    kind: 'powerOwn',
    amount: Number(m[1]),
    duration: /battle/i.test(m[2]) ? 'battle' : 'turn',
    who: { names: [], leader: false, characters: true },
    count: 1,
    long: parseDuration(m[2]) !== 'turn' ? parseDuration(m[2]) : undefined,
    self: true,
  }));
  // « Negate the effect of up to 1 of your opponent's Characters (and that Character cannot attack …) ».
  add(
    /negate the effects? of up to (\d+) of your opponent's (Leader or Character cards?|Leader|Characters?)(?: cards?)?(?: with a (?:base )?cost of (\d+) or less| with (\d+) (?:base )?power or less)?((?: and that Character cannot attack)?(?: (?:during this turn|until the (?:start|end) of your (?:opponent's )?next (?:turn|End Phase))))?/gi,
    (m) => ({
      kind: 'status',
      status: 'negated',
      also: /cannot attack/i.test(m[5] ?? '') ? 'noAttack' : undefined,
      side: 'opponent',
      count: Number(m[1]),
      leader: /Leader/i.test(m[2]),
      characters: /Character/i.test(m[2]),
      maxCost: num(m[3]),
      maxPower: num(m[4]),
      duration: parseDuration(m[5] ?? ''),
    }),
  );
  // « Negate the effects of your opponent's Leader and all of their Characters during this turn » (P-100),
  // « Negate the effect of up to 1 of each of your opponent's Leader and Character cards » (OP10-098).
  add(/negate the effects? of (?:your opponent's Leader and all of their Characters|up to 1 of each of your opponent's Leader and Character cards)(?: (during this turn|until [^.]*))?/gi, (m) => ({
    kind: 'status',
    status: 'negated',
    side: 'opponent',
    count: 2,
    leader: true,
    characters: true,
    ...(/all of their/i.test(m[0]) ? { all: true } : { quota: { leader: 1, characters: 1 } }),
    duration: parseDuration(m[1] ?? ''),
  }));
  // « Up to 1 of your {SWORD} type Leader or Character cards can also attack active Characters during this turn ».
  add(/(?:up to (\d+) of your ((?:[^.:[]|\[[^\]]*\])*?)|(this Character|your Leader)) can also attack (?:your opponent's )?active Characters/gi, (m) => ({
    kind: 'status',
    status: 'attackActive',
    side: 'own',
    count: m[1] ? Number(m[1]) : 1,
    self: /this Character/i.test(m[3] ?? '') || undefined,
    who: m[2] ? parseOwnTarget(m[2]) : m[3] && /Leader/i.test(m[3]) ? { names: [], leader: true, characters: false } : undefined,
    duration: 'turn',
  }));
  // « Add up to 1 of your opponent's Characters … to the top or bottom of your opponent's Life cards face-up ».
  add(
    /(?:Add|Place) up to (\d+) (?:of your (?:opponent's )?)?(?:((?:\{[^}]+\}|"[^"]+"|\[[^\]]+\])(?: or (?:\{[^}]+\}|"[^"]+"|\[[^\]]+\]))?) type )?Characters?(?: with a (?:base )?cost of (\d+) or less)?(?: other than \[[^\]]+\])? (?:to|at) the top( or bottom)? of (?:your opponent's|their|the owner's) Life cards( face-up)?/gi,
    (m) => ({
      kind: 'fieldToLife',
      count: Number(m[1]),
      filter: m[2] || /other than/i.test(m[0]) ? parseFilter(`${m[2] ? `${m[2]} type ` : ''}${/other than \[[^\]]+\]/i.exec(m[0])?.[0] ?? ''}`) : undefined,
      maxCost: num(m[3]),
      topOnly: !m[4] || undefined,
      faceUp: !!m[5],
    }),
  );
  add(/Set the power of up to (\d+) of your opponent's Characters? to 0/gi, (m) => ({ kind: 'powerZero', count: Number(m[1]) }));
  add(/\badd this (?:Character )?card (?:from your trash )?to your hand\b/gi, () => ({ kind: 'selfToHand' }));
  add(/you cannot play (?:any )?Character cards(?: with a (?:base )?cost of (\d+) or more)?(?: on your field)? during this turn/gi, (m) => ({
    kind: 'noPlayCharacters',
    minCost: Number(m[1] ?? 0),
  }));
  const bans: [RegExp, BanKind][] = [
    [/you cannot add Life cards to your hand using your own effects during this turn/gi, 'lifeToHand'],
    [/you cannot set DON!! cards as active using Character effects during this turn/gi, 'activeDon'],
    [/you cannot attack a Leader during this turn/gi, 'attackLeader'],
    [/you cannot draw cards using your own effects during this turn/gi, 'draw'],
    [/you cannot play cards from your hand during this turn/gi, 'playFromHand'],
  ];
  for (const [re, ban] of bans) add(re, () => ({ kind: 'selfBan', ban }));
  // Effets retardés sur la carte elle-même (« Trash this Character at the end of this turn »).
  add(/^Trash this Character\b/gi, () => ({ kind: 'trashSelf', effect: true }));
  add(/^Place this Character at the bottom of the owner's deck/gi, () => ({ kind: 'bottomDeck', self: true, count: 1, opponentOnly: false }));
  add(
    /your opponent cannot activate (?:\[Blocker\]|(?:an?|up to 1) \[Blocker\] Character that has (\d+) (?:or less power|power or less)|the \[Blocker\] of any Character with (?:a cost of (\d+) or less|(\d+) or less power))/gi,
    (m) => ({ kind: 'noBlocker', maxPower: num(m[1] ?? m[3]), maxCost: num(m[2]) }),
  );
  add(/your opponent cannot activate an? \[Blocker\] Character that has (\d+) or more power/gi, (m) => ({ kind: 'noBlocker', minPower: Number(m[1]) }));
  add(/(?:You may|\band) (?:return|place) (\d+) ((?:[^.:[]|\[[^\]]*\])*?)cards?((?: with a type including "[^"]+")?) from your trash (to your deck and shuffle it|(?:to|at) the bottom of your deck)/gi, (m) => ({
    kind: 'trashToDeck',
    count: Number(m[1]),
    ...(`${m[2]}${m[3]}`.trim() ? { filter: parseFilter(`${m[2]}${m[3]}`) } : {}),
    ...(/shuffle/i.test(m[4]) ? { shuffle: true } : {}),
  }));
  add(/your opponent returns all cards in their hand to their deck and shuffles their deck/gi, () => ({ kind: 'opponentHandToDeck' }));
  add(/\bactivate up to (\d+) ((?:[^.[]|\[[^\]]*\])*?Events?(?: with a (?:base )?cost of \d+ or less)?) from your hand/gi, (m) => ({
    kind: 'activateEvent',
    count: Number(m[1]),
    filter: parseFilter(m[2]),
  }));
  // « Select up to 1 of your opponent's Characters … . The selected Character cannot attack … ».
  add(
    /select up to (\d+) of your opponent's Characters(?: with a (?:base )?cost of (\d+) or less)?\.\s*The selected Characters? cannot attack (during this turn|until the (?:start|end) of your (?:opponent's )?next (?:turn|End Phase))/gi,
    (m) => ({ kind: 'status', status: 'noAttack', side: 'opponent', count: Number(m[1]), characters: true, maxCost: num(m[2]), duration: parseDuration(m[3]) }),
  );
  add(/All of your opponent's Characters with (\d+) (?:base )?power or less cannot activate \[Blocker\] during this turn/gi, (m) => ({
    kind: 'status',
    status: 'noBlock',
    side: 'opponent',
    count: 99,
    all: true,
    characters: true,
    maxPower: Number(m[1]),
    duration: 'turn',
  }));
  // Phrases qui visent la cible de la phrase précédente (`onTargets`).
  add(/\bThat (?:Character|card) gains \[(Rush|Blocker|Double Attack|Banish|Unblockable)\] (during this turn|until the end of your opponent's next (?:turn|End Phase))/gi, (m) => ({
    kind: 'onTargets',
    then: 'keyword',
    keyword: m[1] as Keyword,
    turns: /next/i.test(m[2]) ? 1 : 0,
  }));
  add(/\bThe Character played (?:with|by) this effect gains \[(Rush|Blocker|Double Attack|Banish|Unblockable)\] during this turn/gi, (m) => ({
    kind: 'onTargets',
    then: 'keyword',
    keyword: m[1] as Keyword,
    turns: 0,
  }));
  add(/\bthat Character cannot be K\.O\.'d during this turn/gi, () => ({ kind: 'onTargets', then: 'noKO' }));
  add(/(?<=\bif that Character has (\d+) power or less, )K\.O\. it\b/gi, (m) => ({ kind: 'onTargets', then: 'ko', maxPower: Number(m[1]) }));
  add(/\bSelect up to (\d+) of your Characters\.\s*The selected Characters? cannot be K\.O\.'d during this (battle|turn)/gi, (m) => ({
    kind: 'status',
    status: 'noKO',
    side: 'own',
    count: Number(m[1]),
    who: { names: [], leader: false, characters: true },
    duration: 'turn',
    ...(/battle/i.test(m[2]) ? { battle: true } : {}),
  }));
  add(/\bselect your opponent's rested Leader and up to (\d+) Character cards?\.\s*The selected cards will not become active in your opponent's next Refresh Phase/gi, (m) => ({
    kind: 'noRefreshOpponent',
    count: 1 + Number(m[1]),
    leader: true,
    rested: true,
    quota: { leader: 1, characters: Number(m[1]) },
  }));
  // « Give up to 1 each of your opponent's Leader and Character cards -2000 power » (OP07-075).
  add(/\bGive up to (\d+) each of your opponent's Leader and Character cards [-−](\d+) power during this turn/gi, (m) => ({
    kind: 'powerOpponent',
    amount: -Number(m[2]),
    leader: true,
    characters: true,
    count: 2 * Number(m[1]),
    quota: { leader: Number(m[1]), characters: Number(m[1]) },
  }));
  add(/\bSelect up to (\d+) of your opponent's rested Characters\.\s*If the chosen Character has a cost equal to the number of DON!! cards given to it, K\.O\. it/gi, (m) => ({
    kind: 'koOpponent',
    count: Number(m[1]),
    rested: true,
    costEqualsDon: true,
  }));
  // « K.O. all Characters other than this Character » (Kaido OP08-119, OP01-094) : les deux camps.
  add(/\bK\.O\. all Characters other than this Character/gi, () => ({ kind: 'koOpponent', count: 99, all: true, any: true, notSelf: true }));
  // Fin de combat : « the opponent's Character you battled with » (carte retenue par la réaction).
  add(/\bplace the opponent's Character you battled with at the bottom of the owner's deck/gi, () => ({ kind: 'onTargets', then: 'bottom' }));
  // « Place the 1 Character played by this effect at the bottom of the owner's deck » (OP11-092).
  add(/\bplace the (?:\d+ )?Character played by this effect at the bottom of the owner's deck/gi, () => ({ kind: 'onTargets', then: 'bottom', memoOnly: true }));
  add(/\bK\.O\. the opponent's Character you battled with/gi, () => ({ kind: 'onTargets', then: 'ko' }));
  add(/(?<=If you do, )K\.O\. this Character/gi, () => ({ kind: 'onTargets', then: 'koSelf' }));
  add(/\bplace up to (\d+) cards? from your opponent's Life area at the bottom of the owner's deck/gi, (m) => ({ kind: 'oppLifeToBottom', count: Number(m[1]) }));
  add(/\bGive up to (\d+) total of your currently given DON!! cards to 1 of your Characters/gi, (m) => ({ kind: 'moveDon', count: Number(m[1]) }));
  // « give 1 Character −3000 power and the other −2000 power » (OP08-118) : deux malus distincts.
  add(/\bSelect up to 2 of your opponent's Characters, and give 1 Character [−-](\d+) power and the other [−-]\d+ power until the end of your opponent's next turn/gi, (m) => ({
    kind: 'powerOpponent', amount: -Number(m[1]), leader: false, characters: true, count: 1, long: 'oppNextEnd',
  }));
  add(/(?<=give 1 Character [−-]\d+ power and the other )[−-](\d+) power until the end of your opponent's next turn/gi, (m) => ({
    kind: 'powerOpponent', amount: -Number(m[1]), leader: false, characters: true, count: 1, long: 'oppNextEnd',
  }));
  add(/\bSet the cost of up to (\d+) of your opponent's Characters with no base effect to 0 during this turn/gi, (m) => ({ kind: 'costZero', count: Number(m[1]) }));
  add(/\bthe next time you play (?:a )?((?:[^.,[]|\[[^\]]*\])*?) with a cost of (\d+) or more from your hand during this turn, the cost will be reduced by (\d+)/gi, (m) => ({
    kind: 'discount', filter: parseFilter(m[1].replace(/ cards?$/i, '')), minCost: Number(m[2]), amount: Number(m[3]),
  }));
  add(/\bChoose up to 1 Character card with a cost of (\d+) or less and up to 1 Character card with a cost of (\d+) or less from your trash\.\s*Play 1 card and play the other card rested/gi, (m) => ({
    kind: 'playPair', from: 'trash', filter: { category: 'character', maxCost: Number(m[1]) }, secondMaxCost: Number(m[2]),
  }));
  add(/\breveal up to 2 ((?:[^.[]|\[[^\]]*\])*?) from your hand\.\s*Play 1 of the revealed cards and play the other card rested if it has a cost of (\d+) or less/gi, (m) => ({
    kind: 'playPair', from: 'hand', filter: parseFilter(m[1]), restedMaxCost: Number(m[2]),
  }));
  add(/\bUp to (\d+) of your ((?:(?:\{[^}]+\}|"[^"]+")(?: or )?)+ type Characters) can attack Characters on the turn in which (?:it is|they are) played/gi, (m) => ({
    kind: 'keywordOwn', count: Number(m[1]), keywords: ['Rush: Character'], turns: 0, who: parseOwnTarget(m[2]),
  }));
  add(/\bthis Leader cannot attack your opponent's Characters with a base cost of 7 or less during this turn/gi, () => ({ kind: 'selfBan', ban: 'leaderAttackSmall' }));
  add(/\bgive [−-](\d+) power during this turn to up to (\d+) of your opponent's Characters with a DON!! card given/gi, (m) => ({
    kind: 'powerOpponent', amount: -Number(m[1]), leader: false, characters: true, count: Number(m[2]), withDon: true,
  }));
  // Défausses vers le deck : « Your opponent places 3 Events from their trash … » (il choisit), « place up
  // to 1 card from your opponent's trash at the bottom of … » (tu choisis).
  add(/your opponent places (\d+) (cards?|Events?) from their trash at (?:the )?bottom of their deck/gi, (m) => ({
    kind: 'opponentTrashToDeck',
    count: Number(m[1]),
    ...(/event/i.test(m[2]) ? { filter: { category: 'event' as const } } : {}),
  }));
  add(/place up to (\d+) cards? from your opponent's trash at the bottom of (?:the owner's|their) deck/gi, (m) => ({
    kind: 'pickOpponentTrash',
    count: Number(m[1]),
  }));
  // Main cachée : celui qui « choisit » une carte qu'il ne voit pas la tire au hasard.
  add(/your opponent chooses (\d+) cards? from your hand; trash that card/gi, (m) => ({
    kind: 'opponentHand',
    count: Number(m[1]),
    dest: 'trash',
    chooser: 'random',
    own: true,
  }));
  add(/choose (\d+) cards? from your opponent's hand; your opponent reveals (?:those cards|that card)/gi, (m) => ({
    kind: 'revealOpponentHand',
    count: Number(m[1]),
  }));
  // Cartes ST13 et Vies : poser, retourner, révéler puis jouer.
  add(/\bYou may add (\d+) of your Characters with a cost of (\d+) or more and (\d+) power or more to the top of your Life cards face-up/gi, (m) => ({
    kind: 'fieldToLife',
    count: Number(m[1]),
    filter: { category: 'character', minCost: Number(m[2]), minPower: Number(m[3]) },
    own: true,
    topOnly: true,
    faceUp: true,
  }));
  add(/\bLook at (\d+) cards? from the top of your deck(?:;| and) add up to (\d+) ((?:[^.[]|\[[^\]]*\])*?) to the top of your Life cards( face-up)?/gi, (m) => ({
    kind: 'search',
    look: Number(m[1]),
    take: Number(m[2]),
    filter: /^cards?$/i.test(m[3].trim()) ? {} : parseFilter(m[3]),
    dest: 'life',
    ...(m[4] ? { faceUp: true } : {}),
    rest: restOf(text),
  }));
  add(/\bTrash all your face-up Life cards/gi, () => ({ kind: 'trashFaceUpLife' }));
  add(/\badd up to (\d+) ((?:[^.:[]|\[[^\]]*\])*?) from your hand or trash to the top of your Life cards( face-up)?/gi, (m) => ({
    kind: 'toLife',
    count: Number(m[1]),
    filter: parseFilter(m[2]),
    ...(m[3] ? { faceUp: true } : {}),
  }));
  add(/\bReveal up to (\d+) ((?:[^.:[]|\[[^\]]*\])*?) from your hand and add it to the top of your Life cards( face-down)?/gi, (m) => ({
    kind: 'life',
    action: 'handToLife',
    count: Number(m[1]),
    filter: parseFilter(m[2]),
    reveal: true,
  }));
  add(/\bLook at all (?:of )?your Life cards; place (\d+)(?: card)? at the top of your deck and place the rest back in your Life area in any order/gi, (m) => ({
    kind: 'lifeToDeck',
    count: Number(m[1]),
  }));
  // La seconde moitié (« place the rest back … in any order ») : remise en ordre des Vies restantes.
  add(/(?<=Look at all (?:of )?your Life cards; place \d+(?: card)? at the top of your deck )and place the rest back in your Life area in any order/gi, () => ({ kind: 'lifeOrder' }));
  add(/\bYou may trash (\d+) cards? from the top or bottom of your Life cards/gi, (m) => ({ kind: 'life', action: 'lifeTrash', count: Number(m[1]), bottomAllowed: true }));
  add(/\bturn (\d+) (?:of your face-up Life cards|cards? from the top( or bottom)? of your Life cards) face-(up|down)/gi, (m) => ({
    kind: 'lifeFlip',
    faceUp: /up/i.test(m[3]),
    where: /face-up Life/i.test(m[0]) ? 'any' : m[2] ? 'topOrBottom' : 'top',
    ...(Number(m[1]) > 1 ? { count: Number(m[1]) } : {}),
  }));
  add(/\bReveal 1 card from the top of your Life cards/gi, () => ({ kind: 'revealTop', count: 1, life: true }));
  add(/\bIf that card is (?:a |an )?((?:[^.,[]|\[[^\]]*\])*?), you may play that card( rested)?/gi, (m) => ({
    kind: 'playRevealed',
    filter: parseFilter(m[1]),
    ...(m[2] ? { rested: true } : {}),
  }));
  // « Reveal 1 card from the top of your deck and play up to 1 Character card with … » (OP08-052, ST12-010).
  add(/(?<=\breveal 1 card from the top of your deck(?:,| and) )play up to 1 ((?:[^.,[]|\[[^\]]*\])*?)( rested)?(?=[,.])/gi, (m) => ({
    kind: 'playRevealed',
    filter: parseFilter(m[1]),
    ...(m[2] ? { rested: true } : {}),
  }));
  // « … place it / the rest at the top or bottom of your deck » après une révélation : « Passer » la laisse dessus.
  if (/\breveal 1 card from the top of your deck/i.test(text))
    add(/\bplace (?:it|the rest) at the top or bottom of (?:your|the) deck/gi, () => ({ kind: 'revealedToBottom' }));
  // Cas isolés.
  add(/\bthis Character gains \[(Rush|Blocker|Double Attack|Banish|Unblockable)\](?=\.?\s*(?:\(|$))/gi, (m) => ({
    kind: 'keywordOwn',
    count: 1,
    keywords: [m[1] as Keyword],
    turns: 0,
    self: true,
  }));
  add(/\bPlace all of your Characters except this Character at the bottom of your deck/gi, () => ({ kind: 'bottomOwn' }));
  add(/\btake an extra turn after this one/gi, () => ({ kind: 'extraTurn' }));
  add(/\bReturn up to (\d+) Characters? with (\d+) base power to the owner's hand/gi, (m) => ({ kind: 'bounceOpponent', count: Number(m[1]), any: true, exactPower: Number(m[2]) }));
  add(/\bReturn up to (\d+) cards? with a cost of (\d+) or less to the owner's hand/gi, (m) => ({ kind: 'bounceOpponent', count: Number(m[1]), any: true, stages: true, maxCost: Number(m[2]) }));
  add(/\bReturn all of your ((?:\[[^\]]+\](?: and )?)+) Characters to the owner's hand/gi, (m) => ({
    kind: 'bounceOpponent',
    count: 99,
    own: true,
    names: [...m[1].matchAll(/\[([^\]]+)\]/g)].map((x) => x[1]),
  }));
  add(/\bK\.O\. up to (\d+) of your Characters with a type including "([^"]+)"/gi, (m) => ({
    kind: 'koOwn',
    count: Number(m[1]),
    upTo: true,
    filter: { type: m[2], category: 'character' },
  }));
  add(/\bThen, trash this Stage\b/gi, () => ({ kind: 'trashSelf', effect: true }));
  add(/(?<=, )place this Character at the bottom of the owner's deck(?! at)/gi, () => ({ kind: 'bottomDeck', self: true, count: 1, opponentOnly: false }));
  add(/\bLook at (\d+) cards? from the top of your deck and trash up to (\d+) cards?/gi, (m) => ({
    kind: 'search',
    look: Number(m[1]),
    take: Number(m[2]),
    filter: {},
    dest: 'trash',
    rest: restOf(text),
  }));
  add(/\bTrash up to (\d+) of your opponent's Life cards/gi, (m) => ({ kind: 'life', action: 'opponentLifeTrash', count: Number(m[1]) }));
  add(/\bReveal up to (\d+) (\[[^\]]+\]) from your deck and add it to your hand/gi, (m) => ({ kind: 'searchDeck', count: Number(m[1]), filter: parseFilter(m[2]) }));
  add(/\bGive up to (\d+) Characters? ([+\-−])(\d+) power during this turn/gi, (m) => ({
    kind: 'powerOpponent',
    amount: (m[2] === '+' ? 1 : -1) * Number(m[3]),
    leader: false,
    characters: true,
    any: true,
    count: Number(m[1]),
  }));
  add(/\bYour Leader with the [^.]*? gains \[(Rush|Blocker|Double Attack|Banish|Unblockable)\] during this turn/gi, (m) => ({
    kind: 'keywordOwn',
    count: 1,
    keywords: [m[1] as Keyword],
    turns: 0,
    who: { names: [], leader: true, characters: false },
    cond: /Your (Leader with the [^.]*?) gains/i.exec(m[0])![1],
  }));
  add(/\bChange the target of the attack to your \[((?:[^\]])+)\] with (\d+) base power or more/gi, (m) => ({ kind: 'changeTarget', leader: true, name: m[1], minPower: Number(m[2]) }));
  // Quantités variables : taille de main visée, main replacée puis repiochée, « any number ».
  add(/\btrash cards from your hand until you have (\d+) cards? in your hand/gi, (m) => ({ kind: 'trashFromHand', count: 0, handSize: Number(m[1]) }));
  add(/\bdraw cards so that you have (\d+) cards? in your hand/gi, (m) => ({ kind: 'draw', count: 0, handSize: Number(m[1]) }));
  add(
    /\b(?:return all cards in your hand to your deck and shuffle your deck|place all cards in your hand at the bottom of your deck in any order)\.\s*(?:Then|If you do), draw cards equal to the number you (?:returned|placed)/gi,
    (m) => ({ kind: 'handRedraw', ...(/shuffle/i.test(m[0]) ? { shuffle: true } : {}) }),
  );
  add(/\bK\.O\. any number of your ((?:[^.:[]|\[[^\]]*\])*?Characters(?: with a (?:base )?cost of \d+ or less)?)/gi, (m) => ({ kind: 'koOwn', count: 99, upTo: true, filter: parseFilter(m[1]) }));
  add(/\bYour Leader gains an additional \+(\d+) power during this turn for every Character K\.O\.'d/gi, (m) => ({
    kind: 'powerOwn',
    amount: Number(m[1]),
    duration: 'turn',
    who: { names: [], leader: true, characters: false },
    count: 1,
    per: { what: 'ko', every: 1 },
  }));
  add(/\bplace any number of ((?:[^.:[]|\[[^\]]*\])*?cards?(?: with a (?:base )?cost of \d+ or (?:more|less))?) from your trash at the bottom of your deck/gi, (m) => ({
    kind: 'trashToDeck',
    count: 99,
    upTo: true,
    filter: parseFilter(m[1]),
  }));
  // « You may place 2 cards from your hand at the bottom of your deck in any order and rest this Stage: » (OP09-060),
  // « You may place this card and 1 card from your hand … » (EB01-030), « Draw 2 cards and place 2 cards … ».
  add(/(\byou may )?\bplace (this (?:card|Character|Stage) and )?(\d+) cards? from your hand (?:at|on|to) the (top or bottom|top|bottom) of your deck/gi, (m) => ({
    kind: 'handToDeck',
    count: Number(m[3]),
    where: /or/i.test(m[4]) ? 'topOrBottom' : (m[4].toLowerCase() as 'top' | 'bottom'),
    ...(m[2] ? { self: true } : {}),
    ...(m[1] ? { cost: true } : {}),
  }));
  add(/\byou may rest any number of your DON!! cards/gi, () => ({ kind: 'restDon', count: 99, upTo: true }));
  // Choix laissés à l'adversaire sur son terrain, sa main ou ses DON!!.
  add(/your opponent returns (\d+) of their (active )?Characters? to the owner's hand/gi, (m) => ({
    kind: 'opponentReturns',
    count: Number(m[1]),
    ...(m[2] ? { active: true } : {}),
  }));
  add(/your opponent plays up to (\d+) ((?:[^.[]|\[[^\]]*\])*?) from their hand/gi, (m) => ({ kind: 'opponentPlays', count: Number(m[1]), filter: parseFilter(m[2]) }));
  add(/your opponent may add (\d+) DON!! cards? from their DON!! deck and set it as active/gi, (m) => ({ kind: 'addDon', count: Number(m[1]), rested: false, opponent: true }));
  // « K.O. up to 1 Character … » sans « of your opponent's » : n'importe quel Personnage.
  add(/K\.O\. up to (\d+) Characters?(?: with a (?:base )?cost of (\d+) or less)/gi, (m) => ({ kind: 'koOpponent', count: Number(m[1]), any: true, maxCost: num(m[2]) }));
  add(/Select up to 1 of your opponent's Characters\.\s*This Character's base power becomes the same as the selected Character's power/gi, () => ({ kind: 'copyPower' }));
  add(/Select (?:2 of (your opponent's|your) ((?:[^.:[]|\[[^\]]*\])*?)Characters([^.]*?)|(your Leader and 1 Character))\.\s*Swap the base power of the selected (?:Characters|cards) with each other during this (turn|battle)/gi, (m) => {
    const description = `${m[2] ?? ''}Characters${m[3] ?? ''}`;
    const max = /(\d+) (?:base )?power or less/i.exec(description)?.[1];
    const filter: SearchFilter = { ...parseFilter(description), ...(max ? { maxPower: Number(max), basePower: true } : {}) };
    return {
      kind: 'swapPower',
      side: /opponent/i.test(m[1] ?? '') ? 'opponent' : 'own',
      ...(m[4] ? { leader: true, quota: { leader: 1, characters: 1 } } : Object.keys(filter).some((k) => k !== 'category') ? { filter: { ...filter, category: 'character' } } : {}),
      ...(/battle/i.test(m[5]) ? { battle: true } : {}),
    };
  });
  add(/up to 1 of your opponent's Characters'? base power becomes (\d+) during this turn/gi, (m) => ({ kind: 'basePower', target: 'opponent', value: Number(m[1]), duration: 'turn' }));
  add(/\bgive (?:up to )?(\d+) (?:of your opponent's (rested )?DON!! cards?|DON!! cards? from your opponent's cost area) to 1 of your opponent's Characters/gi, (m) => ({
    kind: 'giveOppDon',
    count: Number(m[1]),
    ...(m[2] ? { rested: true } : {}),
  }));
  add(/Trash the same number of cards from the top of your deck as you did from your hand/gi, () => ({ kind: 'millSelf', count: 1, perTrashed: true }));
  const each = /Draw a card for each of your ((?:[^.:[]|\[[^\]]*\])*?Characters)\.\s*Then, trash the same number of cards from your hand/i;
  add(new RegExp(each.source, 'gi'), (m) => ({ kind: 'draw', count: 1, perOwn: parseFilter(m[1]) }));
  add(/(?<=Draw a card for each of your [^.]*\.\s*)Then, trash the same number of cards from your hand/gi, () => ({
    kind: 'trashFromHand',
    count: 1,
    perOwn: parseFilter(each.exec(text)![1]),
  }));
  add(/\bshuffle your deck\b/gi, () => ({ kind: 'shuffleDeck' }));
  add(new RegExp(String.raw`\btrash up to (\d+) of your opponent's Characters?((?:` + LIMIT + ')*)', 'gi'), (m) => ({
    kind: 'trashCharacter',
    count: Number(m[1]),
    ...limitsOf(m[2]),
  }));
  // Coûts sur ses propres cartes.
  add(/You may trash this (?:Character|Stage|card)(?: with a cost of (\d+) or more)?\s*(?::|and)/gi, (m) => ({ kind: 'trashSelf', ...(m[1] ? { minCost: Number(m[1]) } : {}) }));
  add(/You may rest this (?:Character|Stage|Leader|card)\s*(?::|and)/gi, () => ({ kind: 'restOwn', count: 1, self: true }));
  add(/\brest (?:up to )?(\d+) of your (?!DON|opponent|(?:\{[^}]+\}|"[^"]+"|\[[^\]]+\]) type Leader)((?:[^.:[]|\[[^\]]*\])*?Characters?(?: with (?:a (?:base )?cost of \d+ or (?:more|less)|\d+ (?:base )?power or (?:more|less)))?)/gi, (m) => ({
    kind: 'restOwn',
    count: Number(m[1]),
    filter: { ...parseFilter(m[2]), category: 'character' },
  }));
  // Coûts composés (« … and … : ») : la seconde partie n'a pas toujours son propre verbe.
  // « rest 3 of your DON!! cards and this Character: », « trash 1 card from your hand and rest this Stage: ».
  add(/(?:(?<=\brest \d+ of your [^.:]*)and|\band rest) this (?:Character|Stage|Leader|card)(?=\s*:| and trash\b)/gi, () => ({ kind: 'restOwn', count: 1, self: true }));
  add(/\band trash this (?:Character|Stage|card)(?=\s*:)/gi, () => ({ kind: 'trashSelf' }));
  // « rest this card and 3 of your DON!! cards: ».
  add(/(?<=\brest this (?:Character|Stage|card) )and (\d+) of your DON!! cards(?=\s*:)/gi, (m) => ({ kind: 'restDon', count: Number(m[1]) }));
  // « rest this Character and 1 of your Characters: », « … and 1 of your "Dressrosa" type Leader or Stage cards: ».
  add(/(?<=\brest this (?:Character|Stage|card) )and (\d+) of your Characters(?=\s*:)/gi, (m) => ({ kind: 'restOwn', count: Number(m[1]) }));
  add(/(?:(?<=\brest this (?:Character|Stage|card) )and|\brest) (\d+) of your ((?:\{[^}]+\}|"[^"]+"|\[[^\]]+\]) type )Leader or Stage cards/gi, (m) => ({
    kind: 'restOwn',
    count: Number(m[1]),
    filter: parseFilter(m[2]),
    leaderOrStage: true,
  }));
  // « rest this card and 1 of your [Enel] cards: » (The Ark Maxim OP06-117).
  add(/(?<=\brest this (?:Character|Stage|card) )and (\d+) of your (\[[^\]]+\]) cards(?=\s*:)/gi, (m) => ({
    kind: 'restOwn',
    count: Number(m[1]),
    filter: parseFilter(m[2]),
    cards: true,
    notSelf: true,
  }));
  // « with 10000 base power » : puissance exacte, que `parseFilter` ne lit pas sous cette forme.
  const exactPowerOf = (desc: string): SearchFilter => {
    const m = /with (\d+) (base )?power(?! or)/i.exec(desc);
    return m ? { exactPower: Number(m[1]), ...(m[2] ? { basePower: true } : {}) } : {};
  };
  // Coûts « trash 1 of your [Homies] type Characters other than this Character and … » (OP04-111),
  // « trash this Character and 1 of your Characters with a type including "Baroque Works": » (OP04-073).
  // Phrase retardée « Trash 1 of your [FILM] type Characters. » (OP06-006) : à faire, pas un coût.
  const trashOwn = (m: RegExpMatchArray, notSelf: boolean): EffectStep => {
    const filter = parseFilter(`${m[2] ?? ''} ${m[3] ?? ''}`.replace(/Characters?/i, ''));
    Object.assign(filter, exactPowerOf(m[3] ?? ''));
    return {
      kind: 'trashCharacter',
      count: Number(m[1]),
      own: true,
      ...(notSelf ? { notSelf } : {}),
      ...(Object.keys(filter).length ? { filter } : {}),
    };
  };
  add(/\b(?:you may|and) trash (\d+) of your ((?:[^.:[]|\[[^\]]*\])*?)Characters?((?: with (?:a type including "[^"]+"|a (?:base )?cost of \d+ or (?:more|less)|\d+ (?:base )?power(?: or (?:more|less))?))?)( other than this Character)?(?=\s*:| and )/gi, (m) => trashOwn(m, !!m[4]));
  add(/(?<=\btrash this Character )and (\d+) of your ((?:[^.:[]|\[[^\]]*\])*?)Characters?((?: with a type including "[^"]+")?)(?=\s*:)/gi, (m) => trashOwn(m, true));
  add(/^Trash (\d+) of your ((?:[^.:[]|\[[^\]]*\])*?)Characters?(?=\.?$)/g, (m) => ({ ...trashOwn(m, false), must: true }) as EffectStep);
  // « place 1 Character with a cost of 4 or less at the bottom of the owner's deck: » (OP04-055),
  // « place 1 of your Characters with 1000 base power at the bottom of your deck: » (EB01-011).
  add(/\b(?:you may|and) place (\d+) (of your )?Characters?((?: with (?:a (?:base )?cost of \d+ or (?:more|less)|\d+ (?:base )?power(?: or (?:more|less))?|a type including "[^"]+"))?)( other than this Character)? at the bottom of (your|the owner's) deck(?=\s*:)/gi, (m) => {
    const filter = parseFilter(m[3]);
    Object.assign(filter, exactPowerOf(m[3]));
    const own = !!m[2] || /^your$/i.test(m[5]);
    return {
      kind: 'bottomDeck',
      count: Number(m[1]),
      opponentOnly: false,
      cost: true,
      ...(own ? { own } : {}),
      ...(m[4] ? { notSelf: true } : {}),
      ...(Object.keys(filter).length ? { filter } : {}),
    };
  });
  // « return 1 of your "Dressrosa" type Characters with a cost of 4 or more to the owner's hand: » (OP10-056).
  add(/\b(?:you may|and) return (\d+) of your ((?:(?:\{[^}]+\}|"[^"]+"|\[[^\]]+\]) type )?)Characters?( with a (?:base )?cost of \d+ or more) to the owner's hand(?=\s*:)/gi, (m) => ({
    kind: 'bounceOpponent',
    count: Number(m[1]),
    own: true,
    filter: parseFilter(`${m[2]}${m[3]}`),
  }));
  // « give 1 of your active DON!! cards to 1 of your Leader or Character cards and … » (OP13-007).
  add(/\b(?:you may|and) give (\d+) (?:of your )?active DON!! cards? to 1 of your ((?:[^.:[]|\[[^\]]*\])*?)(?=\s*:| and )/gi, (m) => ({
    kind: 'giveDon',
    count: Number(m[1]),
    active: true,
    cost: true,
    who: parseOwnTarget(m[2]),
  }));
  // « give your 1 active Leader −5000 power during this turn » (Igaram OP04-002).
  add(/\b(?:you may|and) give (?:your (?:1 )?active Leader) [-−](\d+) power during this turn(?=\s*:| and )/gi, (m) => ({ kind: 'weakenLeader', amount: Number(m[1]) }));
  // Vies : « add 1 card from your Life area to your hand: » (OP01-013), « add / trash all of your Life cards: ».
  add(/\byou may add (\d+) cards? from your Life area to your hand/gi, (m) => ({ kind: 'life', action: 'lifeToHand', count: Number(m[1]) }));
  add(/\byou may (add|trash) all (?:of )?your Life cards(?: to your hand)?(?=\s*:)/gi, (m) => ({
    kind: 'life',
    action: /add/i.test(m[1]) ? 'lifeToHand' : 'lifeTrash',
    count: 99,
    all: true,
  }));
  // « rest your Leader: », « rest your 1 Leader: », « rest your Leader [Shirahoshi]: ».
  add(/\byou may rest your (?:1 )?Leader( \[[^\]]+\])?(?=\s*:)/gi, (m) => ({ kind: 'restOwn', count: 1, leader: true, ...(m[1] ? { filter: parseFilter(m[1]) } : {}) }));
  add(/\byou may rest your Leader or (\d+) of your Stage cards(?=\s*:)/gi, (m) => ({ kind: 'restOwn', count: Number(m[1]), leaderOrStage: true }));
  // « rest your <Slash> attribute Leader or 1 of your DON!! cards: » (ST32-001).
  add(/\byou may rest your (?:<([^>]+)> )?(?:attribute )?Leader or (\d+) of your DON!! cards(?=\s*:)/gi, (m) => ({
    kind: 'restOwn',
    count: Number(m[2]),
    leader: true,
    don: true,
    ...(m[1] ? { filter: { attribute: m[1] } } : {}),
  }));
  // « rest 2 of your cards: » (DON!! comprises), « rest 1 of your [Uta] cards: ».
  add(/\byou may rest (\d+) of your cards(?=\s*:)/gi, (m) => ({ kind: 'restOwn', count: Number(m[1]), cards: true, don: true }));
  add(/\byou may rest (\d+) of your (\[[^\]]+\]) cards(?=\s*:)/gi, (m) => ({ kind: 'restOwn', count: Number(m[1]), cards: true, filter: parseFilter(m[2]) }));
  // « place this Character at the bottom of the owner's deck: », « place this Character and 1 [Kin'emon] … from your trash … ».
  add(/\byou may place this (?:Character|Stage)(?= at the bottom of the owner's deck\s*:| and \d+ \[)/gi, () => ({ kind: 'bottomDeck', count: 1, self: true, cost: true, opponentOnly: false }));
  add(/(?<=\bplace this Character )and (\d+) (\[[^\]]+\])( with \d+ power) from your trash at the bottom of your deck/gi, (m) => ({
    kind: 'trashToDeck',
    count: Number(m[1]),
    filter: { ...parseFilter(m[2]), ...exactPowerOf(m[3]) },
  }));
  // « place 1 of your Stages at the bottom of your deck: », « place 1 Stage with a cost of 1 at the bottom of the owner's deck: ».
  add(/\byou may place (\d+) (of your )?Stages?((?: with a cost of \d+)?) at the bottom of (?:your|the owner's) deck(?=\s*:)/gi, (m) => ({
    kind: 'bottomDeck',
    count: Number(m[1]),
    opponentOnly: false,
    cost: true,
    stage: true,
    ...(m[2] ? { own: true } : {}),
    ...(m[3] ? { filter: parseFilter(m[3]) } : {}),
  }));
  // « play 1 [Kotori] from your hand: » (OP05-111).
  add(/\byou may play (\d+) (\[[^\]]+\]) from your hand(?=\s*:)/gi, (m) => ({ kind: 'playFromDeck', count: Number(m[1]), from: 'hand', filter: parseFilter(m[2]), cost: true }));
  // « return 1 or more DON!! cards from your field to your DON!! deck: ».
  add(/\byou may return (\d+) or more DON!! cards from your field to your DON!! deck(?=\s*:)/gi, (m) => ({ kind: 'returnDon', count: Number(m[1]), orMore: true }));
  add(/\byou may return (\d+) total of your currently given DON!! cards to your cost area rested(?=\s*:)/gi, (m) => ({ kind: 'returnGivenDon', count: Number(m[1]) }));
  // « trash 1 of your [Celestial Dragons] type Characters or 1 card from your hand: » (OP13-079).
  add(/\byou may trash (\d+) of your ((?:[^.:[]|\[[^\]]*\])*?)Characters? or \1 cards? from your hand(?=\s*:)/gi, (m) => ({
    kind: 'trashCharacter',
    count: Number(m[1]),
    own: true,
    orHand: true,
    ...(m[2].trim() ? { filter: parseFilter(m[2]) } : {}),
  }));
  // Coût « You may K.O. 1 of your Characters: », ou étape « Then, K.O. 1 of your [Dressrosa] type Characters. ».
  add(/(?:You may |\bThen, |\band )K\.O\. (\d+) of your (?!opponent)((?:[^.:[]|\[[^\]]*\])*?)Characters?((?: with a type including "[^"]+"(?: and a (?:base )?cost of \d+ or (?:more|less))?)?)( other than this Character)?\s*[:.]/gi, (m) => ({
    kind: 'koOwn',
    count: Number(m[1]),
    filter: `${m[2]}${m[3]}`.trim() ? parseFilter(`${m[2]}${m[3]}`) : undefined,
    notSelf: !!m[4] || undefined,
  }));
  add(/You may K\.O\. (\d+) of your Stages?((?: with a (?:base )?cost of \d+ or (?:less|more))?)\s*:/gi, (m) => ({
    kind: 'koOwn',
    count: Number(m[1]),
    stage: true,
    ...(m[2] ? { filter: parseFilter(m[2]) } : {}),
  }));
  // « up to 1 of your opponent's rested Characters with 6000 power or less will not become active in
  // your opponent's next Refresh Phase » (Lightning Dragon) : badge « ne se redresse pas ».
  // « Up to 2 of your opponent's rested cards… », « … rested Character or DON!! cards … », « … rested DON!! cards … ».
  add(/(?:up to )?(?:a total of )?(\d+) of your opponent's (rested )?(?:(Leader (?:or|and) )?Characters?( or DON!!| or Stages)?|(DON!!))?(?: ?cards?)?(?: with a (?:base )?cost of (\d+)(?: or less)?| with (\d+) (?:base )?power or less)? (?:will not|does not|do not) become active/gi, (m) => ({
    kind: 'noRefreshOpponent',
    count: Number(m[1]),
    rested: !!m[2],
    leader: !!m[3],
    ...(/Stages/i.test(m[4] ?? '') ? { withStage: true } : m[4] ? { withDon: true } : !/Character|DON/i.test(m[0]) ? { anyCard: true } : {}),
    ...(m[5] ? { don: true } : {}),
    maxCost: num(m[6]),
    maxPower: num(m[7]),
  }));
  // « this Character will not become active in your next Refresh Phase » (contrepartie d'un effet).
  add(/\bthis (?:Character|Leader) (?:will not|does not) become active in your next Refresh Phase/gi, () => ({
    kind: 'status',
    status: 'noRefresh',
    side: 'own',
    count: 1,
    self: true,
    duration: 'turn',
  }));
  // « Return up to 1 Character … to the owner's hand » sans « of your opponent's » : n'importe quel Personnage.
  // « return 1 of your Characters to your hand » (sans « up to »), « … with 5000 base power or less »,
  // « … with a base power of 3000 or less », « Return up to 1 active Character … ».
  add(/\bReturn (?:up to )?(\d+) (of your opponent's |of your )?(?:active )?((?:(?:\{[^}]+\}|"[^"]+"|\[[^\]]+\])(?:,? or )?)+ type )?Characters?(?: with a (?:base )?cost of (\d+)(?: or less)?| with (?:a base power of )?(\d+)(?: base power)? or less| with a type including "[^"]+"| with a \[Trigger\])?(?: other than this Character)?(?= to (the owner's|your opponent's|your) hand| and up to \d+ Characters? with a cost of \d+ or less to the owner's hand)/gi, (m) => ({
    kind: 'bounceOpponent',
    count: Number(m[1]),
    // « return 1 Character to your hand » : un des siens.
    any: (!m[2] && !/^your$/i.test(m[6] ?? '')) || undefined,
    own: /^of your $/i.test(m[2] ?? '') || (!m[2] && /^your$/i.test(m[6] ?? '')) || undefined,
    ...(m[3] ? { filter: parseFilter(m[3]) } : /with a \[Trigger\]/i.test(m[0]) ? { filter: { trigger: true } } : {}),
    maxCost: num(m[4]),
    maxPower: num(m[5]),
    ...(/other than this Character/i.test(m[0]) ? { notSelf: true } : {}),
  }));
  // Seconde cible : « Return up to 1 Character with a cost of 8 or less and up to 1 Character with a cost of 3 or less … ».
  add(/(?<=Return up to \d+ Characters? with a cost of \d+ or less )and up to (\d+) Characters? with a cost of (\d+) or less to the owner's hand/gi, (m) => ({
    kind: 'bounceOpponent',
    count: Number(m[1]),
    any: true,
    maxCost: Number(m[2]),
  }));
  add(/\breturn any number of (?:your )?Characters on your field to the owner's hand/gi, () => ({ kind: 'bounceOpponent', count: 99, own: true }));
  add(/\bReturn this Character to the owner's hand(?! at the end)/gi, () => ({ kind: 'bounceOpponent', count: 1, self: true }));
  // « Up to 1 of your [Enel] cards gains +2000 power during this battle », « your Leader gains… »,
  // « Up to 1 of your {Land of Wano} type Leader or Characters gains +4000 power… ».
  add(
    // La cible est le sujet de « gains » : « your Leader » d'une condition (« If your Leader is [Enel], up
    // to 1 of your Leader or Character cards gains… ») n'en est pas un (pas de « is / has », ni de virgule).
    /(?:Up to (?:a total of )?(\d+) of your (?!opponent)((?:[^.:[]|\[[^\]]*\])*?) gains?|((?:(?<!all of )your (?:\[[^\]]+\] |(?:(?:\{[^}]+\}|"[^"]+")(?:,? or )?)+ type )?Leader|this Character|this Leader|this card)(?! (?:is|has)\b)[^.,:]*?) gains?)(?: and| \[[^\]]+\] and)? \+(\d+) power (?:during this (turn|battle)|(until the (?:start|end) of your (?:opponent's )?next (?:turn|End Phase)))/gi,
    (m) => {
      // « your Leader » / « this Leader » : le Leader seul ; « this Character » : un Personnage ;
      // « Your Leader … and up to 2 of your Characters », « This Character and … your Leader » : les deux ;
      // « Your Leader and all of your Characters » : tous d'un coup.
      const subject = m[3] ?? '';
      // Nombre de cartes : « up to a total of 3 » → 3 ; « Your Leader and up to 2 of your Characters » → 1 + 2.
      const count = m[1]
        ? Number(m[1])
        : 1 + [...subject.matchAll(/\band (?:up to )?(\d+) of your\b/gi)].reduce((s, x) => s + Number(x[1]), 0);
      return {
        kind: 'powerOwn',
        amount: Number(m[4]),
        duration: m[5]?.toLowerCase() === 'battle' ? 'battle' : 'turn',
        who: m[2] || / type Leader\b/i.test(subject) ? parseOwnTarget(m[2] ?? subject) : { names: [], leader: /Leader/i.test(subject), characters: /Character/i.test(subject) },
        all: /\ball of your\b/i.test(subject) || undefined,
        count,
        // « Your Leader and up to 2 of your Characters » : 1 Leader au plus, 2 Personnages au plus.
        ...(/^your (?:\[[^\]]+\] )?Leader and (?:up to )?\d+ /i.test(subject.trim()) ? { quota: { leader: 1, characters: count - 1 } } : {}),
        long: m[6] && parseDuration(m[6]) !== 'turn' ? parseDuration(m[6]) : undefined,
        // « This Character gains +2000 power » (sans « and … ») : la carte elle-même.
        ...(/^this (?:Character|Leader|card)$/i.test(subject.trim()) ? { self: true } : {}),
      };
    },
  );
  // « All of your [Tony Tony.Chopper] Characters gain +2000 power during this turn ».
  // « all of your Characters with a type including "Whitebeard Pirates" gain … », « {ODYSSEY} type Leader and Character cards ».
  add(/(?<!and )All of your ((?:[^.:[]|\[[^\]]*\])*?)(Leader and Character cards|Leader and Characters|Characters)( with a type including "[^"]+")? gain \+(\d+) power (?:during this (turn|battle)|(until the (?:start|end) of your (?:opponent's )?next (?:turn|End Phase)))/gi, (m) => ({
    kind: 'powerOwn',
    amount: Number(m[4]),
    duration: m[5]?.toLowerCase() === 'battle' ? 'battle' : 'turn',
    who: { ...parseOwnTarget(`${m[1]}Characters${m[3] ?? ''}`), leader: /Leader/i.test(m[2]) },
    all: true,
    long: m[6] && parseDuration(m[6]) !== 'turn' ? parseDuration(m[6]) : undefined,
  }));
  add(/Give (?:up to \d+ of )?your (Leader or Character cards?|Leader|Characters?|Character cards?)[^.]*?\+(\d+) power during this (turn|battle)/gi, (m) => ({
    kind: 'powerOwn',
    amount: Number(m[2]),
    duration: m[3].toLowerCase() === 'battle' ? 'battle' : 'turn',
    // « your Characters » : Personnages seulement ; « your Leader » : le Leader seul.
    who: { names: [], leader: /Leader/i.test(m[1]), characters: /Character/i.test(m[1]) },
  }));
  // Cibles exactes : « Characters » = Personnages seulement (le Leader n'est pas un Personnage).
  add(
    new RegExp(String.raw`Give (?:up to (?:a total of )?(\d+) of |(all of ))?your opponent's (?:rested )?(Leader or Character cards?|Leader or Characters|Leader and all of their Characters|Leader|Characters?|Character cards?)((?:` + LIMIT + String.raw`)*)\s*[-−](\d+) power(?: (during this turn|during this battle|until the (?:start|end) of your (?:opponent's )?next (?:turn|End Phase)))?`, 'gi'),
    (m) => ({
      kind: 'powerOpponent',
      amount: -Number(m[5]),
      ...(/during this battle/i.test(m[6] ?? '') ? { battle: true } : {}),
      ...limitsOf(m[4]),
      ...(/your opponent's rested /i.test(m[0]) ? { targetRested: true } : {}),
      leader: /Leader/i.test(m[3]),
      characters: /Character/i.test(m[3]),
      all: !!m[2] || /\ball of their\b/i.test(m[3]) || undefined,
      count: m[1] ? Number(m[1]) : undefined,
      long: m[6] && parseDuration(m[6]) !== 'turn' ? parseDuration(m[6]) : undefined,
    }),
  );
  // « Look at 5 cards …; reveal up to 1 {X} type card and add it to your hand »
  // ou « Look at 5 cards … and add up to 1 card to your hand » (Enel OP15-118).
  add(
    // « Reveal 1 card from the top of your deck and add up to 1 {FILM} type card to your hand » aussi.
    /(?:Look at|Reveal) (\d+) cards? from the top of your deck(?:;|,)? (?:and )?(?:reveal (?:up to )?(?:a total of )?(\d+) ((?:[^.[]|\[[^\]]*\])*?),? (?:and )?add (?:it|them)|add up to (\d+) ((?:[^.[]|\[[^\]]*\])*?)) to your hand/gi,
    (m) => ({ kind: 'search', look: Number(m[1]), take: Number(m[2] ?? m[4]), filter: parseFilter(m[3] ?? m[5]), rest: restOf(text), ...(/\breveal\b/i.test(m[0]) ? { reveal: true } : {}) }),
  );
  // « Look at 5 cards from the top of your deck; play up to 1 {SMILE} type Character card with a cost of 3 or less ».
  add(/Look at (\d+) cards? from the top of your deck(?:;|,)? (?:and )?play up to (\d+) ((?:[^.[]|\[[^\]]*\])*?)( rested)?(?=\.|$)/gi, (m) => ({
    kind: 'search',
    look: Number(m[1]),
    take: Number(m[2]),
    filter: parseFilter(m[3]),
    dest: 'play',
    ...(m[4] ? { rested: true } : {}),
    rest: restOf(text),
  }));
  // Main adverse cachée : « trash 2 cards from your opponent's hand » se fait au hasard.
  add(/\btrash (\d+) cards? from your opponent's hand/gi, (m) => ({
    kind: 'opponentHand',
    count: Number(m[1]),
    dest: 'trash',
    chooser: 'random',
  }));
  // « your opponent trashes 1 card from their hand », « … places 2 cards from their hand at the bottom
  // of their deck », « Your opponent chooses 1 card from their hand and trashes it » : l'adversaire choisit.
  add(
    /(?:your opponent|they)(?: must)? (may )?(?:(trash(?:es)?|places?) (\d+) cards? from their hand( at the bottom of their deck)?|chooses (\d+) cards? from their hand and trashes)/gi,
    (m) => ({
      kind: 'opponentHand',
      count: Number(m[3] ?? m[5]),
      dest: m[4] || /^place/i.test(m[2] ?? '') ? 'deckBottom' : 'trash',
      chooser: 'opponent',
      optional: !!m[1],
    }),
  );
  add(/Add up to (\d+) ((?:[^.[]|\[[^\]]*\])*?) from your trash to your hand/gi, (m) => ({
    kind: 'fromTrash',
    count: Number(m[1]),
    filter: parseFilter(m[2]),
  }));
  // « Place up to 1 Character with a cost of 5 or less at the bottom of the owner's deck » (Gloriosa).
  add(
    /(?:Place|Return) (?:up to (\d+)|(all)) (of your opponent's )?Characters?(?: with a (?:base )?cost of (\d+)(?: or less)?| with (\d+) (?:base )?power or less)? (?:at|to) the bottom of (?:the owner's|your opponent's) deck/gi,
    (m) => ({ kind: 'bottomDeck', count: m[2] ? 99 : Number(m[1]), all: !!m[2] || undefined, opponentOnly: !!m[3], maxCost: num(m[4]), maxPower: num(m[5]) }),
  );
  // « play up to 1 {X} type Stage card from your deck », « Play up to 1 Character card with 4000 power
  // or less other than [Charlotte Oven] from your trash », « … from your hand ».
  // « play up to a total of 5 … from your deck or trash » (Buster Call).
  add(/play up to (?:a total of )?(\d+) ((?:[^.[]|\[[^\]]*\])*?) from your (deck or trash|deck|trash|hand)/gi, (m) => ({
    kind: 'playFromDeck',
    count: Number(m[1]),
    filter: parseFilter(m[2]),
    from: /or/i.test(m[3]) ? 'deckOrTrash' : (m[3].toLowerCase() as PlayZone),
    ...(restedAfter(m) ? { rested: true } : {}),
  }));
  // « Play this Character card from your trash » (On K.O.), « play this card » (Trigger, Life).
  add(/\bplay this (?:Character )?card(?: from your (trash|hand))?/gi, (m) => ({
    kind: 'playSelf',
    from: (m[1]?.toLowerCase() as 'trash' | 'hand' | undefined) ?? 'any',
    ...(restedAfter(m) ? { rested: true } : {}),
  }));
  // Coût « You may rest 3 of your DON!! cards: ».
  add(/\brest (\d+) of your DON!! cards?/gi, (m) => ({ kind: 'restDon', count: Number(m[1]) }));
  // Redresser : « Set up to 1 of your {Water Seven} type cards and up to 1 of your DON!! cards as
  // active » (Nico Robin OP18-031), « Set up to 2 of your DON!! cards as active », « Set this
  // Character as active ».
  add(/\bset up to (\d+) (?!of your DON!!|DON!!)(?:of your )?(.+?)(?= and up to \d+ of your DON!! cards?| as active)/gi, (m) => ({
    kind: 'setActive',
    count: Number(m[1]),
    filter: parseFilter(m[2]),
  }));
  add(/\bup to (\d+) of your DON!! cards? as active/gi, (m) => ({ kind: 'setActive', count: Number(m[1]), don: true }));
  add(/\bset this (?:Character|Leader|card) as active/gi, () => ({ kind: 'setActive', count: 1, self: true }));
  // Vie.
  add(/add (?:up to )?(\d+) cards? from the top of your deck to the top of your Life cards/gi, (m) => ({
    kind: 'life',
    action: 'deckToLife',
    count: Number(m[1]),
  }));
  add(/add (?:up to )?(\d+) cards? from (?:the top (or bottom )?of )?your Life cards to your hand/gi, (m) => ({
    kind: 'life',
    action: 'lifeToHand',
    count: Number(m[1]),
    bottomAllowed: !!m[2],
  }));
  // « add up to 1 card from your hand to the top of your Life cards », « add up to 1 "Revolutionary Army"
  // type Character card from your hand to the top or bottom of your Life cards face-up ».
  add(/add (?:up to )?(\d+) ([^.:]*?)from your hand to the top (or bottom )?of your Life cards( face-up)?/gi, (m) => {
    const desc = m[2].trim();
    const filter = /^cards?$/i.test(desc) ? undefined : parseFilter(desc);
    return {
      kind: 'life',
      action: 'handToLife',
      count: Number(m[1]),
      ...(m[3] ? { bottomAllowed: true } : {}),
      ...(filter && Object.keys(filter).length ? { filter } : {}),
      ...(m[4] ? { faceUp: true } : {}),
    };
  });
  add(/Look at up to 1 card from the top of (your or your opponent's|your opponent's|your) Life cards,? and place it at the top or bottom of the Life cards/gi, (m) => ({
    kind: 'lifePeek',
    own: !/^your opponent's$/i.test(m[1]),
    opponent: /opponent/i.test(m[1]),
  }));
  add(/Look at all (?:of )?(your|your opponent's) Life cards and place them back in (?:your|their) Life area in any order/gi, (m) => ({
    kind: 'lifeOrder',
    ...(/opponent/i.test(m[1]) ? { opponent: true } : {}),
  }));
  add(/\bturn all of your Life cards face-down/gi, () => ({ kind: 'lifeFaceDown' }));
  add(/\bmake this Character the new target of the attack/gi, () => ({ kind: 'changeTarget', leader: false, self: true }));
  add(/\bChange the attack target to the selected (Character|card)/gi, (m) => {
    const type = /Select your Leader or \d+ of your (?:\{([^}]+)\}|"([^"]+)") type Characters/i.exec(source);
    return { kind: 'changeTarget', leader: /card/i.test(m[1]), ...(type ? { type: type[1] ?? type[2] } : {}) };
  });
  // Puissance de base : « Your Leader's base power becomes 7000 until the end of your opponent's next End Phase ».
  add(/\byour (?:(?:\[[^\]]*\]|\{[^}]*\}|"[^"]*"|[^.:,[{"])+? )?Leader's base power becomes (\d+)(?: (during this turn|until [^.]*))?/gi, (m) => ({
    kind: 'basePower',
    target: 'leader',
    value: Number(m[1]),
    duration: parseDuration(m[2] ?? ''),
  }));
  add(/\bThis Character's base power becomes the same as your opponent's Leader(?:'s power)?(?: (during this turn|until [^.]*))?/gi, (m) => ({
    kind: 'basePower',
    target: 'self',
    copyOpponentLeader: true,
    duration: parseDuration(m[1] ?? ''),
  }));
  add(/Rest up to (\d+) of your opponent's cards\b/gi, (m) => ({ kind: 'restOpponent', count: Number(m[1]), anyCard: true }));
  add(/add (?:up to )?(\d+) cards? from the top of your opponent's Life cards to the owner's hand/gi, (m) => ({
    kind: 'life',
    action: 'opponentLifeToHand',
    count: Number(m[1]),
  }));
  add(/trash (?:up to )?(\d+) cards? from the top of your opponent's Life cards/gi, (m) => ({
    kind: 'life',
    action: 'opponentLifeTrash',
    count: Number(m[1]),
  }));
  add(/trash (?:up to )?(\d+) cards? from the top of your Life cards/gi, (m) => ({
    kind: 'life',
    action: 'lifeTrash',
    count: Number(m[1]),
  }));
  // « … and place them at the top or bottom of the deck », « …, reorganize them in any order and place them at
  // the top or bottom … », « … and return them to the top or bottom … », « … place them at the top … in any order ».
  add(/Look at (\d+) cards from the top of your deck(?:,| and) (?:reorganize them in any order and )?(?:place|return) them (?:at|to|as) the top(?: or bottom)? of (?:the|your) deck/gi, (m) => ({
    kind: 'lookTopOrBottom',
    look: Number(m[1]),
  }));
  // « Then, that card gains an additional +2000 power during this battle » (Événement [Counter]).
  add(/\b(?:that card|it) gains (?:an additional )?\+(\d+) power(?: during this (turn|battle))?/gi, (m) => ({
    kind: 'powerOwn',
    amount: Number(m[1]),
    duration: /turn/i.test(m[2] ?? '') ? 'turn' : 'battle',
    who: { names: [], leader: true, characters: true },
    count: 1,
  }));
  // « Set all of your {FILM} type Characters as active », « Set all of your DON!! cards as active ».
  add(/\bSet all of your DON!! cards as active/gi, () => ({ kind: 'setActive', count: 99, don: true }));
  add(/\bSet all of your (?!DON!!)((?:[^.:[]|\[[^\]]*\])*?)Characters(?: with a cost of \d+ or less)? as active/gi, (m) => ({
    kind: 'setActive',
    count: 99,
    all: true,
    filter: { ...parseFilter(m[0].replace(/^Set all of your |as active$/gi, '')), category: 'character' },
  }));
  // « set your {Fish-Man} type Leader as active », « set your Leader as active ».
  add(/\bset your ((?:\{[^}]+\}|"[^"]+"|\[[^\]]+\]) type )?Leader( \[[^\]]+\])? as active/gi, (m) => ({
    kind: 'setActive',
    count: 1,
    leader: true,
    ...(m[1] || m[2] ? { filter: parseFilter(m[1] ?? m[2]) } : {}),
  }));
  add(/\bthis Character gains \+(\d+) cost(?: (during this turn|until the (?:start|end) of your (?:opponent's )?next (?:turn|End Phase)))?/gi, (m) => ({
    kind: 'costMod',
    side: 'own',
    count: 1,
    amount: Number(m[1]),
    duration: parseDuration(m[2] ?? ''),
  }));
  // « Select up to 1 {Thriller Bark Pirates} type Character with a cost of 4 or less from your trash and play it
  // or add it to the top of your Life cards face-up » : jouer (ou, à la main, la placer en Vie).
  add(/\bSelect up to (\d+) ((?:[^.[]|\[[^\]]*\])*?) from your (hand|trash) and play it/gi, (m) => ({
    kind: 'playFromDeck',
    count: Number(m[1]),
    filter: parseFilter(m[2]),
    from: m[3].toLowerCase() as PlayZone,
    ...(restedAfter(m) ? { rested: true } : {}),
  }));

  // « Then, shuffle your deck » après « play … from your deck » : le mélange est déjà fait.
  const shuffles = found.some((f) => f.step.kind === 'playFromDeck' && (f.step.from ?? 'deck').startsWith('deck'));
  const redraw = found.some((f) => f.step.kind === 'handRedraw');
  return found
    .filter((f) => !((shuffles || redraw) && f.step.kind === 'shuffleDeck'))
    .sort((a, b) => a.at - b.at)
    .map((f) => {
      let cond = stepCondition(source, f.at);
      // « If that Character … » porte sur la cible : vérifié en choisissant, pas comme une condition.
      if (cond && /^th(?:at|e chosen|e selected) (?:card|Character)\b/i.test(cond) && (f.step.kind === 'onTargets' || f.step.kind === 'koOpponent' || f.step.kind === 'playRevealed')) cond = undefined;
      // « This effect can be activated when you only have … » (OP11-043) : vaut pour toutes les étapes.
      cond ??= /This effect can be activated when (you (?:only )?have [^.]*)\./i.exec(source)?.[1];
      const marked = readCap(cond ? { ...f.step, cond } : f.step);
      const step: EffectStep = optionalSentence(source, f.at, !!cond) ? { ...marked, optional: true } : marked;
      // « play … from your hand or trash » : les deux zones.
      if (step.kind === 'playFromDeck' && step.from === 'hand' && /from your hand or (?:your )?trash/i.test(source)) return { ...step, from: 'handOrTrash' as const };
      // « play it or add it to the top of your Life cards face-up » (OP07-097, OP14-104) : au choix.
      if (step.kind === 'playFromDeck' && /\bplay it or add it to the top of your Life cards face-up/i.test(source)) return { ...step, orLife: true };
      // « … to the owner's hand or place it at the bottom of their deck » (OP11-050) : au choix.
      if (step.kind === 'bounceOpponent' && /to the owner's hand or (?:place it at )?the bottom of (?:their|the owner's) deck/i.test(source)) return { ...step, orBottom: true };
      // « your {X} type Leader's base power », « Your [X] Leader's base power » : ce Leader seulement.
      if (step.kind === 'basePower' && step.target === 'leader') {
        const who = /your (?:\[([^\]]+)\]|(?:\{([^}]+)\}|"([^"]+)") type) Leader's base power/i.exec(source);
        if (who) return { ...step, filter: who[1] ? { names: [who[1]] } : { type: who[2] ?? who[3] } };
      }
      // « {X} type Character card or Character card with a type including "Y" with N power or less » (OP17-007) :
      // la puissance vaut pour les deux.
      const shared = /card or Character card with a type including "[^"]+" with (\d+) power or less/i.exec(source);
      if (shared && step.kind === 'playFromDeck' && step.filter.anyOf) {
        const maxPower = Number(shared[1]);
        return { ...step, filter: { ...step.filter, anyOf: step.filter.anyOf.map((f) => ({ ...f, maxPower })) } };
      }
      if (step.kind === 'playFromDeck' && /different color than the returned Character/i.test(source)) return { ...step, otherColor: true };
      if (step.kind === 'playFromDeck' && /same card name as the trashed card/i.test(source)) return { ...step, sameAsTrashed: true };
      if (step.kind === 'bounceOpponent' && step.own) {
        const type = /return (?:up to )?\d+ of your Characters with a type including "([^"]+)"/i.exec(source);
        if (type) return { ...step, filter: { type: type[1] } };
      }
      // « you may … instead of drawing 1 card » : l'un ou l'autre.
      if ((step.kind === 'draw' || step.kind === 'life') && /instead of drawing \d+ cards?/i.test(source)) return { ...step, either: true };
      if (step.kind === 'powerOpponent') {
        const field = /for every (?:\{([^}]+)\}|"([^"]+)") type card on your field/i.exec(source);
        if (field) return { ...step, perField: { type: field[1] ?? field[2] } };
        if (/for every DON!! card given to that Character/i.test(source)) return { ...step, perOwnDon: true };
      }
      if (step.kind !== 'powerOwn') return step;
      if (/for every returned Character/i.test(source)) return { ...step, perReturned: true };
      const placed = /for every (\d+) cards? placed at the bottom of your deck/i.exec(source);
      if (placed) return { ...step, per: { what: 'placed' as const, every: Number(placed[1]) } };
      if (/for every DON!! card rested this way/i.test(source)) {
        // « this Leader or up to 1 of your "Straw Hat Crew" type Characters » : le type des Personnages.
        const type = /of your (?:"([^"]+)"|\{([^}]+)\}) type Characters/i.exec(source);
        return { ...step, per: { what: 'rested' as const, every: 1 }, ...(type ? { who: { names: [], type: type[1] ?? type[2], leader: true, characters: true } } : {}) };
      }
      return /for every card trashed/i.test(source) ? { ...step, perTrashed: true } : step;
    });
}

/**
 * La phrase où se trouve l'étape laisse-t-elle un choix (« up to », « you may », « any number »,
 * « instead »), ou une condition non lue ? Dans le doute, oui : l'étape ne s'appliquera pas seule.
 */
function optionalSentence(source: string, at: number, hasCond: boolean): boolean {
  // Même longueur : les points de « K.O. », « Dr. » et des noms entre crochets ne coupent pas la phrase.
  const flat = source
    .replace(/K\.O\./g, 'K_O_')
    .replace(/\bDr\. /g, 'Dr_ ')
    .replace(/\[[^\]]*\]/g, (m) => '_'.repeat(m.length));
  const ends = [...flat.matchAll(/[.:\n](?=\s|$)|[:\n]/g)].map((m) => m.index + 1);
  const start = Math.max(0, ...ends.filter((i) => i <= at));
  const end = ends.find((i) => i > at) ?? flat.length;
  const sentence = flat.slice(start, end);
  return /\bup to\b|\bmay\b|\bcan\b|\bany number\b|\binstead\b|\bunless\b/i.test(sentence) || (!hasCond && /\bif\b/i.test(sentence));
}

/**
 * Phrases « … at the end of this turn / battle » : position, et texte à résoudre le moment venu (sans la
 * mention du moment ni la condition « If … », vérifiée à l'activation).
 */
function delayedSentences(source: string) {
  // Même longueur : les points de « K.O. » et « Dr. » ne terminent pas une phrase.
  const flat = source.replace(/K\.O\./g, 'K_O_').replace(/\bDr\. /g, 'Dr_ ');
  const found: { start: number; end: number; at: number; when: 'turn' | 'battle'; text: string }[] = [];
  for (const m of flat.matchAll(/(?<!until )(?:\bat the end of this (turn|battle)\b)/gi)) {
    const before = flat.slice(0, m.index);
    const boundary = Math.max(before.lastIndexOf('. '), before.lastIndexOf(': '), before.lastIndexOf('\n'));
    const start = boundary < 0 ? 0 : boundary + 1;
    const stop = flat.slice(m.index).search(/\.(?:\s|$)|\n/);
    const end = stop < 0 ? flat.length : m.index + stop + 1;
    const body = source
      .slice(start, end)
      .replace(/,?\s*\bat the end of this (?:turn|battle)\b,?/i, '')
      .replace(/^\s*(?:\[[^\]]+\]\s*)*(?:Then,?\s*)?(?:If [^,]+,\s*)?/i, '')
      .trim();
    if (!body) continue;
    found.push({ start, end, at: m.index, when: m[1].toLowerCase() as 'turn' | 'battle', text: body[0].toUpperCase() + body.slice(1) });
  }
  return found;
}

/** Où va le reste des cartes regardées : « trash the rest », « place the rest at the top or bottom ». */
function restOf(text: string): 'bottom' | 'trash' | 'topOrBottom' {
  if (/trash the rest/i.test(text)) return 'trash';
  if (/place the rest at the top or bottom/i.test(text)) return 'topOrBottom';
  return 'bottom';
}

/**
 * Condition de la phrase où se trouve l'étape : « If your Leader has the {X} type, K.O. … »,
 * « Then, if you have 2 or less Life cards, … », ou « Draw 1 card if you have 5 or less cards in your hand ».
 */
function stepCondition(text: string, at: number): string | undefined {
  // « [Dr. Hogback] » : le point d'une abréviation ne termine pas la phrase.
  const before = text.slice(0, at).replace(/\bDr\. /g, 'Dr_ ');
  const start = Math.max(before.lastIndexOf('. '), before.lastIndexOf(': '), before.lastIndexOf('\n'));
  const prefix = before.slice(start + 1);
  const lead = /(?:^|\s)(?:Then,\s*)?if ([^,]+),/i.exec(prefix);
  // « If you do, … » : suite d'un coût facultatif déjà payé.
  const keep = (c: string) => (/^you do$|^you have done so$/i.test(c.trim()) ? undefined : c.trim());
  if (lead) return keep(lead[1]);
  // Condition en fin de phrase ; un coût (« … : ») s'arrête à ses deux-points.
  const sentenceEnd = text.slice(at).search(/\.(?:\s|$)|:/);
  const sentence = text.slice(at, sentenceEnd === -1 ? undefined : at + sentenceEnd);
  const trail = / if (.+)$/i.exec(sentence);
  return trail ? keep(trail[1]) : undefined;
}

export function parseFilter(raw: string): SearchFilter {
  // « (Slash) attribute card or green Event » : deux descriptions, l'une OU l'autre convient.
  // (« or less / or more » ne sépare rien.)
  // « [Nami], [Usopp], or [Sanji] with a cost of 4 or less » : une liste de noms, le coût vaut pour tous.
  if (/^\s*(?:\[[^\]]+\](?! type),?\s+)+or \[[^\]]+\](?! type)/i.test(raw) && !/ or (?!less\b|more\b|fewer\b)(?!\[)/i.test(raw)) {
    return parseSingleFilter(raw);
  }
  // « "Neptunian", "Fish-Man", or "Merfolk" type » (trois descriptions ou plus) : chacune convient.
  const token = String.raw`(?:\[[^\]]+\]|\{[^}]+\}|"[^"]+")`;
  const list = new RegExp(`${token}(?:(?:, (?:or )?| or )${token}){2,} type\\b`, 'i').exec(raw);
  if (list) {
    const anyOf = [...list[0].matchAll(new RegExp(token, 'g'))].map(([t]) => parseSingleFilter(raw.replace(list[0], t.startsWith('[') ? t : `${t} type`)));
    return { ...parseSingleFilter(raw), anyOf };
  }
  const parts = raw.split(/ or (?!less\b|more\b|fewer\b)/i);
  // « {The Franky Family} or {Straw Hat Crew} type card with a cost of 5 or less » : le premier type seul
  // partage la fin de la description (« type card with a cost of 5 or less ») avec le second.
  const typeToken = /^\s*(\{[^}]+\}|"[^"]+")\s*$/;
  const secondType = /\{[^}]+\}|"[^"]+"/;
  if (parts.length === 2 && typeToken.test(parts[0]) && new RegExp(`^\\s*(?:${secondType.source})`).test(parts[1])) {
    parts[0] = parts[1].replace(secondType, parts[0].trim());
  }
  if (parts.length === 2) {
    const alternatives = parts.map(parseSingleFilter);
    const meaningful = (f: SearchFilter) => Object.keys(f).length > 0;
    if (alternatives.every(meaningful)) {
      const merged = parseSingleFilter(raw);
      merged.anyOf = alternatives;
      return merged;
    }
  }
  return parseSingleFilter(raw);
}

function parseSingleFilter(raw: string): SearchFilter {
  const filter: SearchFilter = {};
  // Attribut : « with the "Wisdom" attribute », « (Slash) attribute card » — à retirer avant de
  // chercher un type (sinon « "Wisdom" » serait pris pour un type).
  const attribute = /(?:"([^"]+)"|\(([^)]+)\)|<([^>]+)>) attribute/i.exec(raw);
  if (attribute) filter.attribute = attribute[1] ?? attribute[2] ?? attribute[3];
  const text = attribute ? raw.replace(attribute[0], ' attribute') : raw;
  // Type entre guillemets, accolades ou crochets : « "Straw Hat Crew" », « {Mary Geoise} », « [Mary Geoise] type ».
  const type = /"([^"]+)"|\{([^}]+)\}|\[([^\]]+)\] type/.exec(text);
  if (type) filter.type = type[1] ?? type[2] ?? type[3];
  // Catégories hors noms et types (« [Mary Geoise] type Stage » : Stage seulement).
  const plain = text.replace(/"[^"]*"|\{[^}]*\}|\[[^\]]*\]/g, '');
  const cats = (['character', 'event', 'stage'] as const).filter((c) => new RegExp(`\\b${c}s?\\b`, 'i').test(plain));
  if (cats.length === 1) filter.category = cats[0];
  else if (cats.length > 1) filter.categories = [...cats];
  const minCost = /cost of (\d+) or more/i.exec(text);
  if (minCost) filter.minCost = Number(minCost[1]);
  // « with a cost of 3 to 8 » : fourchette.
  const range = /cost of (\d+) to (\d+)/i.exec(text);
  if (range) {
    filter.minCost = Number(range[1]);
    filter.maxCost = Number(range[2]);
  }
  const power = /(?:with|and) (?:a (?:base )?power of )?(\d+)(?: (?:base )?power)?( or less| or more)?(?: (?:base )?power)?/i.exec(text.replace(/cost of \d+( or (less|more))?/gi, ''));
  if (power && /power/i.test(power[0])) {
    if (/less/i.test(power[2] ?? '')) filter.maxPower = Number(power[1]);
    else if (/more/i.test(power[2] ?? '')) filter.minPower = Number(power[1]);
    else filter.exactPower = Number(power[1]);
  }
  const exclude = /other than (?:\[([^\]]+)\]|"([^"]+)")/i.exec(text);
  if (exclude) filter.exclude = exclude[1] ?? exclude[2];
  // « with 2000 to 5000 power » : fourchette.
  const powers = /(\d+) to (\d+) (?:base )?power/i.exec(text);
  if (powers) {
    filter.minPower = Number(powers[1]);
    filter.maxPower = Number(powers[2]);
  }
  const cost = /cost of (\d+) or less/i.exec(text);
  if (cost) filter.maxCost = Number(cost[1]);
  if (/different card names/i.test(text)) filter.distinctNames = true;
  const total = /total cost of (\d+) or less/i.exec(text);
  if (total) filter.totalMaxCost = Number(total[1]);
  const exact = /cost of (\d+)\b(?! or| to \d)/i.exec(text);
  if (exact) filter.exactCost = Number(exact[1]);
  if (/base cost/i.test(text)) filter.baseCost = true;
  if (/base power/i.test(text)) filter.basePower = true;
  const color = /\b(red|green|blue|purple|black|yellow)\b/i.exec(text.replace(/"[^"]*"|\{[^}]*\}|\[[^\]]*\]/g, ''));
  if (color) filter.color = color[1][0].toUpperCase() + color[1].slice(1).toLowerCase();
  if (/\b(?:with|and) an? \[?Trigger\]?/i.test(text)) filter.trigger = true;
  // Noms de cartes entre crochets (hors « other than [X] », « [X] type », « [Trigger] »).
  const names = [...text.replace(/other than \[[^\]]+\]/gi, '').matchAll(/\[([^\]]+)\](?! type)/gi)]
    .map((m) => m[1])
    .filter((n) => !/^Trigger$/i.test(n));
  if (names.length) filter.names = names;
  return filter;
}

/** Description courte d'un filtre, pour l'assistant (« Événement bleu de coût 0 »). */
function describeFilter(f: SearchFilter): string {
  if (f.anyOf) return ` (${f.anyOf.map((a) => describeFilter(a).replace(/^ \((.*)\)$/, '$1') || 'carte').join(' ou ')})`;
  const parts: string[] = [];
  const names = f.names?.map((n) => `[${n}]`).join(' ou ');
  if (names) parts.push(f.category || f.type ? `${names} ou :` : names);
  if (f.category) parts.push({ character: 'Personnage', event: 'Événement', stage: 'Terrain' }[f.category]);
  if (f.categories) parts.push(f.categories.map((c) => ({ character: 'Personnage', event: 'Événement', stage: 'Terrain' })[c]).join(' ou '));
  if (f.trigger) parts.push('avec [Trigger]');
  if (f.attribute) parts.push(`attribut « ${f.attribute} »`);
  if (f.minCost !== undefined) parts.push(`coût ${f.minCost} ou plus`);
  if (f.minPower !== undefined) parts.push(`puissance ${f.minPower} ou plus`);
  if (f.maxPower !== undefined) parts.push(`puissance ${f.maxPower} ou moins`);
  if (f.exactPower !== undefined) parts.push(`puissance ${f.exactPower}`);
  if (f.color) parts.push(f.color);
  if (f.type) parts.push(`type « ${f.type} »`);
  if (f.exactCost !== undefined) parts.push(`coût ${f.exactCost}`);
  if (f.totalMaxCost !== undefined) parts.push(`coût total ${f.totalMaxCost} ou moins`);
  else if (f.maxCost !== undefined) parts.push(`coût ${f.maxCost} ou moins`);
  if (f.distinctNames) parts.push('noms différents');
  if (f.exclude) parts.push(`autre que ${f.exclude}`);
  return parts.length ? ` (${parts.join(', ')})` : '';
}

/**
 * « You may reveal 1 {Rocks Pirates} type card from your hand: … » : nombre de cartes et filtre
 * des cartes de la main à révéler (bouton « Révéler » de l'assistant), ou null.
 */
export function parseRevealFromHand(text: string): { count: number; filter: SearchFilter; label: string } | null {
  const m = /reveal (?:up to )?(\d+|an?) (.*?) from your hand/i.exec(text);
  if (!m) return null;
  const count = /^\d+$/.test(m[1]) ? Number(m[1]) : 1;
  const filter = parseFilter(m[2]);
  return { count, filter, label: `Révéler ${count} carte${count > 1 ? 's' : ''}${describeFilter(filter)}` };
}

/** « Reveal 1 card from the top of your deck » (Leader Xebec…) : nombre de cartes révélées, ou 0. */
export function parseRevealTop(text: string): number {
  return Number(/reveal (\d+) cards? from the top of your deck/i.exec(text)?.[1] ?? 0);
}

/**
 * La carte correspond-elle au filtre ? `live` : coût et puissance actuels d'une carte en jeu
 * (effets temporaires et permanents compris), utilisés sauf si le texte dit « base cost / base power ».
 */
export function matchesFilter(data: CardData | undefined, filter: SearchFilter, live?: { cost?: number; power?: number }): boolean {
  if (!data) return false;
  if (filter.anyOf) {
    // Une exclusion (« other than [X] ») vaut pour toutes les alternatives.
    if (filter.exclude && cardNamed(data, filter.exclude)) return false;
    return filter.anyOf.some((f) => matchesFilter(data, f, live));
  }
  if (live) {
    const cost = filter.baseCost || live.cost === undefined ? data.cost : live.cost;
    const power = filter.basePower || live.power === undefined ? data.power : live.power;
    data = { ...data, cost, power };
  }
  if (filter.exclude && cardNamed(data, filter.exclude)) return false;
  if (filter.names?.length) {
    const named = filter.names.some((n) => cardNamed(data, n));
    // « [Sanji] or Event card » : le nom suffit ; « up to 1 [Nami] with a cost of 4 or less » : le nom
    // est exigé et les autres conditions (coût, puissance, couleur) s'appliquent aussi.
    if (named && (filter.category || filter.type)) return true;
    if (!named && !filter.category && !filter.type) return false;
  }
  if (filter.trigger && !hasTiming(data, 'Trigger')) return false;
  // Attributs multiples possibles (« Slash/Strike ») : il suffit que l'un d'eux corresponde.
  if (filter.attribute && !data.attribute.toLowerCase().includes(filter.attribute.toLowerCase())) return false;
  if (filter.categories && !filter.categories.includes(data.category as 'character')) return false;
  if (filter.minCost !== undefined && (data.cost ?? -1) < filter.minCost) return false;
  if (filter.minPower !== undefined && (data.power ?? -1) < filter.minPower) return false;
  if (filter.maxPower !== undefined && (data.power ?? 1e9) > filter.maxPower) return false;
  if (filter.exactPower !== undefined && data.power !== filter.exactPower) return false;
  if (filter.type && !data.subTypes.toLowerCase().includes(filter.type.toLowerCase())) return false;
  if (filter.category && data.category !== filter.category) return false;
  if (filter.exclude && cardNamed(data, filter.exclude)) return false;
  if (filter.maxCost !== undefined && (data.cost ?? 99) > filter.maxCost) return false;
  if (filter.exactCost !== undefined && (data.cost ?? -1) !== filter.exactCost) return false;
  if (filter.color && !data.colors.some((c) => c.toLowerCase() === filter.color!.toLowerCase())) return false;
  return true;
}

// ---------- Effets de remplacement ----------

/** Façon dont un Personnage quitte le terrain sous l'effet adverse. */
export type Removal = 'ko' | 'bounce' | 'bottom' | 'trash' | 'life';

/** « If … would be removed from the field …, you may … instead » d'une carte en jeu du défenseur. */
export interface Replacement {
  /** Carte qui porte l'effet (Kyo, le Leader…). */
  source: string;
  /** Ce que le joueur fait à la place (« trash 2 cards from your hand »). */
  instead: string;
  /** Coût reconnu : défausser N cartes de sa main (avec filtre éventuel) ; sinon à faire à la main. */
  trash?: { count: number; filter: SearchFilter };
  /** « rest this Character and trash 1 card from your hand » : la source s'épuise en plus de la défausse. */
  restSelf?: boolean;
  /**
   * Coût à choisir parmi des cartes en jeu ou en défausse : les épuiser (« rest 1 of your Characters »),
   * les placer sous le deck depuis le terrain (`bottom`) ou depuis la défausse (`trashBottom`).
   */
  pick?: { action: 'rest' | 'bottom' | 'trashBottom'; count: number; candidates: string[] };
  /** Coût payé automatiquement, sans rien à choisir (toutes ses parties sont comprises). */
  auto?: ReplacementCost[];
  /** [Once Per Turn] : noté sur la carte source quand l'effet est utilisé. */
  once?: boolean;
  /** Écrit sans « you may » (Thatch OP08-045) : le joueur ne peut pas laisser faire. */
  mandatory?: boolean;
}

export type ReplacementCost =
  | { kind: 'trashSelf' }
  /** « you may K.O. this Character instead » : son [On K.O.] se déclenche. */
  | { kind: 'koSelf' }
  | { kind: 'restSelf' }
  | { kind: 'bounceSelf' }
  | { kind: 'targetToLife' }
  | { kind: 'draw' | 'lifeTrash' | 'lifeToHand' | 'lifeUp' | 'returnDon'; count: number }
  | { kind: 'power'; amount: number; who: 'source' | 'target' | 'leader' };

/** Clé de `usedOnce` pour les remplacements [Once Per Turn]. */
export const REPLACEMENT_ONCE = 'Replacement';

/** « trash this Character and draw 1 card », « DON!! −1 », « give your Leader −2000 power during this turn ». */
function parseInstead(instead: string): ReplacementCost[] | undefined {
  const parts: ReplacementCost[] = [];
  for (const part of instead.trim().split(/ and /i)) {
    let m: RegExpExecArray | null;
    if (/^trash this (?:Character|Stage|card)$/i.test(part)) parts.push({ kind: 'trashSelf' });
    else if (/^K\.O\. this (?:Character|card)$/i.test(part)) parts.push({ kind: 'koSelf' });
    else if (/^rest this (?:Character|Stage|Leader|card)$/i.test(part)) parts.push({ kind: 'restSelf' });
    else if (/^return this Character to the owner's hand$/i.test(part)) parts.push({ kind: 'bounceSelf' });
    else if (/^add it to the top of your Life cards face-down$/i.test(part)) parts.push({ kind: 'targetToLife' });
    else if ((m = /^draw (\d+) cards?$/i.exec(part))) parts.push({ kind: 'draw', count: +m[1] });
    else if ((m = /^trash (\d+) cards? from the top (?:or bottom )?of your Life cards$/i.exec(part))) parts.push({ kind: 'lifeTrash', count: +m[1] });
    else if ((m = /^add (\d+) cards? from the top of your Life cards to your hand$/i.exec(part))) parts.push({ kind: 'lifeToHand', count: +m[1] });
    else if ((m = /^turn (\d+) cards? from the top of your Life cards face-up$/i.exec(part))) parts.push({ kind: 'lifeUp', count: +m[1] });
    else if ((m = /^(?:return (\d+) DON!! cards? from your field to your DON!! deck|DON!! ?[−-](\d+))$/i.exec(part)))
      parts.push({ kind: 'returnDon', count: +(m[1] ?? m[2]) });
    else if ((m = /^give (this Character|that Character|your Leader) [−-](\d+) power during this turn$/i.exec(part)))
      parts.push({ kind: 'power', amount: -Number(m[2]), who: /Leader/i.test(m[1]) ? 'leader' : /that/i.test(m[1]) ? 'target' : 'source' });
    else return undefined;
  }
  return parts;
}

/** Le coût automatique peut-il être payé maintenant ? */
export function canPayReplacement(state: GameState, source: string, costs: ReplacementCost[]): boolean {
  const card = state.cards[source];
  const z = state.players[card.owner].zones;
  const don = z.cost.length + [...z.leader, ...z.characters].reduce((n, u) => n + state.cards[u].attachedDon.length, 0);
  return costs.every((c) =>
    c.kind === 'restSelf'
      ? !card.rested && !card.statuses?.includes('noRest')
      : c.kind === 'returnDon'
        ? don >= c.count
        : c.kind === 'lifeTrash' || c.kind === 'lifeToHand'
          ? z.life.length >= c.count
          : c.kind === 'lifeUp'
            ? z.life.slice(0, c.count).filter((u) => !state.cards[u].faceUp).length >= c.count
            : true,
  );
}

/** Coût à choisir d'un remplacement (« rest 1 of your {X} type Characters », « place 3 cards from your trash … »). */
function replacementPick(state: GameState, instead: string, source: string): Replacement['pick'] {
  const owner = state.cards[source].owner;
  const z = state.players[owner].zones;
  const theirs = state.players[owner === 'p1' ? 'p2' : 'p1'].zones;
  const named = (uids: string[], name: string) => uids.filter((u) => { const d = getCard(state.cards[u].cardId); return !!d && cardNamed(d, name); });
  const rest = (count: number, uids: string[]): Replacement['pick'] => ({
    action: 'rest',
    count,
    candidates: uids.filter((u) => !state.cards[u].rested && !state.cards[u].statuses?.includes('noRest')),
  });
  let m: RegExpExecArray | null;
  if ((m = /^place (\d+) cards? from your trash at the bottom of your deck(?: in any order)?$/i.exec(instead)))
    return { action: 'trashBottom', count: +m[1], candidates: [...z.trash] };
  if ((m = /^place (\d+) of your Characters(?: other than \[([^\]]+)\])? at the bottom of the owner's deck$/i.exec(instead))) {
    const excluded = m[2] ? named(z.characters, m[2]) : [];
    return { action: 'bottom', count: +m[1], candidates: z.characters.filter((u) => !excluded.includes(u)) };
  }
  if ((m = /^rest your Leader or (\d+) \[([^\]]+)\]$/i.exec(instead))) return rest(+m[1], [...z.leader, ...named([...z.characters, ...z.stage], m[2])]);
  if ((m = /^rest (\d+) of your \[([^\]]+)\] or your \[([^\]]+)\] Leader$/i.exec(instead)))
    return rest(+m[1], [...named([...z.characters, ...z.stage], m[2]), ...named(z.leader, m[3])]);
  if (!(m = /^rest (?:up to )?(\d+) of your (.+)$/i.exec(instead))) return undefined;
  const count = +m[1];
  const what = m[2];
  if (/^opponent's Characters$/i.test(what)) return rest(count, theirs.characters);
  if (/^cards$/i.test(what)) return rest(count, [...z.leader, ...z.characters, ...z.stage, ...z.cost]);
  if (/^(?:active )?DON!! cards$/i.test(what)) return rest(count, z.cost);
  const other = /\bother (?!than)/i.test(what);
  const filter = parseFilter(what.replace(/\bother (?!than)/i, ''));
  delete filter.category;
  return rest(count, z.characters.filter((u) => (!other || u !== source) && matchesOnField(state, state.cards[u], filter)));
}

/** Le joueur a-t-il de quoi payer ce remplacement ? */
function payable(state: GameState, option: Replacement): boolean {
  if (option.auto) return canPayReplacement(state, option.source, option.auto);
  if (option.pick) return option.pick.candidates.length >= option.pick.count;
  if (option.trash) {
    const card = state.cards[option.source];
    if (option.restSelf && (card.rested || card.statuses?.includes('noRest'))) return false;
    const hand = state.players[card.owner].zones.hand;
    return hand.filter((u) => matchesFilter(getCard(state.cards[u].cardId), option.trash!.filter)).length >= option.trash.count;
  }
  return true;
}

const REPLACEMENT =
  /(?:^|[.\]\n]\s*)If ([^.]*?) would (?:be )?(removed from the field|K\.O\.'d|leave the field|rested)( in battle| by your opponent's Character's effect| by (?:your opponent's |an )?effect| by your opponent)?(?: or (?:would be )?(?:removed from the field|K\.O\.'d)[^,]*)?, (you (?:may|can) )?((?:K\.O\.|[^.])*?) instead/gi;

/**
 * Effets de remplacement que le propriétaire de `target` peut utiliser quand un effet adverse va le
 * retirer du terrain (K.O., retour en main, dessous du deck) ou l'épuiser. Les restrictions
 * ([Once Per Turn], [Opponent's Turn], [DON!! xN]) et le coût payable sont vérifiés.
 */
export function replacementsFor(state: GameState, target: string, removal: Removal | 'rest', inBattle = false, own = false): Replacement[] {
  const card = state.cards[target];
  const data = getCard(card?.cardId ?? '');
  if (!card || !data) return [];
  const zones = state.players[card.owner].zones;
  const ownersTurn = state.turn.activePlayer === card.owner;
  const found: Replacement[] = [];
  for (const source of [...zones.leader, ...zones.characters, ...zones.stage]) {
    const from = state.cards[source];
    if (from.statuses?.includes('negated')) continue; // Effets annulés.
    const text = cleanText(getCard(from.cardId)?.text ?? '');
    for (const m of text.matchAll(REPLACEMENT)) {
      let subject = m[1];
      const [, , what, how, may, instead] = m;
      // « would be rested » : seulement contre un épuisement, et inversement.
      if (/^rested$/i.test(what) !== (removal === 'rest')) continue;
      // K.O. seulement : pas pour un renvoi en main ; « in battle » : pas pour un effet.
      if (/K\.O/i.test(what) && removal !== 'ko' && !/removed from the field/i.test(m[0])) continue;
      if (inBattle) {
        // « by your opponent's effect » : pas en combat, sauf « … or K.O.'d » écrit à la suite.
        if (/effect|opponent/i.test(how ?? '') && !/or (?:would be )?K\.O\.'d/i.test(m[0])) continue;
      } else if (/in battle/i.test(how ?? '')) continue;
      // Retrait par son propre effet : seulement si le texte ne le réserve pas à l'adversaire.
      if (own && /opponent/i.test(m[0]) && !(removal === 'ko' && (/or (?:would be )?K\.O\.'d/i.test(m[0]) || (/^K\.O/i.test(what) && !how)))) continue;
      // Restrictions écrites devant « If ».
      const markers = /((?:\[[^\]]+\]\s*)*)$/.exec(text.slice(0, (m.index ?? 0) + m[0].indexOf('If ')))?.[1] ?? '';
      const once = /\[Once Per Turn\]/i.test(markers);
      if (once && from.usedOnce?.[REPLACEMENT_ONCE] === state.turn.number) continue;
      if ((/\[Your Turn\]/i.test(markers) && !ownersTurn) || (/\[Opponent's Turn\]/i.test(markers) && ownersTurn)) continue;
      if (from.attachedDon.length < Number(/\[DON!! ?x(\d+)\]/i.exec(markers)?.[1] ?? 0)) continue;
      // « If there is a [Monkey.D.Luffy] Character, this effect is negated » (OP05-100).
      const negator = /^\.\s*If there is an? \[([^\]]+)\] Character, this effect is negated/i.exec(text.slice((m.index ?? 0) + m[0].length))?.[1];
      const all = [...state.players.p1.zones.characters, ...state.players.p2.zones.characters];
      if (negator && all.some((u) => { const d = getCard(state.cards[u].cardId); return !!d && cardNamed(d, negator); })) continue;
      // « If your Leader has the … type and this Character would … ».
      const leaderIf = /^(your Leader[^,]*?) and (this Character.*|your .*)$/i.exec(subject);
      if (leaderIf) {
        if (checkCondition(leaderIf[1], state, from) === false) continue;
        subject = leaderIf[2];
      }
      const self = /this Character/i.test(subject) && !/other than this Character/i.test(subject);
      if (self) {
        if (source !== target) continue;
      } else {
        if (!/Character/i.test(subject) && !/\[[^\]]+\]/.test(subject)) continue;
        if (!zones.characters.includes(target)) continue;
        if (/other than this Character/i.test(subject) && source === target) continue;
        if (/rested Character/i.test(subject) && !card.rested) continue;
        const filter = parseFilter(subject.replace(/^.*?\byour\b/i, '').replace(/other than this Character/i, ''));
        delete filter.category;
        // Coût et puissance actuels, sauf « base cost / base power ».
        if (!matchesOnField(state, card, filter)) continue;
      }
      const cost = /\b(?:trash|discard) (?:up to )?(\d+) ((?!of your)[^.:]*?) from your hand/i.exec(instead);
      const auto = parseInstead(instead);
      const option: Replacement = {
        source,
        instead: instead.trim(),
        auto,
        trash: !auto && cost ? { count: Number(cost[1]), filter: parseFilter(cost[2]) } : undefined,
        restSelf: (!auto && !!cost && /\brest this (?:Character|Stage|Leader|card)\b/i.test(instead)) || undefined,
        pick: !auto && !cost ? replacementPick(state, instead.trim(), source) : undefined,
        once: once || undefined,
        mandatory: !may || undefined,
      };
      if (payable(state, option)) found.push(option);
    }
  }
  // « If any of your Characters would be K.O.'d in battle during this turn, you may trash 1 card … » (EB02-030).
  const shield = state.players[card.owner].koShield;
  if (inBattle && removal === 'ko' && shield?.turn === state.turn.number && zones.characters.includes(target)) {
    const option: Replacement = { source: shield.source, instead: `trash ${shield.count} card from your hand`, trash: { count: shield.count, filter: {} } };
    if (payable(state, option)) found.push(option);
  }
  return found;
}

/** Remplacement de dégâts : « If you would take damage, you may trash this Character instead » (Gloriosa EB05-052). */
export interface DamageReplacement {
  source: string;
  instead: string;
  /** Coût reconnu : défausser la carte elle-même. */
  trashSelf: boolean;
}

const DAMAGE_REPLACEMENT = /(?:^|[.\]\n]\s*)If (?:you|your Leader) would (?:take damage|lose (?:a|1) Life card)[^,]*, you (?:may|can) ([^.]*?) instead/gi;

/** Effets de remplacement que `player` peut utiliser avant de subir un dégât. */
export function damageReplacements(state: GameState, player: PlayerId): DamageReplacement[] {
  const zones = state.players[player].zones;
  const found: DamageReplacement[] = [];
  for (const source of [...zones.leader, ...zones.characters, ...zones.stage]) {
    const card = state.cards[source];
    if (!card || card.statuses?.includes('negated')) continue;
    for (const m of cleanText(getCard(card.cardId)?.text ?? '').matchAll(DAMAGE_REPLACEMENT)) {
      const instead = m[1].trim();
      const trashSelf = /^trash this (?:Character|Stage|card)$/i.test(instead);
      // Le coût « rest this … » demande une carte active.
      if (/^rest this/i.test(instead) && card.rested) continue;
      found.push({ source, instead, trashSelf });
    }
  }
  return found;
}

/**
 * Réduction de coût d'une carte dans la main : « If your opponent has a Character with 10000 power or more,
 * give this card in your hand −4 cost » (Edward.Newgate OP17-005), « During the turn in which a card in your
 * hand is trashed by an effect, give this card in your hand −3 cost » (Borsalino ST33-004).
 */
export function handCostReduction(state: GameState, card: CardInstance): number {
  const text = cleanText(getCard(card.cardId)?.text ?? '');
  let total = 0;
  for (const m of text.matchAll(/(?:^|[.\]\n]\s*)(?:If ([^.\n]+?)|During the turn in which ([^,]+?)),? give this card in your hand [−-](\d+) cost/gi)) {
    if (m[2]) {
      if (!/a card in your hand is trashed by (?:an|your) effect/i.test(m[2])) continue;
      if (state.players[card.owner].handTrashedTurn !== state.turn.number) continue;
    } else if (checkCondition(m[1].replace(/, (?=you|your)/gi, ' and '), state, card) !== true) continue;
    total += Number(m[3]);
  }
  // « The next time you play … the cost will be reduced by N » (OP02-025, OP12-061).
  total += discountFor(state, card);
  // Cartes en jeu : « [Your Turn] The cost of playing [Celestial Dragons] type Character cards with a cost
  // of 2 or more from your hand will be reduced by 1 » (OP05-097, OP18-097 avec une condition « If … »).
  const data = getCard(card.cardId);
  const z = state.players[card.owner].zones;
  for (const uid of [...z.leader, ...z.characters, ...z.stage]) {
    const source = state.cards[uid];
    if (!source || source.statuses?.includes('negated')) continue;
    // « [DON!! x1] Give blue Events in your hand −1 cost » (OP01-067).
    for (const m of cleanText(getCard(source.cardId)?.text ?? '').matchAll(/((?:\[[^\]]+\]\s*)*)\bGive ((?!this )[^.\n]*?) in your hand [−-](\d+) cost/gi)) {
      const don = Number(/DON!! ?[x×] ?(\d+)/i.exec(m[1])?.[1] ?? 0);
      if (source.attachedDon.length < don) continue;
      if (/\[Your Turn\]/i.test(m[1]) && state.turn.activePlayer !== source.owner) continue;
      if (matchesFilter(data, parseFilter(m[2]))) total += Number(m[3]);
    }
    const re = /(?:^|[.\]\n]\s*)(?:If ([^,]+?), )?the cost of playing (.+?) from your hand will be reduced by (\d+)/gi;
    for (const m of cleanText(getCard(source.cardId)?.text ?? '').matchAll(re)) {
      // [Your Turn] écrit devant la réduction (OP05-097).
      if (/\[Your Turn\]\s*$/i.test(m.input.slice(0, m.index + 1)) && state.turn.activePlayer !== source.owner) continue;
      if (m[1] && checkCondition(m[1], state, source) !== true) continue;
      if (!matchesFilter(data, parseFilter(m[2].replace(/ cards?$/i, '')))) continue;
      total += Number(m[3]);
    }
  }
  return total;
}

/** Réduction « la prochaine fois » en attente qui s'applique à cette carte, ou 0. */
export function discountFor(state: GameState, card: CardInstance): number {
  const d = state.players[card.owner].discount;
  const data = getCard(card.cardId);
  if (!d || d.until < state.turn.number || (data?.cost ?? 0) < d.minCost || !matchesFilter(data, d.filter)) return 0;
  return d.amount;
}

/** « de coût 3 ou moins », « de puissance 5000 ou moins ». */
function limits(step: { maxCost?: number; maxPower?: number } & TargetLimits): string {
  const more = [
    step.exactCost !== undefined && ` de coût ${step.exactCost}`,
    step.exactPower !== undefined && ` de puissance ${step.exactPower}`,
    step.minPower !== undefined && ` de puissance ${step.minPower} ou plus`,
    step.minDon !== undefined && ` avec ${step.minDon} DON!! donnée(s) ou plus`,
    step.withTrigger && ' avec [Trigger]',
    step.exclude && ` autre que [${step.exclude}]`,
  ].filter(Boolean).join('');
  return more + `${step.maxCost !== undefined ? ` de coût ${step.maxCost} ou moins` : ''}${step.maxPower !== undefined ? ` de puissance ${step.maxPower} ou moins` : ''}`;
}

function describeOwnTarget(who: OwnTarget): string {
  const kinds = who.leader && who.characters ? 'ton Leader ou un Personnage' : who.leader ? 'ton Leader' : who.characters ? 'un Personnage' : '';
  const parts = [kinds && `${kinds}${who.type || who.types || who.allTypes ? ` de type « ${who.type ?? who.types?.join(' / ') ?? who.allTypes?.join(' + ')} »` : ''}`, ...who.names.map((n) => `[${n}]${who.nameRole === 'leader' ? ' (Leader)' : ''}`)].filter(Boolean);
  const more = [
    who.color,
    who.attributes && `attribut « ${who.attributes.join(' ou ')} »`,
    who.exactCost !== undefined && `coût ${who.exactCost}`,
    who.maxCost !== undefined && `coût ${who.maxCost} ou moins`,
    who.minPower !== undefined && `puissance ${who.minPower} ou plus`,
    (who.maxPower ?? who.leaderMaxPower) !== undefined && `puissance ${who.maxPower ?? who.leaderMaxPower} ou moins`,
  ].filter(Boolean);
  return parts.join(' ou ') + (more.length ? ` (${more.join(', ')})` : '') + (who.exclude ? ` autre que [${who.exclude}]` : '');
}

/** Libellé français d'une étape, pour l'assistant d'effets. */
export function describeStep(step: EffectStep): string {
  switch (step.kind) {
    case 'returnGivenDon':
      return `Coût : remettre ${step.count} DON!! données dans ta zone de coût, épuisées`;
    case 'returnDon':
      if (step.orMore) return `Coût : renvoyer ${step.count} DON!! ou plus de ton terrain dans ton deck DON!!`;
      return step.opponent
        ? `L'adversaire renvoie ${step.count} DON!! de son terrain dans son deck DON!!`
        : step.active
          ? `Coût : renvoyer ${step.count} de tes DON!! actives dans ton deck DON!!`
          : step.matchOpponent
            ? `Renvoyer des DON!! de ton terrain dans ton deck DON!! jusqu'à en avoir autant que l'adversaire (${step.count})`
          : `Coût DON!! −${step.count} : renvoyer ${step.count} DON!! de ton terrain dans ton deck DON!!`;
    case 'draw':
      return step.opponent ? `L'adversaire pioche ${step.count} carte(s)` : `Piocher ${step.count} carte(s)`;
    case 'trashFromHand':
      return `Défausser ${step.count >= 99 ? 'autant de cartes que tu veux' : `${step.count} carte(s)`} de ta main${step.filter ? describeFilter(step.filter) : ''}${step.orDon ? ` ou épuiser ${step.orDon} DON!!` : ''}${step.orField ? ` ou 1 [${step.orField}] (main ou terrain)` : ''}`;
    case 'addDon':
      return `Ajouter ${step.count} DON!! ${step.rested ? 'épuisée(s)' : 'active(s)'}`;
    case 'weakenLeader':
      return `Coût : −${step.amount} de puissance à ton Leader actif (pendant ce tour)`;
    case 'giveDon':
      if (step.cost) return `Coût : donner ${step.count} DON!! active(s) à ${step.who ? describeOwnTarget(step.who) : 'ton Leader ou un Personnage'}`;
      if (step.self) return `Donner jusqu'à ${step.count} DON!! épuisée(s) à cette carte`;
      if ((step.targets ?? 1) > 1)
        return `Donner jusqu'à ${step.count} DON!! épuisée(s) à chacune de ${step.targets! >= 99 ? 'toutes les cartes' : `jusqu'à ${step.targets} carte(s)`} : ${step.who ? describeOwnTarget(step.who) : 'ton Leader ou tes Personnages'}`;
      return `Donner jusqu'à ${step.count} DON!! épuisée(s) à ${step.who ? describeOwnTarget(step.who) : 'ton Leader ou un Personnage'}`;
    case 'keywordOwn':
      return `${step.self ? 'Cette carte' : step.who ? describeOwnTarget(step.who) : 'Ta carte'} gagne ${step.keywords.map((k) => `[${k}]`).join(step.choice ? ' ou ' : ' et ')} (${
        step.battle ? 'pendant ce combat' : step.turns ? "jusqu'à la fin du prochain tour adverse" : 'pendant ce tour'
      })`;
    case 'koOpponent':
      if (step.notSelf) return 'Mettre K.O. tous les Personnages (les deux camps) sauf celui-ci';
      return `${step.or === 'rest' ? 'Mettre K.O. ou épuiser' : step.or === 'bounce' ? 'Mettre K.O. ou renvoyer en main' : 'Mettre K.O.'} ${step.all ? 'tous les' : step.count >= 99 ? 'des' : `jusqu'à ${step.count}`} ${step.stage ? 'Terrain(s)' : 'Personnage(s)'}${step.any ? '' : ' adverse(s)'}${step.blocker ? ' avec [Blocker]' : ''}${step.type ? ` de type « ${step.type} »` : ''}${step.rested ? ' épuisé(s)' : ''}${step.active ? ' actif(s)' : ''}${step.costEqualsDon ? ' dont le coût est égal au nombre de DON!! données' : ''}${step.total ? limits(step).replace('de coût', 'de coût total').replace('de puissance', 'de puissance totale') : limits(step)}`;
    case 'powerZero':
      return `Puissance de jusqu'à ${step.count} Personnage(s) adverse(s) ramenée à 0 (pendant ce tour)`;
    case 'selfToHand':
      return 'Ajouter cette carte à ta main';
    case 'restOpponent':
      return `Épuiser ${step.all ? 'tous les' : `jusqu'à ${step.count}`} ${step.anyCard ? 'carte(s) (Leader, Personnage, Terrain ou DON!!)' : step.leader ? 'Leader ou Personnage(s)' : step.withDon ? 'Personnage(s) ou DON!!' : 'Personnage(s)'} adverse(s)${step.blocker ? ' avec [Blocker]' : ''}${limits(step)}`;
    case 'restOpponentDon':
      return `Épuiser jusqu'à ${step.count} DON!! adverse(s)`;
    case 'costMod':
      return `${step.amount > 0 ? '+' : ''}${step.amount} de coût à ${step.all ? 'tous les' : `jusqu'à ${step.count}`} ${step.side === 'own' ? 'de tes Personnages' : 'Personnage(s) adverse(s)'}${step.filter ? describeFilter(step.filter) : ''} (${DURATION_LABELS[step.duration]})`;
    case 'millSelf':
      return `Défausser les ${step.count} carte(s) du dessus de ton deck`;
    case 'revealTop':
      if (step.life) return step.count > 1 ? `Révéler les ${step.count} cartes du dessus de tes Vies` : 'Révéler la carte du dessus de tes Vies';
      return `Révéler ${step.count > 1 ? `les ${step.count} cartes` : 'la carte'} du dessus du deck${step.opponent ? ' adverse' : ''}`;
    case 'chooseCost':
      return 'Choisir un coût';
    case 'revealHand':
      return `Coût : révéler ${step.count} carte(s)${describeFilter(step.filter)} de ta main`;
    case 'revealOpponentHand':
      return step.count ? `Faire révéler ${step.count} carte(s) de la main adverse, tirées au hasard` : "L'adversaire révèle sa main";
    case 'opponentTrashToDeck':
      return `L'adversaire place ${step.count} carte(s) de sa défausse${step.filter ? describeFilter(step.filter) : ''} sous son deck`;
    case 'pickOpponentTrash':
      return `Placer jusqu'à ${step.count} carte(s) de la défausse adverse sous son deck`;
    case 'revealedToBottom':
      return 'Placer la carte révélée sous ton deck';
    case 'lifePeek':
      return `Regarder la Vie du dessus (${[step.own ? 'la tienne' : '', step.opponent ? "l'adverse" : ''].filter(Boolean).join(' ou ')}) et la laisser dessus ou la mettre dessous`;
    case 'lifeOrder':
      return `Regarder ${step.opponent ? 'les Vies adverses' : 'tes Vies'} et les remettre dans l'ordre choisi`;
    case 'lifeFaceDown':
      return 'Retourner toutes tes cartes Vie face cachée';
    case 'changeTarget':
      return `Changer la cible de l'attaque (${step.leader ? 'ton Leader ou un de tes Personnages' : 'un de tes Personnages'})`;
    case 'basePower':
      return `Puissance de base ${step.target === 'leader' ? 'de ton Leader' : step.target === 'opponent' ? "d'un Personnage adverse" : step.target === 'chosen' ? 'de ton Leader ou un de tes Personnages' : 'de ce Personnage'} : ${step.copyOpponentLeader ? 'celle du Leader adverse' : step.copyAttacker ? "celle de l'attaquant" : step.value} (${DURATION_LABELS[step.duration]})`;
    case 'status': {
      const what = {
        noAttack: 'ne peut pas attaquer',
        noBlock: 'ne peut pas bloquer',
        noKO: 'ne peut pas être K.O.',
        noKOBattle: 'ne peut pas être K.O. en combat',
        noKOEffect: 'ne peut pas être K.O. par un effet adverse',
        negated: 'perd ses effets',
        attackActive: 'peut aussi attaquer les Personnages actifs',
        noRest: 'ne peut pas être épuisé',
        noRefresh: 'ne se redresse pas à ta prochaine phase de Redressement',
        attackTax: 'ne peut attaquer qu’en défaussant 2 cartes de la main',
      }[step.status];
      const who = step.self
        ? 'Cette carte'
        : step.side === 'own'
          ? `${step.all ? 'Tous tes Personnages' : `Jusqu'à ${step.count} de tes cartes`}${step.who ? ` (${describeOwnTarget(step.who)})` : ''}${limits(step)}`
          : step.restedLeader
            ? `Le Leader adverse épuisé ou jusqu'à ${step.count} Personnage(s) adverse(s)${limits(step)}`
          : step.all
            ? `${step.leader ? 'Le Leader et tous' : 'Tous'} les Personnages adverses${limits(step)}`
            : `Jusqu'à ${step.count} ${step.leader && step.characters ? 'Leader ou Personnage(s)' : step.leader ? 'Leader' : 'Personnage(s)'} adverse(s)${limits(step)}`;
      return `${who} : ${what}${step.also ? ' et ne peut pas attaquer' : ''} (${step.battle ? 'pendant ce combat' : DURATION_LABELS[step.duration]})`;
    }
    case 'onTargets':
      if (step.memoOnly) return 'Placer le Personnage joué par cet effet sous le deck de son propriétaire';
      if (step.then === 'power') return `${step.amount} de puissance à la carte choisie (${DURATION_LABELS.turn})`;
      if (step.then === 'bounce') return 'Renvoyer en main le Personnage choisi';
      return step.then === 'keyword'
        ? `La carte choisie gagne [${step.keyword}] (${step.turns ? DURATION_LABELS.oppNextEnd : DURATION_LABELS.turn})`
        : step.then === 'noKO'
          ? `Le Personnage choisi ne peut pas être K.O. (${DURATION_LABELS.turn})`
          : step.then === 'bottom'
            ? 'Placer le Personnage combattu sous le deck de son propriétaire'
            : step.then === 'koSelf'
              ? 'Mettre K.O. cette carte'
              : step.maxPower === undefined
                ? 'K.O. le Personnage choisi'
                : `K.O. le Personnage choisi s'il a ${step.maxPower} de puissance ou moins`;
    case 'fieldToLife':
      return `Placer jusqu'à ${step.count} Personnage(s)${step.filter ? describeFilter(step.filter) : ''}${limits(step)} ${step.topOnly ? 'sur' : 'sur ou sous'} les Vies de son propriétaire${step.faceUp ? ', face visible' : ''}`;
    case 'noPlayCharacters':
      return `Tu ne peux plus jouer de Personnage${step.minCost ? ` de coût ${step.minCost} ou plus` : ''} ce tour-ci`;
    case 'restDonNext':
      return `L'adversaire épuisera ${step.count} DON!! active au début de sa prochaine Main Phase`;
    case 'revealTrigger':
      return 'Révéler une carte de ta main et activer son [Trigger]';
    case 'unblockableSelect':
      return 'Choisir un de tes Personnages : son attaque ne pourra pas être bloquée ce tour';
    case 'koShield':
      return `Ce tour : un de tes Personnages mis K.O. au combat peut être gardé en défaussant ${step.count} carte`;
    case 'negateOnPlay':
      return "Les effets [On Play] de l'adversaire sont annulés jusqu'à la fin de son prochain tour";
    case 'winGame':
      return 'Tu remportes la partie';
    case 'selfBan':
      return {
        lifeToHand: 'Tu ne peux plus ajouter tes Vies à ta main avec tes effets ce tour-ci',
        activeDon: 'Tu ne peux plus redresser de DON!! avec un effet de Personnage ce tour-ci',
        attackLeader: 'Tu ne peux plus attaquer de Leader ce tour-ci',
        draw: 'Tu ne peux plus piocher avec tes effets ce tour-ci',
        playFromHand: 'Tu ne peux plus jouer de cartes de ta main ce tour-ci',
        onPlay: 'Tes effets [On Play] sont annulés',
        leaderAttackSmall: 'Ton Leader ne peut plus attaquer les Personnages de coût de base 7 ou moins ce tour-ci',
      }[step.ban];
    case 'delayed':
      return `À la fin du ${step.when === 'turn' ? 'tour' : 'combat'} : « ${step.text} »`;
    case 'noBlocker':
      return `L'adversaire ne peut pas activer [Blocker]${step.maxPower !== undefined ? ` (Personnages de puissance ${step.maxPower} ou moins)` : ''}${step.maxCost !== undefined ? ` (Personnages de coût ${step.maxCost} ou moins)` : ''}${step.minPower !== undefined ? ` (Personnages de puissance ${step.minPower} ou plus)` : ''} pendant ce combat`;
    case 'oppLifeToBottom':
      return `Placer ${step.count} Vie(s) adverse(s) sous le deck de l'adversaire`;
    case 'moveDon':
      return `Déplacer jusqu'à ${step.count} de tes DON!! déjà données vers un de tes Personnages`;
    case 'giveAnyDon':
      return `Donner jusqu'à ${step.count} DON!! d'une zone de coût au Leader ou à un Personnage de son propriétaire`;
    case 'peekOpponentDeck':
      return 'Regarder la carte du dessus du deck adverse';
    case 'costZero':
      return "Coût d'un Personnage adverse sans effet ramené à 0 (pendant ce tour)";
    case 'discount':
      return `Ta prochaine carte jouée${describeFilter(step.filter)} de coût ${step.minCost} ou plus coûte ${step.amount} de moins (ce tour-ci)`;
    case 'playPair':
      return `Jouer jusqu'à 2 cartes de ${step.from === 'trash' ? 'ta défausse' : 'ta main'}${describeFilter(step.filter)}, l'une épuisée`;
    case 'trashFaceUpLife':
      return 'Défausser toutes tes Vies face visible';
    case 'toLife':
      return `Placer jusqu'à ${step.count} carte(s) de ${step.from === 'trash' ? 'ta défausse' : 'ta main ou de ta défausse'}${describeFilter(step.filter)} sur tes Vies${step.faceUp ? ', face visible' : ''}`;
    case 'lifeToDeck':
      return `Regarder tes Vies et en placer ${step.count} sur le dessus de ton deck`;
    case 'lifeFlip':
      return `Retourner face ${step.faceUp ? 'visible' : 'cachée'} ${step.where === 'any' ? 'une de tes Vies visibles' : step.where === 'topOrBottom' ? 'la Vie du dessus ou du dessous' : step.count ? `${step.count} Vies du dessus` : 'la Vie du dessus'}`;
    case 'playRevealed':
      return `Jouer la carte révélée si elle correspond${describeFilter(step.filter)}${step.rested ? ' (épuisée)' : ''}`;
    case 'bottomOwn':
      return 'Placer tous tes autres Personnages sous ton deck';
    case 'extraTurn':
      return 'Jouer un tour supplémentaire après celui-ci';
    case 'searchDeck':
      return `Prendre dans ton deck jusqu'à ${step.count} carte(s)${describeFilter(step.filter)}`;
    case 'handToDeck':
      if (step.revealed) return 'Placer la carte révélée sur ton deck';
      if (step.self) return `Coût : placer cette carte et ${step.count} carte(s) de ta main sous ton deck`;
      if (step.cost)
        return step.where === 'top' ? `Coût : placer ${step.count} carte(s) de ta main sur ton deck` : `Coût : placer ${step.count} carte(s) de ta main sous ton deck`;
      if (step.where === 'topOrBottom') return `Placer ${step.count} carte(s) de ta main sur ou sous ton deck`;
      return step.where === 'top' ? `Placer ${step.count} carte(s) de ta main sur ton deck` : `Placer ${step.count} carte(s) de ta main sous ton deck`;
    case 'handRedraw':
      return `Remettre toute ta main ${step.shuffle ? 'dans ton deck, le mélanger' : 'sous ton deck'}, puis piocher autant de cartes`;
    case 'opponentReturns':
      if (step.bottom) return `L'adversaire place sous son deck ${step.count} de ses Personnages, qu'il choisit`;
      return `L'adversaire renvoie en main ${step.count} de ses Personnages${step.active ? ' actifs' : ''}, qu'il choisit`;
    case 'opponentPlays':
      return `L'adversaire peut jouer jusqu'à ${step.count} carte(s) de sa main${describeFilter(step.filter)}`;
    case 'trashToDeck':
      if (step.upTo) return `Placer autant de cartes que voulu de ta défausse${step.filter ? describeFilter(step.filter) : ''} sous ton deck`;
      return `Coût : ${step.count} carte(s) de ta défausse${step.filter ? describeFilter(step.filter) : ''} ${step.shuffle ? 'remélangées dans ton deck' : 'sous ton deck'}`;
    case 'opponentHandToDeck':
      return "L'adversaire remet toute sa main dans son deck et le mélange";
    case 'activateEvent':
      return `Activer jusqu'à ${step.count} Événement(s) de ta main${step.filter ? describeFilter(step.filter) : ''} (sans payer son coût)`;
    case 'copyPower':
      return "Puissance de base de ce Personnage : celle d'un Personnage adverse choisi (pendant ce tour)";
    case 'swapPower':
      return `Échanger la puissance de base de ${step.leader ? 'ton Leader et un de tes Personnages' : `2 ${step.side === 'own' ? 'de tes Personnages' : 'Personnages adverses'}`}${step.filter ? describeFilter(step.filter) : ''} (${step.battle ? 'pendant ce combat' : 'pendant ce tour'})`;
    case 'giveOppDon':
      return `Donner jusqu'à ${step.count} DON!!${step.rested ? ' épuisée(s)' : ''} adverse(s) à un Personnage adverse`;
    case 'shuffleDeck':
      return 'Mélanger ton deck';
    case 'trashCharacter':
      if (step.any) return 'Défausser tous les Personnages (les deux camps)';
      if (step.all) return 'Défausser tous tes Personnages';
      if (step.orHand) return `Coût : défausser ${step.count} de tes Personnages${step.filter ? describeFilter(step.filter) : ''} ou ${step.count} carte de ta main`;
      if (step.must) return `Défausser ${step.count} de tes Personnages${step.filter ? describeFilter(step.filter) : ''}`;
      if (step.own) return `Coût : défausser ${step.count} de tes Personnages${step.notSelf ? ' (autre que celui-ci)' : ''}${step.filter ? describeFilter(step.filter) : ''}`;
      return `Défausser jusqu'à ${step.count} Personnage(s) adverse(s)${limits(step)} (pas un K.O.)`;
    case 'trashSelf':
      if (step.minCost) return `Coût : défausser cette carte (coût ${step.minCost} ou plus)`;
      return step.effect ? 'Défausser cette carte' : 'Coût : défausser cette carte';
    case 'restOwn':
      if (step.effect) return 'Épuiser cette carte';
      if (step.leader && step.don)
        return step.filter?.attribute
          ? `Coût : épuiser ton Leader (attribut ${step.filter.attribute}) ou ${step.count} de tes DON!! actives`
          : `Coût : épuiser ton Leader ou ${step.count} de tes DON!! actives`;
      if (step.leader) return `Coût : épuiser ton Leader${step.filter ? describeFilter(step.filter) : ''}`;
      if (step.cards && !step.notSelf) return `Coût : épuiser ${step.count} de tes cartes${step.filter ? describeFilter(step.filter) : ''}`;
      if (step.leaderOrStage) return `Coût : épuiser ${step.count} carte(s) Leader ou Terrain${step.filter ? describeFilter(step.filter) : ''}`;
      if (step.cards) return `Coût : épuiser ${step.count} autre(s) de tes cartes${step.filter ? describeFilter(step.filter) : ''}`;
      return step.self ? 'Coût : épuiser cette carte' : `Coût : épuiser ${step.count} de tes Personnages${step.filter ? describeFilter(step.filter) : ''}`;
    case 'koOwn':
      if (step.upTo) return `Mettre K.O. autant de tes Personnages que voulu${step.filter ? describeFilter(step.filter) : ''}`;
      return `Coût : mettre K.O. ${step.count} de tes ${step.stage ? 'Terrains' : 'Personnages'}${step.notSelf ? ' (autre que celui-ci)' : ''}${step.filter ? describeFilter(step.filter) : ''}`;
    case 'noRefreshOpponent':
      return `Jusqu'à ${step.count} ${step.anyCard ? 'carte(s)' : step.withDon ? 'Personnage(s) ou DON!!' : step.don ? 'DON!!' : step.leader ? 'Leader ou Personnage(s)' : 'Personnage(s)'} adverse(s)${step.rested ? ' épuisé(s)' : ''}${step.maxCost !== undefined ? ` de coût ${step.maxCost} ou moins` : ''}${step.maxPower !== undefined ? ` de puissance ${step.maxPower} ou moins` : ''} : ne se redresse(nt) pas à sa prochaine phase de Redressement`;
    case 'bounceOpponent':
      if (step.self) return 'Renvoyer ce Personnage dans la main de son propriétaire';
      if (step.filter && step.own) return `Coût : renvoyer en main ${step.count} de tes Personnages${describeFilter(step.filter)}`;
      return `${step.orBottom ? 'Renvoyer en main ou placer sous le deck' : 'Renvoyer en main'} ${step.count >= 99 ? 'autant que tu veux' : `jusqu'à ${step.count}`} ${step.own ? 'de tes Personnages' : `Personnage(s)${step.any ? '' : ' adverse(s)'}`}${limits(step)}`;
    case 'powerOwn':
      return `+${step.amount} de puissance à ${
        step.self
          ? 'cette carte'
          : step.all && !step.who?.type && !step.who?.types && !step.who?.allTypes && !step.who?.names.length
          ? 'ton Leader et tous tes Personnages'
          : step.all
            ? `tous : ${describeOwnTarget(step.who!)}`
            : step.who
              ? describeOwnTarget(step.who)
              : 'ton Leader ou un Personnage'
      } (${step.duration === 'battle' ? 'pendant ce combat' : DURATION_LABELS[step.long ?? 'turn']})`;
    case 'powerOpponent':
      return `${step.amount} de puissance à ${step.all ? 'tous les' : step.count && step.count > 1 ? `jusqu'à ${step.count}` : 'un'} ${
        step.leader && step.characters ? 'Leader ou Personnage adverse' : step.leader ? 'Leader adverse' : 'Personnage(s) adverse(s)'
      } (${step.battle ? 'pendant ce combat' : DURATION_LABELS[step.long ?? 'turn']})${limits(step)}${step.targetRested ? ' épuisé(s)' : ''}`;
    case 'search': {
      const rest = { bottom: 'le reste dessous', trash: 'le reste à la défausse', topOrBottom: 'le reste dessus ou dessous' }[step.rest ?? 'bottom'];
      return `Regarder les ${step.look} cartes du dessus, en ${step.dest === 'play' ? 'jouer' : step.dest === 'life' ? 'placer sur tes Vies' : step.dest === 'trash' ? 'défausser' : 'prendre'} jusqu'à ${step.take}${describeFilter(step.filter)}${step.rested ? ' (épuisée)' : ''}, ${rest}`;
    }
    case 'playFromDeck': {
      if (step.cost) return `Coût : jouer ${step.count} carte(s) de ta main${describeFilter(step.filter)}`;
      const from = step.from ?? 'deck';
      const where = { deck: 'ton deck', trash: 'ta défausse', hand: 'ta main', deckOrTrash: 'ton deck ou ta défausse', handOrTrash: 'ta main ou ta défausse' }[from];
      const play = `Jouer jusqu'à ${step.count} carte(s) de ${where}${describeFilter(step.filter)}${step.rested ? ' (épuisée)' : ''}${from.startsWith('deck') ? ', puis mélanger' : ''}`;
      return step.orLife ? `${play}, ou placer sur tes Vies face visible` : play;
    }
    case 'playSelf':
      return `Jouer cette carte${step.from === 'trash' ? ' depuis ta défausse' : step.from === 'hand' ? ' depuis ta main' : ''}${step.rested ? ' épuisée' : ''} (sans payer son coût)`;
    case 'restDon':
      return step.upTo ? 'Épuiser autant de DON!! actives que voulu' : `Coût : épuiser ${step.count} de tes DON!! actives`;
    case 'setActive':
      if (step.orSelf) return `Redresser cette carte ou ${step.count} de tes DON!!`;
      return step.self
        ? 'Redresser cette carte'
        : step.leader
          ? `Redresser ton Leader${step.filter ? describeFilter(step.filter) : ''}`
          : step.don
            ? step.count >= 99
              ? 'Redresser toutes tes DON!!'
              : `Redresser jusqu'à ${step.count} de tes DON!!`
            : `Redresser ${step.all ? 'tous tes Personnages' : `jusqu'à ${step.count} de tes cartes`}${step.filter ? describeFilter(step.filter) : ''}`;
    case 'life':
      if (step.all) return step.action === 'lifeToHand' ? 'Coût : prendre toutes tes Vies en main' : 'Coût : défausser toutes tes Vies';
      return {
        deckToLife: `Ajouter ${step.count} carte(s) du dessus de ton deck sur tes Vies`,
        lifeToHand: `Prendre ${step.count} carte(s) de Vie en main${step.bottomAllowed ? ' (dessus ou dessous)' : ''}`,
        handToLife: `Placer ${step.count} carte(s)${step.filter ? describeFilter(step.filter) : ''} de ta main ${step.bottomAllowed ? 'dessus ou dessous' : 'sur'} tes Vies${step.faceUp ? ', face visible' : ''}`,
        opponentLifeToHand: `Mettre ${step.count} Vie(s) adverse(s) dans la main de l'adversaire`,
        opponentLifeTrash: `Défausser ${step.count} Vie(s) adverse(s)`,
        lifeTrash: step.bottomAllowed ? `Défausser ${step.count} de tes Vies (dessus ou dessous)` : `Défausser ${step.count} de tes Vies`,
      }[step.action];
    case 'opponentHand': {
      const what = step.dest === 'trash' ? 'défausse' : 'place sous son deck';
      if (step.own) return `Défausser ${step.count} carte(s) de ta main, tirée(s) au hasard (choix de l'adversaire)`;
      return step.chooser === 'random'
        ? `L'adversaire ${what} ${step.count} carte(s) de sa main, tirée(s) au hasard`
        : `L'adversaire ${what} ${step.count} carte(s) de sa main, qu'il choisit${step.optional ? ' (facultatif)' : ''}`;
    }
    case 'fromTrash':
      return `Reprendre en main jusqu'à ${step.count} carte(s) de ta défausse${describeFilter(step.filter)}`;
    case 'bottomDeck':
      if (step.self) return step.cost ? 'Coût : placer cette carte sous le deck de son propriétaire' : 'Placer cette carte sous le deck de son propriétaire';
      if (step.stage)
        return step.own
          ? `Coût : placer ${step.count} de tes Terrains sous ton deck`
          : `Coût : placer ${step.count} Terrain(s)${step.filter ? describeFilter(step.filter) : ''} sous le deck de son propriétaire`;
      if (step.cost) {
        const what = `${step.filter ? describeFilter(step.filter) : ''}`;
        if (step.own) return `Coût : placer ${step.count} de tes Personnages${step.notSelf ? ' (autre que celui-ci)' : ''}${what} sous ton deck`;
        return `Coût : placer ${step.count} Personnage(s)${what} sous le deck de son propriétaire`;
      }
      return `Placer ${step.all ? 'tous les' : `jusqu'à ${step.count}`} Personnage(s)${step.opponentOnly ? ' adverse(s)' : ''}${limits(step)} sous le deck de son propriétaire`;
    case 'lookTopOrBottom':
      return `Regarder les ${step.look} cartes du dessus et les replacer dessus ou dessous`;
  }
}
