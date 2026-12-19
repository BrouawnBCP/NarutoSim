// Effets passifs (continus) : bonus de puissance et mots-clés qu'une carte en jeu a tant qu'une
// condition est remplie, ex. Enel OP15-118 : « If you have 6 or less DON!! cards on your field,
// this Character … gains +2000 power. », « [Your Turn] This Character gains +1000 power. »,
// « [DON!! x1] This Character gains [Rush]. », « All of your {Sky Island} type Characters gain +1000 power. »
//
// Règle de prudence : une condition que le lecteur ne comprend pas n'est jamais considérée comme
// remplie (le bonus n'est pas appliqué ; le joueur peut toujours poser un jeton ±1000 à la main).

import { getCard } from '../../cards/cardData';
import type { CardInstance, GameState, PlayerId } from '../game/types';
import { combineCondition, wholeCondition, countThing, evalGeneric, normalizeCond } from './conditions';
import { currentCost, matchesFilter, parseFilter, withGained, type SearchFilter } from './cardRules';

/**
 * Même nom de carte ? Insensible à la casse, aux espaces et à la ponctuation
 * (« Mr.2.Bon.Kurei.(Bentham) » écrit dans un texte = « Mr.2.Bon.Kurei (Bentham) »).
 */
export function sameName(a: string, b: string): boolean {
  const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  return norm(a) === norm(b);
}

/** La carte porte-t-elle ce nom, y compris « Also treat this card's name as [X] » ? */
export function cardNamed(data: { name: string; text: string }, name: string): boolean {
  if (sameName(data.name, name)) return true;
  return [...data.text.matchAll(/Also treat this card.s name as \[([^\]]+)\]/gi)].some((m) => sameName(m[1], name));
}

/** Variantes d'optcgapi : « [Rush Character] » (OP17-027) → « [Rush: Character] ». */
export function normalizeKeywords(text: string): string {
  return (
    text
      .replace(/\[Rush:? ?Character\]/gi, '[Rush: Character]')
      // Conditions coupées ou mal écrites : virgule oubliée (OP16-005, OP16-017), « 1ith » (OP14-120),
      // liste de Leaders (OP13-016) et « , and this Character » (OP10-086) coupées à la virgule.
      .replace(/(type including "[^"]+"(?: and a cost of \d+ or more)?) (?=give this )/g, '$1, ')
      .replace(/\b1ith\b/g, 'with')
      .replace(/your Leader is \[[^\]]+\](?:, \[[^\]]+\])+,? or \[[^\]]+\]/g, (list) => list.replace(/,? or |, /g, ' or '))
      .replace(/(\bIf [^,.]+ type), and (?=this Character )/g, '$1 and ')
  );
}

export type PassiveKeyword = 'Rush' | 'Rush: Character' | 'Blocker' | 'Double Attack' | 'Banish' | 'Unblockable';

interface AuraTarget {
  type?: string;
  color?: string;
  excludeSelf: boolean;
  /** Personnages avec un [Trigger] seulement. */
  trigger?: boolean;
  /** Puissance de base exigée (« with … 4000 base power »). */
  basePower?: number;
  /** La puissance de base devient cette valeur (« … base power becomes 8000 »). */
  setBase?: number;
}

/** Une famille de cartes visées par un passif de groupe (« your [Ohm] cards and this Character »). */
interface GroupTarget {
  /** « this Character » : la carte qui porte l'effet. */
  self?: boolean;
  leader?: boolean;
  characters?: boolean;
  names?: string[];
  /** Tous ces types sont exigés (« with both the {Animal} and {Alabasta} types »). */
  types?: string[];
  /** L'un de ces types suffit (« {Navy} or {Punk Hazard} type »). */
  anyTypes?: string[];
  color?: string;
  minCost?: number;
  maxCost?: number;
  exactCost?: number;
  /** « base cost » : coût imprimé au lieu du coût actuel. */
  baseCost?: boolean;
  basePower?: { value: number; how?: 'less' | 'more' };
  active?: boolean;
  minDon?: number;
}

interface Passive {
  /** Bonus donné à une famille de cartes de son camp (Leader compris), `setBase` : puissance de base remplacée. */
  group?: { targets: GroupTarget[]; excludeSelf: boolean; setBase?: number; leaderBase?: boolean };
  yourTurn?: boolean;
  opponentsTurn?: boolean;
  /** [DON!! xN] : au moins N DON!! attachées à la carte. */
  don?: number;
  /** Condition « If … » (texte anglais), ou absente. */
  condition?: string;
  power: number;
  keywords: PassiveKeyword[];
  /** Absent : la carte elle-même ; sinon, les Personnages du même joueur visés. */
  aura?: AuraTarget;
  /**
   * Contre donné aux cartes en main : « All Stage cards in your hand have a +3000 Counter » (Franky OP18-021).
   * `self` : « this card in your hand has a +2000 Counter » (Rocks OP17-118) ; `noCounter` : seulement les
   * cartes sans Contre imprimé (OP17-063, EB01-001).
   */
  handCounter?: { category?: string; type?: string; amount: number; self?: boolean; noCounter?: boolean; power?: number; set?: boolean };
  /** « +1000 power for every 2 Events in your trash » : `power` (et `cost`) × ⌊nombre de `thing` / `every`⌋. */
  perCount?: { every: number; thing: string };
  /** Coût ajouté à la carte elle-même : « This Character gains +12 cost ». */
  cost?: number;
  /** « All of your {Navy} type Characters gain +2 cost » : coût ajouté aux Personnages de son camp visés. */
  costAura?: { filter: SearchFilter; excludeSelf: boolean; amount: number };
  /** « Give all of your opponent's Characters −1 cost / −1000 power » : sur les Personnages adverses. */
  opponentAura?: { filter: SearchFilter; power: number; cost: number };
  /** « This Leader cannot attack » (`no`), « This Character can also attack active Characters » (`active`). */
  attack?: 'no' | 'active';
  /** « … cannot attack unless there is a Character with 12000 base power or more » : levée si la condition est vraie. */
  unless?: string;
  /** « All Characters with a cost of 3 or 4 cannot attack » (P-084) : Personnages des deux camps, coûts actuels. */
  globalNoAttack?: { costs: number[] };
  /** « Your {SWORD} type Characters can attack Characters on the turn in which they are played » : mots-clés donnés. */
  keywordAura?: { filter: SearchFilter; keywords: PassiveKeyword[] };
  /** « This Character cannot be K.O.'d in battle », « … cannot be removed from the field by your opponent's effects ». */
  immunities?: Immunity[];
}

/**
 * Immunité passive. `koBattle` : K.O. en combat ; `koEffect` : K.O. par un effet ; `removeEffect` :
 * tout retrait du terrain par un effet (K.O. compris) ; `restEffect` : épuisement par un effet.
 */
export type ImmunityKind = 'koBattle' | 'koEffect' | 'removeEffect' | 'restEffect';

interface Immunity {
  kind: ImmunityKind;
  /** « by your opponent's effects » (sinon tous les effets). */
  opponentOnly?: boolean;
  /** Attaquant exclu en combat : « by Leaders », « by "Strike" attribute Characters », « without the <Special> attribute ». */
  attacker?: { leaders?: boolean; characters?: boolean; attribute?: string; without?: boolean };
  /** Aura : les Personnages du camp visés (absent : la carte elle-même). */
  target?: { filter: SearchFilter; active?: boolean };
  /** Carte dont l'effet est bloqué : « effects of Characters without the <Special> attribute ». */
  source?: { characters?: boolean; leaderOrCharacter?: boolean; attribute?: string; without?: boolean; maxBasePower?: number };
  /** « Once per turn, this Character cannot be K.O.'d » : protège une fois par tour. */
  oncePerTurn?: boolean;
}

/** Immunités d'une phrase « X cannot be K.O.'d (in battle) (by …) » ; null si la phrase n'en est pas une. */
function parseImmunities(s: string): { immunities: Immunity[]; self: boolean } | null {
  // « This Character gains +1000 power and cannot be K.O.'d by effects » (OP02-114) : même lecture.
  s = s.replace(/^(this Character) (gains? [^.]*?) and (cannot be .*)$/i, '$1 $3 and $2');
  const m =/^(.*?) cannot be (K\.O\.'d or rested|K\.O\.'d|removed from the field|rested)( in battle)?(?: by (.+?))?(?: and gains? .*)?$/i.exec(s);
  if (!m) return null;
  const subject = m[1].trim();
  const by = m[4]?.trim() ?? '';
  let target: Immunity['target'];
  const self = /^this Character$/i.test(subject);
  if (!self) {
    // « your Characters with a cost of 3 or less other than [Monkey.D.Luffy] », « Kurozumi Clan type
    // Characters other than your [Kurozumi Semimaru] » (guillemets perdus par optcgapi).
    if (/opponent|once per turn|\bthis\b/i.test(subject) || !/\bCharacters\b/i.test(subject)) return { immunities: [], self };
    let desc = subject.replace(/^(?:all of )?your /i, '').replace(/other than your \[/i, 'other than [');
    const active = /^active /i.test(desc);
    if (active) desc = desc.slice('active '.length);
    if (!/["{[]/.test(desc.split(/ type /i)[0])) desc = desc.replace(/^(.+?) type /i, '{$1} type ');
    target = { filter: parseFilter(desc), ...(active ? { active } : {}) };
  }
  const battle = !!m[3];
  const out: Immunity[] = [];
  if (battle) {
    let attacker: Immunity['attacker'];
    if (by) {
      const attr = /^(?:Characters (without) the |)(?:"([^"]+)"|<([^>]+)>|\(([^)]+)\)) attribute(?: (?:cards|Characters|Leaders or Characters))?$/i.exec(by);
      if (/^Leaders$/i.test(by)) attacker = { leaders: true };
      else if (/^Characters$/i.test(by)) attacker = { characters: true };
      else if (attr) {
        attacker = { attribute: attr[2] ?? attr[3] ?? attr[4], without: !!attr[1] || undefined };
        // « Characters » seuls (OP01-024, P-025) : un Leader attaquant n'est pas concerné.
        if (attr[1] || / attribute Characters$/i.test(by)) attacker.characters = true;
      }
      // Attribut effacé par optcgapi (« by  attribute cards ») ou autre source : non appliquée.
      else return { immunities: [], self };
    }
    out.push({ kind: 'koBattle', ...(attacker ? { attacker } : {}), ...(target ? { target } : {}) });
    return { immunities: out, self };
  }
  let opponentOnly = false;
  let source: Immunity['source'];
  if (by) {
    let k: RegExpExecArray | null;
    if (/^your opponent's effects$/i.test(by)) opponentOnly = true;
    else if (/^your opponent's Leader and Character effects$/i.test(by)) (opponentOnly = true), (source = { leaderOrCharacter: true });
    // « by effects of Characters without the <Special> attribute » (OP11-005).
    else if ((k = /^effects of Characters (with|without) the (?:<([^>]+)>|\(([^)]+)\)|"([^"]+)") attribute$/i.exec(by)))
      source = { characters: true, attribute: k[2] ?? k[3] ?? k[4], without: /without/i.test(k[1]) || undefined };
    // « by effects of your opponent's Characters with 5000 base power or less » (OP14-003).
    else if ((k = /^effects of (your opponent's )?Characters with (\d+) base power or less$/i.exec(by)))
      (opponentOnly = !!k[1]), (source = { characters: true, maxBasePower: Number(k[2]) });
    else if (!/^effects$/i.test(by)) return { immunities: [], self };
  }
  const kinds: ImmunityKind[] = /removed/i.test(m[2])
    ? ['removeEffect']
    : /rested/i.test(m[2]) && /K\.O/i.test(m[2])
      ? ['koEffect', 'restEffect']
      : /rested/i.test(m[2])
        ? ['restEffect']
        : by
          ? ['koEffect']
          : ['koBattle', 'koEffect']; // « cannot be K.O.'d. » : ni en combat, ni par effet.
  for (const kind of kinds) out.push({ kind, ...(opponentOnly ? { opponentOnly } : {}), ...(source ? { source } : {}), ...(target ? { target } : {}) });
  return { immunities: out, self };
}

/** Marqueurs qui ouvrent une capacité : seuls « Your Turn », « Opponent's Turn » et « DON!! xN » restent passifs. */
const MARKER =
  /\[(On Play|When Attacking|Activate: ?Main|Main|Counter|Trigger|On K\.O\.|End of Your Turn|End of Your Opponent's Turn|On Block|On Your Opponent's Attack|Once Per Turn|Your Turn|Opponent's Turn|DON!! [xX]\d+|Rush: Character|Rush|Blocker|Double Attack|Banish|Unblockable)\]/g;

const KEYWORD_MARKERS = new Set(['Rush', 'Rush: Character', 'Blocker', 'Double Attack', 'Banish', 'Unblockable']);

/** Découpe le texte en capacités : suite de marqueurs + texte. */
function abilities(text: string): { markers: string[]; body: string }[] {
  const out: { markers: string[]; body: string }[] = [];
  for (const line of text.split('\n')) {
    const marks = [...line.matchAll(MARKER)];
    let start = 0;
    let markers: string[] = [];
    let bodyStart = 0;
    const flush = (end: number) => {
      const body = line.slice(bodyStart, end).trim();
      if (body || markers.length) out.push({ markers, body });
    };
    for (const m of marks) {
      const at = m.index ?? 0;
      const gap = line.slice(bodyStart, at);
      // Un mot-clé en tête ([Blocker] …) forme sa propre capacité (son texte de rappel).
      const keywordBoundary = markers.length > 0 && (KEYWORD_MARKERS.has(m[1]) || markers.some((k) => KEYWORD_MARKERS.has(k)));
      if ((gap.trim() && at > start) || keywordBoundary) {
        // Du texte avant ce marqueur : la capacité précédente se termine ici.
        flush(at);
        markers = [];
      }
      markers.push(m[1]);
      bodyStart = at + m[0].length;
      start = bodyStart;
    }
    flush(line.length);
  }
  return out;
}

const COLORS = /\b(red|green|blue|purple|black|yellow)\b/i;

/** Décompte « Characters with a different card name ». */
const DIFFERENT_NAMES = 'different names';

function parseSentence(sentence: string, base_: Omit<Passive, 'power' | 'keywords' | 'condition' | 'aura'>): Passive | null {
  let s = sentence.trim().replace(/\.$/, '');
  if (/during this|until the|this turn/i.test(s)) return null;
  let condition: string | undefined;
  const lead = /^If (.+?), ((?:this|all|your|give) .*)$/i.exec(s);
  if (lead) {
    condition = lead[1];
    s = lead[2];
  }
  const signed = (raw: string) => Number(raw.replace(/[−–]/, '-'));
  // « This Character gains +1000 power (and −2 cost) for every 2 Events in your trash »,
  // « … gains [Blocker] and +1 cost for every 4 cards in your trash » (le mot-clé n'est pas multiplié).
  const every = /^this (?:Character|Leader|card) gains? (.+?) for every (?:(\d+) )?(?:of )?(.+)$/i.exec(s);
  const names = /^this Character gains \+(\d+) power for each of your Characters with a different card name$/i.exec(s);
  if (names) return { ...base_, condition, power: Number(names[1]), keywords: [], perCount: { every: 1, thing: DIFFERENT_NAMES } };
  if (every && !/in your hand/i.test(every[1])) {
    const power = /\+(\d+) power/i.exec(every[1]);
    const cost = /([+−–-]\d+) cost/i.exec(every[1]);
    if (power || cost) {
      // « for every card in your hand » : le singulier compte comme un pluriel pour countThing.
      const keywords = [...every[1].matchAll(/\{\{(Rush: Character|Rush|Blocker|Double Attack|Banish|Unblockable)\}\}/g)].map((m) => m[1] as PassiveKeyword);
      return {
        ...base_,
        condition,
        power: power ? Number(power[1]) : 0,
        ...(cost ? { cost: signed(cost[1]) } : {}),
        keywords,
        perCount: { every: Number(every[2] ?? 1), thing: every[3] },
      };
    }
  }
  // « [DON!! x1] [Your Turn] Give all of your opponent's Characters −1 cost », « … −1000 power ».
  const opp = /^give all of your opponent's (.*?)Characters ([+−–-]\d+) (cost|power)$/i.exec(s);
  if (opp) {
    const amount = signed(opp[2]);
    return {
      ...base_,
      condition,
      power: 0,
      keywords: [],
      opponentAura: { filter: parseFilter(`${opp[1]}Characters`), power: /power/i.test(opp[3]) ? amount : 0, cost: /cost/i.test(opp[3]) ? amount : 0 },
    };
  }
  // Attaque : « This Leader cannot attack », « This Character can also attack active Characters »,
  // « This Character can attack Characters on the turn in which it is played » (= [Rush: Character]).
  const atk = /^this (?:Character|Leader) (cannot attack|can (?:also )?attack (?:your opponent's )?active Characters|can attack Characters on the turn in which it is played)(?: unless (.+))?$/i.exec(s);
  if (atk) {
    if (/turn in which/i.test(atk[1])) return atk[2] ? null : { ...base_, condition, power: 0, keywords: ['Rush: Character'] };
    if (atk[2] && !/cannot/i.test(atk[1])) return null;
    return { ...base_, condition, power: 0, keywords: [], attack: /cannot/i.test(atk[1]) ? 'no' : 'active', ...(atk[2] ? { unless: atk[2] } : {}) };
  }
  // « If your Leader is [Buggy], all Characters with a cost of 3 or 4 cannot attack » (P-084).
  const allNo = /^all Characters with a cost of (\d+)(?: or (\d+))? cannot attack$/i.exec(s);
  if (allNo) {
    return { ...base_, condition, power: 0, keywords: [], globalNoAttack: { costs: [Number(allNo[1]), ...(allNo[2] ? [Number(allNo[2])] : [])] } };
  }
  const rushAura = /^(?:all of )?your (.*?Characters.*?) can attack Characters on the turn in which they are played$/i.exec(s);
  if (rushAura && !/opponent/i.test(rushAura[1])) {
    return { ...base_, condition, power: 0, keywords: [], keywordAura: { filter: parseFilter(rushAura[1]), keywords: ['Rush: Character'] } };
  }
  // « All of your {Navy} type Characters gain +2 cost », « … with a cost of 2 or more gain +1 cost ».
  const costAura = /^(?:all of )?your (.*?Characters.*?)( other than this Character)? gain ([+−–-]\d+) cost$/i.exec(s);
  if (costAura && !/opponent/i.test(costAura[1])) {
    return {
      ...base_,
      condition,
      power: 0,
      keywords: [],
      costAura: { filter: parseFilter(costAura[1]), excludeSelf: !!costAura[2], amount: signed(costAura[3]) },
    };
  }
  if (/for every/i.test(s)) return null;
  // « Once per turn, this Character cannot be K.O.'d by your opponent's effects » (OP10-118).
  const once = /^Once per turn, (?=this Character cannot be)/i.exec(s);
  if (once) s = s.slice(once[0].length);
  const immune = parseImmunities(s);
  if (once) for (const im of immune?.immunities ?? []) im.oncePerTurn = true;
  if (immune && !immune.self) return immune.immunities.length ? { ...base_, condition, power: 0, keywords: [], immunities: immune.immunities } : null;
  const immunities = immune?.immunities.length ? { immunities: immune.immunities } : {};
  const trail = /^(This (?:Character|Leader|card) gains .*?) if (.+)$/i.exec(s);
  if (trail) {
    s = trail[1];
    condition = trail[2];
  }
  const ownCounter = /^this card in your hand (?:has|gains) (?:a )?\+(\d+) Counter$/i.exec(s);
  if (ownCounter) {
    return { ...base_, condition, power: 0, keywords: [], handCounter: { self: true, amount: Number(ownCounter[1]) } };
  }
  // « All Character cards in your hand without a Counter have a +1000 Counter » (OP17-063), « All of your
  // [Land of Wano] type Character cards without a Counter have a +1000 Counter, according to the rules » (EB01-001).
  const hand =
    /^All (?:of )?(?:the |your )?(?:(?:\{([^}]+)\}|\[([^\]]+)\]|"([^"]+)") type )?(Stage|Character|Event)? ?cards( in your hand)?( without a Counter)? (?:have|gain) (?:a )?\+(\d+) Counter(?:, according to the rules)?$/i.exec(s);
  if (hand && (hand[5] || hand[6])) {
    return {
      ...base_,
      condition,
      power: 0,
      keywords: [],
      handCounter: {
        type: hand[1] ?? hand[2] ?? hand[3],
        category: hand[4]?.toLowerCase(),
        amount: Number(hand[7]),
        ...(hand[6] ? { noCounter: true } : {}),
      },
    };
  }
  // « The counter of all of your Character cards with 8000 power in your hand becomes +2000 » (OP16-118).
  const becomes = /^The counter of all of your Character cards with (\d+) power in your hand becomes \+(\d+)$/i.exec(s);
  if (becomes) {
    return { ...base_, condition, power: 0, keywords: [], handCounter: { category: 'character', power: +becomes[1], amount: +becomes[2], set: true } };
  }
  const keywords = [...s.matchAll(/\{\{(Rush: Character|Rush|Blocker|Double Attack|Banish|Unblockable)\}\}/g)].map((m) => m[1] as PassiveKeyword);
  const powerMatch = /gains? (?:[^.]*?)\+(\d+) power/i.exec(s);
  const power = powerMatch ? Number(powerMatch[1]) : 0;
  // « This Character gains +12 cost » (pas « this card in your hand », lu par handCostReduction).
  const costMatch = /^this (?:Character|card) gains? (?:[^.]*?)([+−–-]\d+) cost\b/i.exec(s);
  const cost = costMatch && !/in your hand/i.test(s) ? signed(costMatch[1]) : 0;
  if (/^this (?:Character|Leader|card)\b/i.test(s) && (/\bgains?\b/i.test(s) || immune)) {
    return power || cost || keywords.length || immune?.immunities.length
      ? { ...base_, condition, power, ...(cost ? { cost } : {}), keywords, ...immunities }
      : null;
  }
  // Puissance de base remplacée : « The base power of all of your Characters with a [Trigger] and
  // 4000 base power becomes 8000 » (Charlotte Linlin OP17-112).
  const base = /^The base power of all of your (.*?)Characters(?: with (.*?))? becomes (\d+)$/i.exec(s);
  if (base) {
    const desc = `${base[1]} ${base[2] ?? ''}`;
    if (/cost|other than|opponent/i.test(desc)) return null;
    const type = /(?:\{([^}]+)\}|"([^"]+)") type/i.exec(desc);
    const basePower = /(\d+) base power/i.exec(desc);
    return {
      ...base_,
      condition,
      power: 0,
      keywords: [],
      aura: {
        type: type ? type[1] ?? type[2] : undefined,
        excludeSelf: false,
        trigger: /\[Trigger\]|\bTrigger\b/i.test(desc),
        basePower: basePower ? Number(basePower[1]) : undefined,
        setBase: Number(base[3]),
      },
    };
  }
  // Aura : « All of your {X} type Characters (other than this Character) gain +1000 power ».
  const aura = /^(?:all of )?your (.*?)Characters (other than this Character )?gain \+(\d+) power$/i.exec(s);
  // Leader visé aussi, ou « {X} or {Y} type » : lu comme un passif de groupe (parseGroup).
  if (aura && !/opponent|\bLeaders?\b|[}"\]] (?:or|and) [{"\[]/i.test(aura[1])) {
    const desc = aura[1];
    const type = /(?:\{([^}]+)\}|\[([^\]]+)\]|"([^"]+)") type|type including "?([^"]+?)"? /i.exec(desc);
    const color = COLORS.exec(desc.replace(/\{[^}]*\}|\[[^\]]*\]|"[^"]*"/g, ''));
    // Autres restrictions (coût…) : non gérées, l'aura n'est pas appliquée.
    if (/cost|power|with/i.test(desc.replace(/type including.*$/i, ''))) return null;
    return {
      ...base_,
      condition,
      power: Number(aura[3]),
      keywords: [],
      aura: {
        type: type ? type[1] ?? type[2] ?? type[3] ?? type[4] : undefined,
        color: color ? color[1][0].toUpperCase() + color[1].slice(1).toLowerCase() : undefined,
        excludeSelf: !!aura[2],
      },
    };
  }
  return null;
}

/** « all of your green {Straw Hat Crew} type Characters with a base cost of 4 or more » → famille visée. */
function parseGroupTarget(raw: string): GroupTarget | null {
  let d = raw.trim().replace(/^(?:all of |all )?(?:your )?/i, '');
  if (/^this (?:Character|Leader)$/i.test(d)) return { self: true };
  const t: GroupTarget = {};
  const take = (re: RegExp, use: (m: RegExpExecArray) => void) => {
    const m = re.exec(d);
    if (!m) return;
    use(m);
    d = d.replace(m[0], ' ');
  };
  take(/\bwith (\d+) or more DON!! cards given/i, (m) => (t.minDon = +m[1]));
  take(/\bwith both the \{([^}]+)\} and \{([^}]+)\} types/i, (m) => (t.types = [m[1], m[2]]));
  take(/\bwith a type including "([^"]+)"/i, (m) => (t.types = [m[1].replace(/Piratess$/, 'Pirates')]));
  take(/(?:\{([^}]+)\}|"([^"]+)") or (?:\{([^}]+)\}|"([^"]+)") type/i, (m) => (t.anyTypes = [m[1] ?? m[2], m[3] ?? m[4]]));
  take(/(?:\{([^}]+)\}|"([^"]+)") type/i, (m) => (t.types = [m[1] ?? m[2]]));
  take(/\bwith a (base )?cost of (\d+)( or (less|more))?/i, (m) => {
    if (m[1]) t.baseCost = true;
    if (!m[3]) t.exactCost = +m[2];
    else if (/less/i.test(m[4])) t.maxCost = +m[2];
    else t.minCost = +m[2];
  });
  take(/\bwith (?:a base power of (\d+)|(\d+) base power)(?: or (less|more))?/i, (m) => {
    t.basePower = { value: +(m[1] ?? m[2]), ...(m[3] ? { how: m[3].toLowerCase() as 'less' | 'more' } : {}) };
  });
  take(COLORS, (m) => (t.color = m[1][0].toUpperCase() + m[1].slice(1).toLowerCase()));
  take(/\bactive\b/i, () => (t.active = true));
  const names = [...d.matchAll(/\[([^\]]+)\]/g)].map((m) => m[1]);
  if (names.length) t.names = names;
  d = d.replace(/\[[^\]]+\]/g, ' ');
  if (/\bLeaders?\b/i.test(d)) t.leader = true;
  if (/\bCharacters?\b/i.test(d)) t.characters = true;
  if (/\bcards\b/i.test(d) || (names.length && !t.leader && !t.characters)) t.leader = t.characters = true;
  // Un mot non compris (autre restriction) : le passif n'est pas appliqué.
  const rest = d.replace(/\b(Leaders?|Characters?|cards|and|or|of|your|all|type)\b/gi, '').replace(/[\s,]+/g, '');
  return !rest && (t.leader || t.characters) ? t : null;
}

/**
 * « Apply each of the following effects based on … : • If …, … » (OP15-092, OP18-004) : chaque palier
 * devient une capacité avec sa propre condition.
 */
function expandTiers(text: string): string {
  if (!/Apply each of the following effects based on/i.test(text)) return text;
  return text
    .replace(/Apply each of the following effects based on [^:]*:/i, '')
    .split(/\s*•\s*/)
    .map((tier) => {
      const m = /^If (?:there are|you have) (\d+) or more cards, (.*)$/i.exec(tier.trim());
      const power = /^If it has (\d+) power or more, (.*)$/i.exec(tier.trim());
      if (power) return `If this Character has ${power[1]} power or more, ${power[2]}`;
      if (!m) return tier;
      const when = `If you have ${m[1]} or more cards in your trash, `;
      const body = m[2].replace(/\.$/, '');
      const during = /^during your opponent's turn, (.*)$/i.exec(body);
      if (during) return `[Opponent's Turn] ${when}${during[1]}.`;
      const both = /^(this Character's base power becomes \d+) and it gains (\+\d+ cost)$/i.exec(body);
      return both ? `${when}${both[1]}. ${when}this Character gains ${both[2]}.` : `${when}${body}.`;
    })
    .join('\n');
}

/** Passifs de groupe, puissance de base remplacée et malus sur la carte elle-même. */
function parseGroup(sentence: string, base_: Omit<Passive, 'power' | 'keywords' | 'condition' | 'aura'>): Passive | null {
  let s = sentence.trim().replace(/\.$/, '').replace(/^\[(?=This )/, '').replace(/\bthis Characters\b/gi, 'this Character');
  if (/during this|until the|this turn|for every|opponent's Characters|^(?:When|At the)\b/i.test(s)) return null;
  let condition: string | undefined;
  const lead = /^If (.+?),? ((?:this|all|your|give|the base)\b[^,]*)$/i.exec(s);
  if (lead) {
    condition = lead[1];
    s = lead[2];
  }
  const made = (power: number, keywords: PassiveKeyword[], group?: Passive['group']): Passive => ({ ...base_, condition, power, keywords, ...(group ? { group } : {}) });
  const kw = (text: string) => [...text.matchAll(/\{\{(Rush: Character|Rush|Blocker|Double Attack|Banish|Unblockable)\}\}/g)].map((m) => m[1] as PassiveKeyword);
  // « Give this Leader −2000 power » : malus permanent sur la carte.
  const self = /^give this (?:Character|Leader) ([+−–-]\d+) power$/i.exec(s);
  if (self) return made(Number(self[1].replace(/[−–]/, '-')), []);
  const selfGain = /^this (?:Character|Leader) gains (.+)$/i.exec(s);
  if (selfGain) {
    const power = /\+(\d+) power/i.exec(selfGain[1]);
    return power || kw(selfGain[1]).length ? made(power ? +power[1] : 0, kw(selfGain[1])) : null;
  }
  const group = (desc: string): GroupTarget[] | null => {
    // « your [X] and all your Characters … », « your [Ohm] cards and this Character » : deux familles.
    const parts = desc.split(/ and (?=all |your |this Character)/i).map(parseGroupTarget);
    return parts.every(Boolean) ? (parts as GroupTarget[]) : null;
  };
  // « This Character's base power becomes the same as your Leader's base power » (OP14-053).
  if (/^this Character's base power becomes the same as your Leader's base power$/i.test(s)) {
    return made(0, [], { targets: [{ self: true }], excludeSelf: false, leaderBase: true });
  }
  // Puissance de base remplacée.
  const setBase =
    /^The base power of (.+?) becomes (\d+)$/i.exec(s) ??
    /^(.+?)(?:'s?|') base power becomes? (\d+)$/i.exec(s) ??
    /^(.+?) base power becomes? (\d+)$/i.exec(s);
  if (setBase) {
    const desc = setBase[1].replace(/(?:'s|') base power and /i, ' and ').replace(/(?:'s|')$/, '');
    const targets = group(desc);
    return targets ? made(0, [], { targets, excludeSelf: false, setBase: +setBase[2] }) : null;
  }
  const gain = /^((?:all|your)\b.+?) gains? ((?:\{\{[^}]+\}\}(?: and )?)?(?:\+\d+ power)?)$/i.exec(s);
  if (!gain || !gain[2]) return null;
  const excludeSelf = /other than this Character/i.test(gain[1]);
  const targets = group(gain[1].replace(/ other than this Character/i, ''));
  if (!targets) return null;
  const power = /\+(\d+) power/i.exec(gain[2]);
  return made(power ? +power[1] : 0, kw(gain[2]), { targets, excludeSelf });
}

const cache = new Map<string, Passive[]>();

export function parsePassives(cardId: string): Passive[] {
  const hit = cache.get(cardId);
  if (hit) return hit;
  const text = normalizeKeywords(getCard(cardId)?.text ?? '')
    // Textes de rappel retirés, mais pas un attribut écrit « (Slash) attribute ».
    .replace(/\s*\([^)]*\)(?! attribute)/g, '')
    // « gains [Rush] » : mot-clé obtenu, pas un marqueur de capacité → {{Rush}}.
    .replace(/\b(gains?|and) \[(Rush: Character|Rush|Blocker|Double Attack|Banish|Unblockable)\]/g, '$1 {{$2}}')
    // « with a [Trigger] » au milieu d'une phrase : une description de carte, pas une capacité [Trigger].
    .replace(/\b(a|an|with|without|no|the) \[Trigger\]/gi, '$1 {{Trigger}}');
  const tiers = expandTiers(text).replace(
    /If ([^,]+), (this Character gains \+\d+ power), and (all of your [^.]*? gain \+\d+ cost)/gi,
    'If $1, $2. If $1, $3',
  );
  const out: Passive[] = [];
  for (const { markers, body } of abilities(tiers)) {
    if (!body) continue;
    if (markers.some((m) => !/^(Your Turn|Opponent's Turn|DON!! x\d+)$/i.test(m) && !KEYWORD_MARKERS.has(m))) continue;
    if (markers.some((m) => KEYWORD_MARKERS.has(m))) continue; // Texte de rappel d'un mot-clé.
    const don = markers.map((m) => /^DON!! x(\d+)$/i.exec(m)).find(Boolean);
    const base = {
      yourTurn: markers.includes('Your Turn') || undefined,
      opponentsTurn: markers.includes("Opponent's Turn") || undefined,
      don: don ? Number(don[1]) : undefined,
    };
    // « This Character gains +12 cost, and if it is your opponent's turn, this Character gains +3000 power »
    // (OP17-119) : deux passifs, le second seulement pendant le tour adverse.
    const split = body.replace(/,? and if it is your opponent's turn, (this Character )/gi, '. \u0001$1');
    for (const sentence of split.split(/\.\s+/)) {
      const oppTurn = sentence.startsWith('\u0001');
      const text_ = oppTurn ? sentence.slice(1) : sentence;
      const owner = oppTurn ? { ...base, opponentsTurn: true } : base;
      const p = parseSentence(text_, owner) ?? parseGroup(text_, owner);
      if (p) out.push(p);
    }
  }
  cache.set(cardId, out);
  return out;
}

// ---------- Conditions ----------

const opp = (p: PlayerId): PlayerId => (p === 'p1' ? 'p2' : 'p1');

function compare(value: number, n: number, how: string | undefined): boolean {
  if (!how) return value === n;
  return /less|fewer/i.test(how) ? value <= n : value >= n;
}

function donOnField(state: GameState, player: PlayerId): number {
  const z = state.players[player].zones;
  return z.cost.length + [...z.leader, ...z.characters].reduce((n, u) => n + (state.cards[u]?.attachedDon.length ?? 0), 0);
}

function leaderData(state: GameState, player: PlayerId) {
  return getCard(state.cards[state.players[player].zones.leader[0]]?.cardId ?? '');
}

/** Évalue une condition simple ; null si elle n'est pas comprise. */
function evalOne(cond: string, state: GameState, card: CardInstance): boolean | null {
  const me = card.owner;
  const z = state.players[me].zones;
  const oz = state.players[opp(me)].zones;
  const c = cond.trim().replace(/^the /i, '');
  let m: RegExpExecArray | null;
  if ((m = /^you have (\d+)(?: or (less|fewer|more))? DON!! cards on your field$/i.exec(c))) return compare(donOnField(state, me), +m[1], m[2]);
  if ((m = /^you have (\d+) or (less|fewer|more) rested DON!! cards$/i.exec(c)))
    return compare(z.cost.filter((u) => state.cards[u].rested).length, +m[1], m[2]);
  if ((m = /^you have a total of (\d+) or (less|more) given DON!! cards$/i.exec(c)))
    return compare(donOnField(state, me) - z.cost.length, +m[1], m[2]);
  if ((m = /^you have (\d+) or (less|fewer|more) Life cards$/i.exec(c))) return compare(z.life.length, +m[1], m[2]);
  if ((m = /^your opponent has (\d+) or (less|fewer|more) Life cards$/i.exec(c))) return compare(oz.life.length, +m[1], m[2]);
  if (/^you have less Life cards than your opponent$/i.test(c)) return z.life.length < oz.life.length;
  if (/^you have more Life cards than your opponent$/i.test(c)) return z.life.length > oz.life.length;
  if ((m = /^you have (\d+) or (less|fewer|more) cards in your (hand|deck|trash)$/i.exec(c)))
    return compare(z[m[3].toLowerCase() as 'hand' | 'deck' | 'trash'].length, +m[1], m[2]);
  if ((m = /^your opponent has (\d+) or (less|fewer|more) cards in their hand$/i.exec(c))) return compare(oz.hand.length, +m[1], m[2]);
  if ((m = /^you have (\d+) or more Events in your trash$/i.exec(c)))
    return z.trash.filter((u) => getCard(state.cards[u].cardId)?.category === 'event').length >= +m[1];
  if ((m = /^your Leader has the (?:\{([^}]+)\}|\[([^\]]+)\]|"([^"]+)") type$/i.exec(c)))
    return (leaderData(state, me)?.subTypes ?? '').toLowerCase().includes((m[1] ?? m[2] ?? m[3]).toLowerCase());
  // « your Leader is [Enel] », « your Leader is [Nami] or [Usopp] ».
  if (/^your Leader is \[[^\]]+\](?:,? (?:or )?\[[^\]]+\])*$/i.test(c)) {
    const leader = leaderData(state, me)?.name ?? '';
    const data = leaderData(state, me);
    return !!leader && [...c.matchAll(/\[([^\]]+)\]/g)].some((x) => !!data && cardNamed(data, x[1]));
  }
  if ((m = /^your opponent has (\d+) or more rested Characters$/i.exec(c)))
    return oz.characters.filter((u) => state.cards[u].rested).length >= +m[1];
  // « If you only have Characters without a Counter » (OP17-118) : faux sans aucun Personnage (il en faut au moins 1).
  if (/^you only have Characters without a Counter$/i.test(c))
    return z.characters.length >= 1 && z.characters.every((u) => !getCard(state.cards[u].cardId)?.counter);
  if ((m = /^you have (\d+) or more Characters$/i.exec(c))) return z.characters.length >= +m[1];
  // « you have 5 {Impel Down} type Characters with different card names » (OP16-038).
  if ((m = /^you have (\d+) \{([^}]+)\} type Characters with different card names$/i.exec(c))) {
    const datas = z.characters.map((u) => getCard(state.cards[u].cardId));
    return new Set(datas.filter((d) => d?.subTypes.toLowerCase().includes(m![2].toLowerCase())).map((d) => d!.name)).size >= +m[1];
  }
  if ((m = /^you have (\d+) or more rested Characters$/i.exec(c))) return z.characters.filter((u) => state.cards[u].rested).length >= +m[1];
  if ((m = /^you have a Character with a cost of (\d+) or more$/i.exec(c)))
    return z.characters.some((u) => currentCost(state, state.cards[u]) >= +m![1]);
  // « If you have a [Camie] Character », « a [Kung Fu Jugon] other than this Character ».
  // « If you have [Usopp] » (sans article) aussi.
  if ((m = /^you have (?:an? )?\[([^\]]+)\](?: Character)?(?: on your field)?( other than this Character)?$/i.exec(c))) {
    const name = m[1];
    const pool = / Character\b(?!s? on)/i.test(c.replace(/other than this Character/i, '')) ? z.characters : [...z.characters, ...z.stage];
    return pool.some((u) => {
      const other = getCard(state.cards[u].cardId);
      return u !== card.uid && !!other && cardNamed(other, name);
    });
  }
  if ((m = /^your Leader's type includes "([^"]+)"$/i.exec(c)))
    return (leaderData(state, me)?.subTypes ?? '').toLowerCase().includes(m[1].toLowerCase());
  // « If your opponent's Character has been K.O.'d during this turn » (OP16-100).
  if (/^your opponent's Character has been K\.O\.'d during this turn$/i.test(c))
    return state.players[me === 'p1' ? 'p2' : 'p1'].characterKoTurn === state.turn.number;
  if (/^this Character is rested$/i.test(c)) return card.rested;
  if (/^this Character is active$/i.test(c)) return !card.rested;
  if ((m = /^there is a Character with a cost of (\d+)( or more)?$/i.exec(c))) {
    const n = +m[1];
    return [...z.characters, ...oz.characters].some((u) => {
      const cost = currentCost(state, state.cards[u]);
      return m![2] ? cost >= n : cost === n;
    });
  }
  if ((m = /^your opponent has a Character with a cost of (\d+)( or more)?$/i.exec(c))) {
    const n = +m[1];
    return oz.characters.some((u) => {
      const cost = currentCost(state, state.cards[u]);
      return m![2] ? cost >= n : cost === n;
    });
  }
  if ((m = /^this Character has (\d+) power or more$/i.exec(c))) {
    const base = getCard(card.cardId)?.power ?? 0;
    const don = state.turn.activePlayer === me ? card.attachedDon.length * 1000 : 0;
    const timed = card.powerMods?.reduce((s, x) => s + x.amount, 0) ?? 0;
    return base + don + card.powerModifier + timed >= +m[1];
  }
  // Lecture générique (quantités comparées, « you have N or more … », Leader…).
  return evalGeneric(cond, state, card);
}

function evalCondition(cond: string | undefined, state: GameState, card: CardInstance): boolean {
  return checkCondition(cond, state, card) === true;
}

/**
 * Condition « If … » d'un effet, vue depuis la carte `card` : vraie, fausse, ou null si elle n'est
 * pas comprise (le joueur la vérifie lui-même).
 */
export function checkCondition(cond: string | undefined, state: GameState, card: CardInstance): boolean | null {
  if (!cond) return true;
  // « A and B » / « A or B » : chaque partie est lue seule si l'ensemble n'est pas compris.
  const text = normalizeCond(cond);
  return wholeCondition(text, state, card) ?? combineCondition(text, (part) => evalOne(part, state, card));
}

function active(p: Passive, state: GameState, source: CardInstance): boolean {
  const ownersTurn = state.turn.activePlayer === source.owner;
  if (p.yourTurn && !ownersTurn) return false;
  if (p.opponentsTurn && ownersTurn) return false;
  if (p.don !== undefined && source.attachedDon.length < p.don) return false;
  return evalCondition(p.condition, state, source);
}

function onField(state: GameState, card: CardInstance): boolean {
  const z = state.players[card.owner].zones;
  return z.leader.includes(card.uid) || z.characters.includes(card.uid) || z.stage.includes(card.uid);
}

/**
 * La carte (un Personnage en jeu) est-elle protégée par une immunité passive, la sienne ou l'aura
 * d'une carte de son camp ? `attacker` : l'attaquant (K.O. en combat) ; `by` : le joueur dont
 * l'effet la vise. `removeEffect` couvre aussi un K.O. par effet.
 */
export function passiveImmune(
  state: GameState,
  card: CardInstance,
  kind: ImmunityKind,
  /** `display` : pour un badge, l'immunité compte même si elle ne vise qu'un attaquant ou une source précis. */
  ctx: { attacker?: CardInstance; by?: PlayerId; source?: CardInstance; display?: boolean } = {},
): ImmunityHit | null {
  if (!state.settings?.assisted) return null;
  const z = state.players[card.owner].zones;
  if (!z.characters.includes(card.uid)) return null;
  // « All of your opponent's Characters cannot be removed from the field by your effects » (OP14-079).
  if ((kind === 'removeEffect' || kind === 'koEffect') && ctx.by && ctx.by !== card.owner) {
    if (fieldRule(state, ctx.by, /All of your opponent's Characters cannot be removed from the field by your effects/i)) return { oncePerTurn: false };
  }
  const data = withGained(getCard(card.cardId), card);
  const fits = (im: Immunity) => {
    if (im.kind !== kind && !(kind === 'koEffect' && im.kind === 'removeEffect')) return false;
    if (im.opponentOnly && ctx.by === card.owner) return false;
    if (im.oncePerTurn && card.usedOnce?.[ONCE_KEY] === state.turn.number) return false;
    // Effet d'une carte précise (« effects of Characters without the <Special> attribute ») :
    // source inconnue (action manuelle) → pas d'immunité, sauf pour l'affichage.
    if (im.source && !ctx.display) {
      const s = ctx.source;
      if (!s) return false;
      const sData = withGained(getCard(s.cardId), s);
      const isLeader = state.players[s.owner].zones.leader.includes(s.uid);
      const isCharacter = !isLeader && sData?.category === 'character';
      if (im.source.characters && !isCharacter) return false;
      if (im.source.leaderOrCharacter && !isLeader && !isCharacter) return false;
      if (im.source.attribute) {
        const has = (sData?.attribute ?? '').toLowerCase().includes(im.source.attribute.toLowerCase());
        if (has === !!im.source.without) return false;
      }
      if (im.source.maxBasePower !== undefined && (sData?.power ?? 0) > im.source.maxBasePower) return false;
    }
    if (im.attacker && !ctx.display) {
      const a = ctx.attacker;
      if (!a) return false;
      const isLeader = state.players[a.owner].zones.leader.includes(a.uid);
      if (im.attacker.leaders && !isLeader) return false;
      if (im.attacker.characters && isLeader) return false;
      if (im.attacker.attribute) {
        const has = (withGained(getCard(a.cardId), a)?.attribute ?? '').toLowerCase().includes(im.attacker.attribute.toLowerCase());
        if (has === !!im.attacker.without) return false;
      }
    }
    return true;
  };
  for (const uid of [...z.leader, ...z.characters, ...z.stage]) {
    const source = state.cards[uid];
    if (!source || source.statuses?.includes('negated')) continue;
    for (const p of parsePassives(source.cardId)) {
      for (const im of p.immunities ?? []) {
        if (im.target) {
          if (!matchesFilter(data, im.target.filter) || (im.target.active && card.rested)) continue;
        } else if (uid !== card.uid) continue;
        if (fits(im) && active(p, state, source)) return { oncePerTurn: !!im.oncePerTurn };
      }
    }
  }
  return null;
}

/** Clé de `usedOnce` pour « Once per turn, this Character cannot be K.O.'d … ». */
/** Une carte en jeu de `player` porte-t-elle cette règle permanente (effets non annulés) ? */
export function fieldRule(state: GameState, player: PlayerId, rule: RegExp): CardInstance | undefined {
  const z = state.players[player].zones;
  return [...z.leader, ...z.characters, ...z.stage]
    .map((u) => state.cards[u])
    .find((c) => !!c && !c.statuses?.includes('negated') && rule.test(getCard(c.cardId)?.text ?? ''));
}

export const ONCE_KEY = 'Immunity';

export interface ImmunityHit {
  /** L'immunité ne sert qu'une fois par tour : à marquer dans `usedOnce[ONCE_KEY]` quand elle a servi. */
  oncePerTurn: boolean;
}

/** Bonus passifs actuels d'une carte en jeu : les siens et ceux des auras de son camp. */
export function passiveEffects(state: GameState, card: CardInstance): { power: number; keywords: PassiveKeyword[] } {
  const result = { power: 0, keywords: [] as PassiveKeyword[] };
  if (!onField(state, card)) return result;
  // Effet annulé : ni ses passifs, ni ses auras ne comptent.
  const negated = (c: CardInstance) => !!c.statuses?.includes('negated');
  for (const p of negated(card) ? [] : parsePassives(card.cardId)) {
    if (p.aura || p.group || p.handCounter || p.costAura || p.opponentAura || p.keywordAura || !active(p, state, card)) continue;
    if (p.perCount) {
      // Décompte non compris : pas de bonus (le joueur peut poser un jeton à la main).
      const n =
        p.perCount.thing === DIFFERENT_NAMES
          ? new Set(state.players[card.owner].zones.characters.map((u) => getCard(state.cards[u].cardId)?.name)).size
          : countThing(p.perCount.thing, card.owner, state, card) ?? 0;
      result.power += p.power * Math.floor(n / p.perCount.every);
      result.keywords.push(...p.keywords);
      continue;
    }
    result.power += p.power;
    result.keywords.push(...p.keywords);
  }
  // Passifs de groupe des cartes de son camp (Leader et Personnages visés).
  const z = state.players[card.owner].zones;
  const isLeader = z.leader.includes(card.uid);
  if (isLeader || z.characters.includes(card.uid)) {
    // « base power becomes X » : une seule valeur (la plus haute) remplace la puissance imprimée.
    let newBase: number | undefined;
    for (const uid of [...z.leader, ...z.characters, ...z.stage]) {
      const source = state.cards[uid];
      if (!source || negated(source)) continue;
      for (const p of parsePassives(source.cardId)) {
        const g = p.group;
        if (!g || (g.excludeSelf && uid === card.uid)) continue;
        if (!g.targets.some((t) => inGroup(state, card, t, uid === card.uid, isLeader)) || !active(p, state, source)) continue;
        result.power += p.power;
        result.keywords.push(...p.keywords);
        const value = g.leaderBase ? leaderData(state, card.owner)?.power : g.setBase;
        if (value !== undefined) newBase = Math.max(newBase ?? 0, value);
      }
    }
    if (newBase !== undefined) result.power += newBase - (getCard(card.cardId)?.power ?? 0);
  }
  // Auras des autres cartes de son camp, sur les Personnages.
  if (z.characters.includes(card.uid)) {
    const data = withGained(getCard(card.cardId), card);
    for (const uid of [...z.leader, ...z.characters, ...z.stage]) {
      const source = state.cards[uid];
      if (!source || negated(source)) continue;
      for (const p of parsePassives(source.cardId)) {
        if (p.keywordAura) {
          if (matchesFilter(data, p.keywordAura.filter) && active(p, state, source)) result.keywords.push(...p.keywordAura.keywords);
          continue;
        }
        if (!p.aura || (p.aura.excludeSelf && uid === card.uid)) continue;
        if (p.aura.type && !(data?.subTypes ?? '').toLowerCase().includes(p.aura.type.toLowerCase())) continue;
        if (p.aura.color && !(data?.colors ?? []).includes(p.aura.color)) continue;
        if (p.aura.trigger && !/\[Trigger\]/.test(data?.text ?? '')) continue;
        if (p.aura.basePower !== undefined && data?.power !== p.aura.basePower) continue;
        if (!active(p, state, source)) continue;
        // « … base power becomes 8000 » : l'écart avec la puissance de base est ajouté.
        result.power += p.aura.setBase !== undefined ? p.aura.setBase - (data?.power ?? 0) : p.power;
      }
    }
    // « Give all of your opponent's Characters −1000 power » : auras du camp adverse.
    for (const p of opponentAuras(state, card)) result.power += p.power;
  }
  return result;
}

/** La carte fait-elle partie de cette famille ? `isSource` : c'est la carte qui porte l'effet. */
function inGroup(state: GameState, card: CardInstance, t: GroupTarget, isSource: boolean, isLeader: boolean): boolean {
  if (t.self) return isSource;
  if (isLeader ? !t.leader : !t.characters) return false;
  const data = getCard(card.cardId);
  if (!data) return false;
  if (t.names && !t.names.some((n) => cardNamed(data, n))) return false;
  if (t.types && !t.types.every((x) => data.subTypes.toLowerCase().includes(x.toLowerCase()))) return false;
  if (t.anyTypes && !t.anyTypes.some((x) => data.subTypes.toLowerCase().includes(x.toLowerCase()))) return false;
  if (t.color && !data.colors.includes(t.color)) return false;
  if (t.minCost !== undefined || t.maxCost !== undefined || t.exactCost !== undefined) {
    const cost = t.baseCost ? data.cost ?? 0 : currentCost(state, card);
    if ((t.minCost !== undefined && cost < t.minCost) || (t.maxCost !== undefined && cost > t.maxCost)) return false;
    if (t.exactCost !== undefined && cost !== t.exactCost) return false;
  }
  if (t.basePower) {
    const power = data.power ?? 0;
    const { value, how } = t.basePower;
    if (how === 'less' ? power > value : how === 'more' ? power < value : power !== value) return false;
  }
  if (t.active && card.rested) return false;
  return t.minDon === undefined || card.attachedDon.length >= t.minDon;
}

/** Restriction ou permission d'attaque permanente de la carte (« This Leader cannot attack »). */
export function passiveAttack(state: GameState, card: CardInstance, kind: 'no' | 'active'): boolean {
  if (!state.settings?.assisted || !onField(state, card)) return false;
  const own =
    !card.statuses?.includes('negated') &&
    parsePassives(card.cardId).some(
      // « … unless X » : la restriction tombe si X est vrai ; une condition non comprise ne bloque pas.
      (p) => p.attack === kind && active(p, state, card) && (!p.unless || checkCondition(p.unless, state, card) === false),
    );
  if (own || kind !== 'no') return own;
  // « All Characters with a cost of 3 or 4 cannot attack » (P-084), venu de n'importe quel camp.
  if (!state.players[card.owner].zones.characters.includes(card.uid)) return false;
  const cost = currentCost(state, card);
  for (const pid of ['p1', 'p2'] as PlayerId[]) {
    const z = state.players[pid].zones;
    for (const uid of [...z.leader, ...z.characters, ...z.stage]) {
      const source = state.cards[uid];
      if (!source || source.statuses?.includes('negated')) continue;
      for (const p of parsePassives(source.cardId)) {
        if (p.globalNoAttack?.costs.includes(cost) && active(p, state, source)) return true;
      }
    }
  }
  return false;
}

/** Auras adverses actives qui visent ce Personnage (« Give all of your opponent's Characters … »). */
function opponentAuras(state: GameState, card: CardInstance): NonNullable<Passive['opponentAura']>[] {
  const data = withGained(getCard(card.cardId), card);
  const oz = state.players[opp(card.owner)].zones;
  const out: NonNullable<Passive['opponentAura']>[] = [];
  for (const uid of [...oz.leader, ...oz.characters, ...oz.stage]) {
    const source = state.cards[uid];
    if (!source || source.statuses?.includes('negated')) continue;
    for (const p of parsePassives(source.cardId)) {
      if (p.opponentAura && matchesFilter(data, p.opponentAura.filter) && active(p, state, source)) out.push(p.opponentAura);
    }
  }
  return out;
}

/**
 * Coût ajouté par les effets permanents à un Personnage en jeu : le sien (« This Character gains +12 cost »,
 * « … −2 cost for every 5 cards in your trash »), les auras de son camp et celles du camp adverse.
 */
export function passiveCost(state: GameState, card: CardInstance): number {
  if (!state.settings?.assisted) return 0;
  const z = state.players[card.owner].zones;
  if (!z.characters.includes(card.uid)) return 0;
  // Une condition peut compter des coûts (« If you have a Character with a cost of 6 or more ») : pas de
  // boucle si elle relit le coût de cette même carte.
  if (costInProgress.has(card.uid)) return 0;
  costInProgress.add(card.uid);
  try {
    return passiveCostOf(state, card, z);
  } finally {
    costInProgress.delete(card.uid);
  }
}

const costInProgress = new Set<string>();

function passiveCostOf(state: GameState, card: CardInstance, z: GameState['players'][PlayerId]['zones']): number {
  const data = withGained(getCard(card.cardId), card);
  let total = 0;
  if (!card.statuses?.includes('negated')) {
    for (const p of parsePassives(card.cardId)) {
      if (!p.cost || !active(p, state, card)) continue;
      const times = p.perCount ? Math.floor((countThing(p.perCount.thing, card.owner, state, card) ?? 0) / p.perCount.every) : 1;
      total += p.cost * times;
    }
  }
  for (const uid of [...z.leader, ...z.characters, ...z.stage]) {
    const source = state.cards[uid];
    if (!source || source.statuses?.includes('negated')) continue;
    for (const p of parsePassives(source.cardId)) {
      if (!p.costAura || (p.costAura.excludeSelf && uid === card.uid)) continue;
      if (matchesFilter(data, p.costAura.filter) && active(p, state, source)) total += p.costAura.amount;
    }
  }
  for (const a of opponentAuras(state, card)) total += a.cost;
  return total;
}

/**
 * Cibles d'attaque imposées par un passif du défenseur : « If your Leader's type includes "Rocks Pirates"
 * and this Character is rested, your opponent cannot attack any card other than the Character [Captain John] »
 * (OP17-044). Renvoie les cartes que l'attaquant peut encore viser, ou null si rien n'est imposé.
 */
export function forcedAttackTargets(state: GameState, defender: PlayerId): string[] | null {
  const z = state.players[defender].zones;
  let allowed: string[] | null = null;
  for (const uid of [...z.leader, ...z.characters, ...z.stage]) {
    const source = state.cards[uid];
    if (!source || source.statuses?.includes('negated')) continue;
    const text = (getCard(source.cardId)?.text ?? '').replace(/\s*\([^)]*\)/g, '');
    const re = /(?:^|[.\]\n]\s*)(?:\[(Your Turn|Opponent's Turn)\]\s*)?(?:If ([^,]+), )?your opponent cannot attack any card other than (?:the Characters? )?\[([^\]]+)\]/gi;
    for (const m of text.matchAll(re)) {
      const ownersTurn = state.turn.activePlayer === defender;
      if ((m[1] === 'Your Turn' && !ownersTurn) || (m[1] === "Opponent's Turn" && ownersTurn)) continue;
      const before = text.slice(0, (m.index ?? 0) + m[0].search(/If |your opponent/i));
      const don = /\[DON!! ?x(\d+)\]\s*(?:\[[^\]]+\]\s*)*$/i.exec(before)?.[1];
      if (source.attachedDon.length < Number(don ?? 0)) continue;
      if (checkCondition(m[2], state, source) !== true) continue;
      const named = z.characters.filter((u) => {
        const data = getCard(state.cards[u].cardId);
        return !!data && cardNamed(data, m[3]);
      });
      allowed = allowed ? allowed.filter((u) => named.includes(u)) : named;
    }
  }
  return allowed;
}

/**
 * Bonus de Contre d'une carte en main : le sien et ceux des cartes en jeu de son propriétaire. Chaque
 * effet donne « un Contre +N » : le plus élevé s'applique, ils ne s'additionnent pas.
 */
export function handCounterBonus(state: GameState, card: CardInstance): number {
  const z = state.players[card.owner].zones;
  if (!z.hand.includes(card.uid)) return 0;
  const data = getCard(card.cardId);
  let bonus = 0;
  for (const uid of [card.uid, ...z.leader, ...z.characters, ...z.stage]) {
    const source = state.cards[uid];
    if (!source || source.statuses?.includes('negated')) continue;
    for (const p of parsePassives(source.cardId)) {
      const h = p.handCounter;
      // La carte en main n'apporte que son propre effet, les cartes en jeu que les autres.
      if (!h || !!h.self !== (uid === card.uid)) continue;
      if ((h.category && data?.category !== h.category) || (h.noCounter && data?.counter)) continue;
      if (h.type && !(data?.subTypes ?? '').toLowerCase().includes(h.type.toLowerCase())) continue;
      if (h.power !== undefined && data?.power !== h.power) continue;
      // « The counter … becomes +2000 » : l'écart avec le Contre imprimé.
      if (active(p, state, source)) bonus = Math.max(bonus, h.set ? h.amount - (data?.counter ?? 0) : h.amount);
    }
  }
  return bonus;
}
