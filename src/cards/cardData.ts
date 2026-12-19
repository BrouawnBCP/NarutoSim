// Base de cartes One Piece : chargée depuis optcgapi.com (même source d'images que card-scanner),
// complétée par optcgjson (github.com/hugoprudente/optcgjson, données de la liste officielle Bandai)
// pour les extensions qu'optcgapi n'a pas encore (ex. OP18 à sa sortie).
//
// Les textes et visuels appartiennent à Bandai : ils ne sont PAS stockés dans ce dépôt.
// Le navigateur les télécharge (optcgapi autorise les requêtes cross-origin), puis garde une
// version compacte en cache local pour les visites suivantes. Exception : localCards.ts, quelques
// decks tout juste sortis que ces sources n'ont pas encore (à retirer dès qu'elles les ont).

import { LOCAL_CARD_ROWS } from './localCards';

export type CardCategory = 'leader' | 'character' | 'event' | 'stage';

export interface CardData {
  id: string;
  name: string;
  category: CardCategory;
  colors: string[];
  cost?: number;
  power?: number;
  counter?: number;
  /** Vie, pour un Leader. */
  life?: number;
  text: string;
  subTypes: string;
  attribute: string;
  /** Identifiant de l'image chez optcgapi (ex. "OP01-001"). */
  imageId: string;
  /** Adresse complète de l'image, quand elle ne vient pas d'optcgapi (cartes complétées). */
  imageUrl?: string;
  /** Illustrations disponibles pour ce code (base en premier) ; absent s'il n'y en a qu'une. */
  arts?: CardArt[];
}

/** Une illustration d'une carte : base, Parallel, Alternate Art, Manga… */
export interface CardArt {
  imageId: string;
  label: string;
  /** Adresse complète de l'image, si elle ne vient pas d'optcgapi. */
  url?: string;
}

const API = 'https://optcgapi.com/api/';
const SOURCES = ['allSetCards/', 'allSTCards/'];
const IMAGE_BASE = 'https://optcgapi.com/media/static/Card_Images/';

// v4 : cartes complétées par optcgjson (nouvelles extensions), images chez Limitless TCG.
// v6 : fiches réparées (valeurs manquantes ou fausses chez optcgapi, 0 laissés vides par optcgjson).
const CACHE_KEY = 'opsimu.cards.v12';
const OLD_CACHE_KEYS = ['opsimu.cards.v1', 'opsimu.cards.v2', 'opsimu.cards.v3', 'opsimu.cards.v4', 'opsimu.cards.v5', 'opsimu.cards.v6', 'opsimu.cards.v7', 'opsimu.cards.v8', 'opsimu.cards.v9', 'opsimu.cards.v10', 'opsimu.cards.v11'];

/** Complément : fichiers JSON par extension, lisibles depuis le navigateur (GitHub autorise le CORS). */
const SUPPLEMENT_BASE = 'https://raw.githubusercontent.com/hugoprudente/optcgjson/main/output/';
const CACHE_MAX_AGE_MS = 7 * 24 * 3600 * 1000;

/** Fiche brute renvoyée par optcgapi (seuls les champs utilisés). */
interface RawCard {
  card_set_id: string | null;
  card_name: string;
  card_type: string;
  card_color: string | null;
  card_cost: string | null;
  card_power: string | null;
  counter_amount: number | null;
  life: string | null;
  card_text: string | null;
  sub_types: string | null;
  attribute: string | null;
  card_image_id: string | null;
}

interface CacheEntry {
  savedAt: number;
  cards: CardData[];
  /** Les variantes à image Limitless ont été vérifiées (celles sans image retirées). */
  verified?: boolean;
}

const cards = new Map<string, CardData>();

/**
 * Variantes dont l'image est confirmée. Les variantes venues du complément (images Limitless)
 * ne sont proposées qu'une fois vérifiées : environ 1 sur 4 n'a pas d'image affichable.
 */
const verifiedArts = new Set<string>();
let allArtsVerified = false;

/** Cette illustration peut-elle être proposée ? (image vérifiée, ou source fiable) */
export function isArtUsable(card: CardData, art: CardArt): boolean {
  return art.imageId === card.imageId || !art.url?.includes('limitlesstcg') || allArtsVerified || verifiedArts.has(art.imageId);
}

function toNumber(v: string | number | null | undefined): number | undefined {
  if (v === null || v === undefined || v === '' || v === '-') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

/** optcgapi écrit « NULL » (ou « - ») quand un champ est vide : on le traite comme absent. */
function cleanText(v: string | null | undefined): string {
  const text = (v ?? '').trim();
  return /^(null|none|-)$/i.test(text) ? '' : text;
}

/**
 * optcgapi perd les signes moins des textes : « DON!! −1: » devient « DON!! 1: », « give … Characters
 * −1000 power » devient « Characters 1000 power ». Un bonus s'écrit toujours avec « + » : un nombre
 * sans signe à ces endroits est donc un malus. Sans effet sur un texte déjà correct.
 */
export function repairSigns(text: string): string {
  return text
    // Aussi « DON!! 2, You may trash 1 card from your hand: » (OP09-078).
    // ST03-004 : « 4 or less than [Gecko Moria] » pour « other than ».
    .replace(/(?<=cost of \d+ or less) than (?=\[)/g, ' other than ')
    .replace(/DON!!\s*(\d+)(?=\s*[:(]|,\s*you may\b)/gi, 'DON!! −$1')
    .replace(/(?<=\b(?:Characters?|Leader|cards?|it|them|other) )(\d{3,5}) power(?! or (?:less|more))/g, '−$1 power')
    .replace(/(?<=\b(?:Characters?|cards?|it|them|hand) )(\d{1,2}) cost(?! or (?:less|more))/g, '−$1 cost')
    // Mot-clé collé à la phrase précédente (« … −3 cost.[Blocker] », ST33-004) : sur sa propre ligne.
    .replace(/\.(\[(?:Blocker|Rush|Double Attack|Banish|Unblockable)\])/g, '.\n$1');
}

/**
 * optcgapi écrit souvent les types entre crochets, comme les noms : « [Animal Kingdom Pirates] or [Big Mom
 * Pirates] type ». Dans une telle liste, ce qui n'est le nom d'aucune carte est un type : « {…} »
 * (« [Sanji] or [Big Mom Pirates] type » garde le nom).
 */
function braceTypes(text: string, names: Set<string>): string {
  return text.replace(/(?:(?:\[[^\]]+\]|\{[^}]+\})(?:,? (?:or|and) |, ))+\[[^\]]+\](?= types?\b)/g, (list) =>
    // Le dernier, collé à « type », en est toujours un (« Drum Kingdom » est aussi le nom d'un Terrain).
    list.replace(/\[([^\]]+)\]/g, (token, name: string, at: number) =>
      at + token.length < list.length && names.has(name.toLowerCase()) ? token : `{${name}}`,
    ),
  );
}

/** Mentions d'édition entre parenthèses : « (Parallel) », « (Alternate Art) », « (Pirate Foil) »… */
const VARIANT_MENTION =
  /\s*\(([^()]*(?:Parallel|Art|Manga|\bSPR?\b|Reprint|Gold|Foil|Topper|Poster|Heroine|Version|Edition|Rare|Promo)[^()]*)\)/gi;

function cleanName(name: string): string {
  return name
    .replace(/\s*\(\d{3}\)/g, '') // "Roronoa Zoro (001)"
    .replace(/\s*\((?:OP|ST|EB|PRB|P)\d*-\d+\)/gi, '') // "Enel (OP15-060)" : sinon [Enel] ne le reconnaît pas
    .replace(VARIANT_MENTION, '')
    .trim();
}

/** Nom d'une illustration, d'après les mentions du nom brut. */
function artLabel(rawName: string, imageId: string, id: string): string {
  if (imageId === id) return 'Illustration de base';
  const mentions = [...rawName.matchAll(VARIANT_MENTION)].map((m) => m[1].trim());
  const label = mentions.join(' · ').replace(/Alternate Art/i, 'Alternative');
  return label || `Variante ${imageId.slice(id.length).replace(/^_/, '')}`;
}

const CATEGORIES: Record<string, CardCategory> = {
  leader: 'leader',
  character: 'character',
  event: 'event',
  stage: 'stage',
};

function normalize(raw: RawCard): CardData | null {
  const id = raw.card_set_id?.trim().toUpperCase();
  const category = CATEGORIES[raw.card_type?.trim().toLowerCase() ?? ''];
  if (!id || !category) return null;
  return {
    id,
    name: cleanName(raw.card_name),
    category,
    colors: (raw.card_color ?? '').split(/[\s/]+/).filter(Boolean),
    cost: toNumber(raw.card_cost),
    power: toNumber(raw.card_power),
    counter: toNumber(raw.counter_amount),
    life: toNumber(raw.life),
    text: cleanText(raw.card_text),
    subTypes: cleanText(raw.sub_types),
    attribute: cleanText(raw.attribute),
    imageId: raw.card_image_id ?? id,
    arts: [{ imageId: raw.card_image_id ?? id, label: artLabel(raw.card_name, raw.card_image_id ?? id, id) }],
  };
}

/**
 * Une fiche par code ; la version normale (image = code) est préférée aux illustrations
 * alternatives, dont la liste est gardée dans `arts`.
 */
/** Cartes de localCards.ts, en fiches. */
function localCards(): CardData[] {
  return LOCAL_CARD_ROWS.map(([id, name, category, colors, cost, power, counter, life, attribute, subTypes, text]) => {
    const url = limitlessImageUrl(id);
    return {
      id, name, category, colors: colors.split('/'), cost: cost ?? undefined, power: power ?? undefined,
      counter: counter ?? undefined, life: life ?? undefined, attribute, subTypes, text,
      imageId: id, imageUrl: url, arts: [{ imageId: id, label: 'Illustration de base', url }],
    };
  });
}

function index(list: CardData[]): void {
  cards.clear();
  // Les cartes locales passent en dernier : une fiche des sources (même code) reste prioritaire.
  const known = new Set(list.map((c) => c.id));
  list = [...list, ...localCards().filter((c) => !known.has(c.id))];
  const artsById = new Map<string, Map<string, CardArt>>();
  for (const raw of list) {
    // Nettoie aussi les fiches venant d'un cache enregistré avant ce correctif.
    const c = {
      ...raw,
      text: fillAttributes(raw.id, repairSigns(cleanText(raw.text))),
      subTypes: cleanText(raw.subTypes),
      attribute: cleanText(raw.attribute),
      ...KNOWN_FIXES[raw.id],
    };
    const arts = artsById.get(c.id) ?? new Map<string, CardArt>();
    for (const art of c.arts ?? [{ imageId: c.imageId, label: c.imageId === c.id ? 'Illustration de base' : c.imageId }]) {
      if (!arts.has(art.imageId)) arts.set(art.imageId, art);
    }
    artsById.set(c.id, arts);
    const existing = cards.get(c.id);
    if (!existing || (existing.imageId !== c.id && c.imageId === c.id)) cards.set(c.id, c);
  }
  const names = new Set([...cards.values()].map((c) => c.name.toLowerCase()));
  for (const [id, card] of cards) {
    card.text = braceTypes(card.text, names);
    const arts = [...(artsById.get(id)?.values() ?? [])].sort(
      (a, b) => Number(b.imageId === card.imageId) - Number(a.imageId === card.imageId) || a.imageId.localeCompare(b.imageId),
    );
    cards.set(id, { ...card, arts: arts.length > 1 ? arts : undefined });
  }
}

function readCache(): CacheEntry | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    return raw ? (JSON.parse(raw) as CacheEntry) : null;
  } catch {
    return null;
  }
}

function writeCache(list: CardData[], verified = false, savedAt = Date.now()): void {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ savedAt, cards: list, verified } satisfies CacheEntry));
  } catch {
    // Stockage plein ou indisponible : on rechargera depuis l'API la prochaine fois.
  }
}

async function fetchAll(): Promise<CardData[]> {
  const responses = await Promise.all(
    SOURCES.map(async (path) => {
      const res = await fetch(API + path);
      if (!res.ok) throw new Error(`optcgapi ${path} : HTTP ${res.status}`);
      return (await res.json()) as RawCard[];
    }),
  );
  return responses.flat().map(normalize).filter((c): c is CardData => c !== null);
}

// ---------- Complément optcgjson (extensions récentes) ----------

interface SupplementCard {
  id: string;
  number: string;
  name: string;
  cardClass: string;
  cost: string | null;
  life: string | null;
  power: string | null;
  counter: string | null;
  color: string[] | null;
  feature: string[] | null;
  attribute: string[] | null;
  effect: string | null;
  trigger: string | null;
  imageUrl: string | null;
  isParallel?: boolean;
}

interface SupplementSet {
  code: string;
  baseSetSize?: number;
}

const SUPPLEMENT_CATEGORIES: Record<string, CardCategory> = {
  LEADER: 'leader',
  CHARACTER: 'character',
  EVENT: 'event',
  STAGE: 'stage',
};

function supplementLabel(c: SupplementCard): string {
  if (c.id === c.number) return 'Illustration de base';
  if (/_r\d+$/i.test(c.id)) return 'Réimpression';
  return c.isParallel ? 'Parallel' : `Variante ${c.id.slice(c.number.length).replace(/^_/, '')}`;
}

/** Image d'une carte chez Limitless TCG : …/one-piece/OP18/OP18-001_p1_EN.webp. */
function limitlessImageUrl(imageId: string): string {
  const set = imageId.split('-')[0];
  return `https://limitlesstcg.nyc3.digitaloceanspaces.com/one-piece/${set}/${imageId}_EN.webp`;
}

function normalizeSupplement(c: SupplementCard): CardData | null {
  const id = c.number?.trim().toUpperCase();
  const category = SUPPLEMENT_CATEGORIES[c.cardClass?.toUpperCase()];
  if (!id || !category || !c.id) return null;
  const effect = cleanText(c.effect);
  // Le Trigger est à part dans optcgjson : on le remet dans le texte, comme chez optcgapi.
  const trigger = cleanText(c.trigger);
  const text = [effect, trigger && !trigger.startsWith('[Trigger]') ? `[Trigger] ${trigger}` : trigger].filter(Boolean).join(' ');
  // Images : celles du site officiel (imageUrl) refusent d'être affichées sur un autre site
  // (Cross-Origin-Resource-Policy: same-site) ; on prend la copie de Limitless TCG, même nom de fichier.
  const url = limitlessImageUrl(c.id);
  return {
    id,
    name: cleanName(c.name),
    category,
    colors: c.color ?? [],
    // optcgjson laisse le champ vide quand la valeur vaut 0 (vérifié sur Limitless : OP18-005 à 0 de
    // puissance, Événements OP12-016… à 0 de coût).
    cost: toNumber(c.cost) ?? (category === 'leader' ? undefined : 0),
    power: toNumber(c.power) ?? (category === 'character' ? 0 : undefined),
    counter: toNumber(c.counter),
    life: toNumber(c.life),
    text,
    subTypes: (c.feature ?? []).join('/'),
    attribute: (c.attribute ?? []).join('/'),
    imageId: c.id,
    imageUrl: url,
    arts: [{ imageId: c.id, label: supplementLabel(c), url }],
  };
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} : HTTP ${res.status}`);
  return (await res.json()) as T;
}

/**
 * Noms d'attribut effacés par optcgapi dans le texte (« by  attribute cards », icône perdue), dans
 * l'ordre où ils manquent. Vérifiés sur Limitless TCG (28 et 30/11/2026). Appliqués aussi aux caches.
 */
const MISSING_ATTRIBUTES: Record<string, string[]> = {
  'OP08-114': ['Slash'],
  'ST32-004': ['Slash'],
  'ST32-001': ['Slash'],
};

function fillAttributes(id: string, text: string): string {
  const names = MISSING_ATTRIBUTES[id];
  if (!names) return text;
  let i = 0;
  return text.replace(/(\b(?:the|by|your)) {1,2}(?=attribute\b)/g, (all, word: string) => (i < names.length ? `${word} <${names[i++]}> ` : all));
}

/**
 * Erreurs d'optcgapi relevées en comparant toute la base à optcgjson et vérifiées sur Limitless TCG
 * (audit du 22/11/2026) : colonnes décalées ou valeurs fausses. Appliquées aussi aux caches existants.
 */
const KNOWN_FIXES: Record<string, Partial<Pick<CardData, 'power' | 'cost' | 'life' | 'counter' | 'subTypes' | 'attribute' | 'text'>>> = {
  // Boa Hancock : le moment [On Play] manque chez optcgapi.
  'PRB02-017': { text: '[On Play] You may trash 1 card with a [Trigger] from your hand: Your opponent\'s rested Leader or up to 1 of your opponent\'s Characters other than [Monkey.D.Luffy] cannot attack until the end of your opponent\'s next End Phase.\n[Trigger] K.O. up to 1 of your opponent\'s Characters with a cost of 4 or less.' },
  // Kuina : attribut <Slash> effacé ; Oden : « or Character card » perdu.
  'EB03-014': { text: '[Activate: Main] You may rest this Character: Give up to 2 rested DON!! cards to your <Slash> attribute Leader.' },
  'OP17-007': { text: '[On Play] If your Leader is [Edward.Newgate] or has the {Land of Wano} type, play up to 1 {Land of Wano} type Character card or Character card with a type including "Whitebeard Pirates" with 6000 power or less from your hand.' },
  // Mihawk et Zoro (ST32) : attribut <Slash> effacé.
  'ST32-003': { text: '[Your Turn] When this Character becomes rested, draw 1 card and trash 1 card from your hand.\n[On Play] If your Leader has the <Slash> attribute, play up to 1 Character card with a cost of 5 or less that is either [Perona] or has the <Slash> attribute from your hand.' },
  'ST32-005': { text: '[Rush: Character] (This card can attack Characters on the turn in which it is played.)\n[On Play] If your Leader has the <Slash> attribute, rest up to 1 of your opponent\'s Characters with a cost of 2 or less.' },
  // Edward.Newgate : coquille « Whitebeard Piratess ».
  'OP08-043': { text: '[On Play] If your Leader\'s type includes "Whitebeard Pirates" and you have 2 or less Life cards, select all of your opponent\'s Characters on their field. Until the end of your opponent\'s next turn, none of the selected Characters can attack unless your opponent trashes 2 cards from their hand whenever they attack.' },
  // Tony Tony.Chopper (Leader) : colonnes décalées (« 4 » / « 1 » / type « 5000 »).
  'OP08-001': { power: 5000, life: 4, subTypes: 'Animal/Drum Kingdom/Straw Hat Crew' },
  // Nefeltari Vivi : « from your hand » au lieu de « from their hand » (c'est la main de l'adversaire).
  'EB04-025': {
    text: '[On Play] Play up to 1 {Alabasta} type Character card with a cost of 8 or less other than [Nefeltari Vivi] from your hand. Then, your opponent places 1 card from their hand at the bottom of their deck.',
  },
  'OP02-071': { power: 5000 }, // Magellan (Leader) : 6000 au lieu de 5000.
  // Charlotte Linlin (Leader) : le type à la place de la puissance, l'attribut à la place du type.
  'OP17-099': { power: 5000, subTypes: 'The Four Emperors/Big Mom Pirates', attribute: 'Special' },
  'OP03-112': { counter: 1000 }, // Charlotte Pudding : Contre 2000 au lieu de 1000.
  'ST15-005': { counter: 1000 }, // Portgas.D.Ace : Contre manquant.
  'EB05-031': { cost: 4 }, // Vinsmoke Reiju : coût 5 au lieu de 4.
  // Événements « Haki » : le type à la place du coût (0).
  'OP12-016': { cost: 0, subTypes: 'Former Roger Pirates' },
  'OP12-017': { cost: 0, subTypes: 'Former Roger Pirates' },
  'OP12-018': { cost: 0, subTypes: 'Former Roger Pirates' },
  'OP12-019': { cost: 0, subTypes: 'Former Roger Pirates' },
  // Types manquants.
  'OP05-096': { subTypes: 'Celestial Dragons' },
  'OP03-038': { subTypes: 'East Blue/Krieg Pirates' },
  'OP03-036': { subTypes: 'East Blue/Black Cat Pirates' },
  'OP05-040': { subTypes: 'Donquixote Pirates' },
  // Types faux, incomplets ou tronqués (vérifiés sur Limitless TCG).
  'OP01-034': { subTypes: 'Minks/Land of Wano/The Akazaya Nine' },
  'OP01-019': { subTypes: 'Supernovas/Barto Club' },
  'OP01-018': { subTypes: 'Giant/New Giant Pirates' },
  'OP04-088': { subTypes: 'Giant/Dressrosa/New Giant Pirates' },
  'OP07-004': { subTypes: 'Mountain Bandits' },
  'OP07-009': { subTypes: 'Mountain Bandits' },
  'OP03-114': { subTypes: 'The Four Emperors/Big Mom Pirates' },
  'OP02-040': { subTypes: 'FILM/Straw Hat Crew' },
  'OP02-041': { subTypes: 'FILM/Supernovas/Straw Hat Crew' },
  'OP10-064': { subTypes: 'Kingdom of GERMA' },
  'OP11-031': { subTypes: 'Fish-Man/Fish-Man Island/The Sun Pirates' },
  'OP11-012': { subTypes: 'Straw Hat Crew' },
  'EB01-036': { subTypes: 'Impel Down/Jailer Beast' },
  'OP13-009': { subTypes: 'Mountain Bandits' },
  'OP13-013': { subTypes: 'Mountain Bandits' },
  'EB03-034': { subTypes: 'Rocks Pirates' },
  'OP15-015': { subTypes: 'East Blue/Mountain Bandits' },
  'OP16-003': { subTypes: 'The Four Emperors/Whitebeard Pirates' },
  'ST04-010': { subTypes: 'Animal Kingdom Pirates' },
  'ST14-014': { subTypes: 'Straw Hat Crew' },
  'ST30-009': { subTypes: 'Giant/Whitebeard Pirates Allies' },
  // Attributs faux ou manquants.
  'OP04-104': { attribute: 'Strike' },
  'OP14-094': { attribute: 'Special' },
  'OP15-092': { attribute: 'Special' },
  'OP15-023': { attribute: 'Slash' },
  'OP16-034': { attribute: 'Strike' },
};

/**
 * Fiche optcgapi suspecte : valeur chiffrée manquante ou impossible (Leader à moins de 1000 de
 * puissance ou plus de 8 Vies, Personnage sans puissance, Événement sans coût…).
 */
function needsRepair(c: CardData): boolean {
  if (c.category === 'leader') return c.power === undefined || c.power < 1000 || c.life === undefined || c.life < 1 || c.life > 8;
  if (c.category === 'character') return c.power === undefined || c.cost === undefined;
  return c.cost === undefined;
}

/** Remplit ou corrige les valeurs suspectes des fiches optcgapi avec celles du complément (même code). */
function repairFromSupplement(base: CardData[], extra: CardData[]): void {
  const byId = new Map(extra.filter((c) => c.imageId === c.id).map((c) => [c.id, c]));
  for (const c of base) {
    if (!needsRepair(c)) continue;
    const s = byId.get(c.id);
    if (!s) continue;
    const leaderBad = c.category === 'leader' && (c.power === undefined || c.power < 1000 || c.life === undefined || c.life < 1 || c.life > 8);
    if (leaderBad) {
      // Colonnes décalées : on reprend la puissance et les Vies ensemble.
      c.power = s.power ?? c.power;
      c.life = s.life ?? c.life;
    }
    c.power ??= s.power;
    c.cost ??= s.cost;
    c.life ??= s.life;
    c.counter ??= s.counter;
    if (!c.subTypes && s.subTypes) c.subTypes = s.subTypes;
  }
}

/**
 * Complète la base avec les extensions incomplètes chez optcgapi (nouvelle extension, nouveaux
 * decks de démarrage) et les cartes promo. Un échec ici n'empêche pas d'utiliser la base.
 */
async function fetchSupplement(base: CardData[]): Promise<CardData[]> {
  const perSet = new Map<string, number>();
  for (const code of new Set(base.map((c) => c.id))) {
    const set = code.split('-')[0];
    perSet.set(set, (perSet.get(set) ?? 0) + 1);
  }
  const sets = (await fetchJson<{ data: SupplementSet[] }>(`${SUPPLEMENT_BASE}SetList.json`)).data;
  const wanted = sets
    .filter((s) => /^(OP|ST|EB|PRB)\d+$/.test(s.code) && (perSet.get(s.code) ?? 0) < (s.baseSetSize ?? 1))
    .map((s) => s.code);
  // Extensions dont une fiche optcgapi est incomplète (ex. OP17-099 : la puissance contient le type) :
  // le complément sert à réparer ces fiches.
  for (const c of base) {
    const set = c.id.split('-')[0];
    if (needsRepair(c) && /^(OP|ST|EB|PRB)\d+$/.test(set) && !wanted.includes(set)) wanted.push(set);
  }
  wanted.push('Promotioncard');
  const files = await Promise.all(
    wanted.map((code) =>
      fetchJson<{ data: { cards: SupplementCard[] } }>(`${SUPPLEMENT_BASE}${code}.json`).catch(() => null),
    ),
  );
  return files.flatMap((f) => f?.data.cards ?? []).map(normalizeSupplement).filter((c): c is CardData => c !== null);
}

/**
 * Charge la base de cartes : cache local s'il est récent, sinon optcgapi.
 * En cas d'échec réseau, un cache ancien est utilisé plutôt que rien.
 */
export async function loadCardDatabase(): Promise<number> {
  try {
    for (const key of OLD_CACHE_KEYS) localStorage.removeItem(key); // Anciens formats.
  } catch {
    // Stockage indisponible : rien à nettoyer.
  }
  const cached = readCache();
  if (cached && Date.now() - cached.savedAt < CACHE_MAX_AGE_MS) {
    index(cached.cards);
    restoreExtraArts();
    if (cached.verified) allArtsVerified = true;
    else void verifySupplementArts(cached.savedAt);
    return cards.size;
  }
  let savedAt = Date.now();
  try {
    const list = await fetchAll();
    const extra = await fetchSupplement(list).catch(() => [] as CardData[]);
    repairFromSupplement(list, extra);
    // optcgapi d'abord : ses fiches restent prioritaires, le complément ajoute ce qui manque.
    index([...list, ...extra]);
    writeCache([...cards.values()]);
  } catch (err) {
    if (!cached) throw err;
    index(cached.cards);
    savedAt = cached.savedAt;
  }
  restoreExtraArts();
  // En arrière-plan : on retire les variantes sans image (la base est utilisable tout de suite).
  void verifySupplementArts(savedAt);
  return cards.size;
}

/**
 * Vérifie que chaque variante venue du complément a bien une image chez Limitless, retire celles
 * qui n'en ont pas, puis enregistre la base vérifiée (refait au renouvellement hebdomadaire).
 */
async function verifySupplementArts(savedAt: number): Promise<void> {
  const todo = [...cards.values()].flatMap((c) =>
    (c.arts ?? []).filter((a) => a.imageId !== c.imageId && a.url?.includes('limitlesstcg')).map((a) => ({ code: c.id, art: a })),
  );
  const missing = new Map<string, string[]>();
  let next = 0;
  const worker = async () => {
    while (next < todo.length) {
      const { code, art } = todo[next++];
      if (await imageExists(art.url!)) verifiedArts.add(art.imageId);
      else missing.set(code, [...(missing.get(code) ?? []), art.imageId]);
    }
  };
  await Promise.all(Array.from({ length: 10 }, worker)); // 10 vérifications à la fois.
  for (const [code, ids] of missing) removeArts(code, ids);
  allArtsVerified = true;
  writeCache([...cards.values()], true, savedAt);
}

/** Reçoit la base déjà chargée (fil de calcul de l'IA, qui n'a ni réseau à refaire ni cache). */
export function setCardDatabase(list: CardData[]): void {
  index(list);
}

export function getCard(id: string): CardData | undefined {
  return cards.get(id.toUpperCase());
}

export function getCardsWhere(predicate: (c: CardData) => boolean): CardData[] {
  return [...cards.values()].filter(predicate);
}

/** Image d'une carte : l'illustration demandée si elle existe pour cette carte, sinon celle de base. */
export function cardImageUrl(card: CardData, imageId?: string): string {
  const art = imageId ? card.arts?.find((a) => a.imageId === imageId) : undefined;
  if (art) return art.url ?? `${IMAGE_BASE}${art.imageId}.jpg`;
  // Variante découverte chez Limitless (version Winner, Tournament Pack…) mais pas encore connue
  // de ce navigateur (ex. chez l'adversaire) : son image est chez Limitless, même nom de fichier.
  if (imageId && imageId.startsWith(`${card.id}_`)) return limitlessImageUrl(imageId);
  // Image de base : adresse complète pour les cartes complétées (optcgjson), sinon optcgapi.
  return card.imageUrl ?? card.arts?.find((a) => a.imageId === card.imageId)?.url ?? `${IMAGE_BASE}${card.imageId}.jpg`;
}

// ---------- Variantes absentes des bases (cartes Winner, Tournament Pack…) ----------
//
// Certaines versions alternatives (récompenses de tournoi, packs exclusifs) ne figurent ni chez
// optcgapi ni dans optcgjson, mais Limitless TCG en a les images, nommées selon une règle fixe :
// CODE_p1, CODE_p2… (versions alternatives) et CODE_r1… (réimpressions). On les « découvre » à la
// demande en essayant ces noms, et on garde le résultat en cache (30 jours).

const EXTRA_ARTS_KEY = 'opsimu.extraArts.v1';
const EXTRA_ARTS_MAX_AGE_MS = 30 * 24 * 3600 * 1000;
const PROBE_SUFFIXES = ['_p1', '_p2', '_p3', '_p4', '_p5', '_p6', '_p7', '_p8', '_r1', '_r2'];

/** found : variantes trouvées chez Limitless ; missing : variantes connues dont l'image manque. */
type ExtraArtsCache = Record<string, { at: number; found: string[]; missing?: string[] }>;

function readExtraArts(): ExtraArtsCache {
  try {
    return JSON.parse(localStorage.getItem(EXTRA_ARTS_KEY) ?? '{}') as ExtraArtsCache;
  } catch {
    return {};
  }
}

function writeExtraArts(cache: ExtraArtsCache): void {
  try {
    localStorage.setItem(EXTRA_ARTS_KEY, JSON.stringify(cache));
  } catch {
    // Stockage plein : la découverte sera simplement refaite.
  }
}

/** L'image existe-t-elle ? (chargement d'une balise image : pas besoin d'autorisation CORS) */
function imageExists(url: string): Promise<boolean> {
  return new Promise((resolve) => {
    const img = new Image();
    const done = (ok: boolean) => {
      img.onload = img.onerror = null;
      resolve(ok);
    };
    img.onload = () => done(img.naturalWidth > 0);
    img.onerror = () => done(false);
    setTimeout(() => done(false), 8000);
    img.src = url;
  });
}

function extraArtLabel(imageId: string, code: string): string {
  const suffix = imageId.slice(code.length + 1);
  return suffix.startsWith('r') ? `Réimpression ${suffix.slice(1)}` : `Version alternative ${suffix.slice(1)}`;
}

/** Ajoute à une carte (en mémoire) les variantes trouvées, sans doublon. */
function attachExtraArts(code: string, imageIds: string[]): CardData | undefined {
  const card = cards.get(code);
  if (!card || imageIds.length === 0) return card;
  const arts = card.arts ? [...card.arts] : [{ imageId: card.imageId, label: 'Illustration de base', url: card.imageUrl }];
  for (const id of imageIds) {
    // Trouvées en chargeant l'image : leur existence est donc vérifiée.
    verifiedArts.add(id);
    if (!arts.some((a) => a.imageId === id)) arts.push({ imageId: id, label: extraArtLabel(id, code), url: limitlessImageUrl(id) });
  }
  const updated = { ...card, arts };
  cards.set(code, updated);
  return updated;
}

/**
 * Cherche chez Limitless les variantes d'une carte absentes de la base (version Winner, etc.) et
 * les ajoute à ses illustrations. Renvoie la carte à jour.
 */
export async function discoverExtraArts(code: string): Promise<CardData | undefined> {
  const card = cards.get(code.toUpperCase());
  if (!card) return undefined;
  const cache = readExtraArts();
  const cached = cache[card.id];
  if (cached && Date.now() - cached.at < EXTRA_ARTS_MAX_AGE_MS) {
    attachExtraArts(card.id, cached.found);
    removeArts(card.id, cached.missing ?? []);
    return cards.get(card.id);
  }
  const known = new Set((card.arts ?? []).map((a) => a.imageId));
  const candidates = PROBE_SUFFIXES.map((s) => `${card.id}${s}`).filter((id) => !known.has(id));
  // Variantes déjà connues dont l'image vient de Limitless (cartes complétées) : on vérifie
  // qu'elle existe vraiment (une nouvelle variante peut y arriver avec quelques jours de retard).
  const toCheck = (card.arts ?? []).filter((a) => a.imageId !== card.imageId && a.url?.includes('limitlesstcg'));
  const [results, checks] = await Promise.all([
    Promise.all(candidates.map(async (id) => ((await imageExists(limitlessImageUrl(id))) ? id : null))),
    Promise.all(toCheck.map(async (a) => ((await imageExists(a.url!)) ? null : a.imageId))),
  ]);
  const found = results.filter((id): id is string => id !== null);
  const missing = checks.filter((id): id is string => id !== null);
  for (const id of found) verifiedArts.add(id);
  for (const a of toCheck) if (!missing.includes(a.imageId)) verifiedArts.add(a.imageId);
  // Cache court quand une image manque : elle sera revérifiée plus tôt.
  cache[card.id] = { at: missing.length ? Date.now() - EXTRA_ARTS_MAX_AGE_MS + 2 * 24 * 3600 * 1000 : Date.now(), found, missing };
  writeExtraArts(cache);
  attachExtraArts(card.id, found);
  removeArts(card.id, missing);
  return cards.get(card.id);
}

/** Variantes déjà découvertes (cache) : remises sur les cartes au chargement de la base. */
function restoreExtraArts(): void {
  for (const [code, entry] of Object.entries(readExtraArts())) {
    attachExtraArts(code, entry.found);
    removeArts(code, entry.missing ?? []);
  }
}

/** Retire d'une carte (en mémoire) les variantes dont l'image n'existe pas. */
function removeArts(code: string, imageIds: string[]): void {
  const card = cards.get(code);
  if (!card?.arts || imageIds.length === 0) return;
  const arts = card.arts.filter((a) => a.imageId === card.imageId || !imageIds.includes(a.imageId));
  cards.set(code, { ...card, arts: arts.length > 1 ? arts : undefined });
}

/**
 * Filet de sécurité global : si l'image d'une variante (CODE_p1, CODE_r1…) ne se charge pas,
 * on affiche l'illustration de base de la carte à la place d'une image cassée.
 * Vaut pour les images Limitless (…/OP18/OP18-064_p1_EN.webp) et optcgapi (…/OP01-001_p1.jpg).
 */
export function installImageFallback(): void {
  document.addEventListener(
    'error',
    (e) => {
      const img = e.target;
      if (!(img instanceof HTMLImageElement)) return;
      const next = nextImageFallback(img.src, img.dataset.fallbackTried?.split('|') ?? []);
      if (!next) return;
      img.dataset.fallbackTried = [...(img.dataset.fallbackTried?.split('|') ?? []), img.src].join('|');
      img.src = next;
    },
    true, // Les erreurs d'image ne remontent pas : on les capte à la descente.
  );
}

const LIMITLESS_IMG = /limitlesstcg\.nyc3\.(?:cdn\.)?digitaloceanspaces\.com\/one-piece\/[A-Z0-9]+\/([A-Z]{1,4}\d{0,2}-\d{3})(_[pr]\d+)?_EN\.webp$/i;
const OPTCGAPI_IMG = /optcgapi\.com\/media\/static\/Card_Images\/([A-Z]{1,4}\d{0,2}-\d{3})(_[pr]\d+)?\.jpg$/i;

/**
 * Image de remplacement, dans l'ordre : illustration de base (même source), puis l'autre source
 * (optcgapi ↔ Limitless). Renvoie null quand tout a été essayé.
 */
function nextImageFallback(src: string, tried: string[]): string | null {
  const m = LIMITLESS_IMG.exec(src) ?? OPTCGAPI_IMG.exec(src);
  if (!m) return null;
  const code = m[1].toUpperCase();
  const candidates = [
    m[2] ? src.replace(m[2], '') : null, // Variante → base, même source.
    `${IMAGE_BASE}${code}.jpg`,
    limitlessImageUrl(code),
  ].filter((u): u is string => !!u && u !== src && !tried.includes(u));
  return candidates[0] ?? null;
}

// ---------- Illustrations des cartes DON!! ----------
// Les DON!! n'ont pas de code de carte : optcgapi les liste à part (allDonCards), avec une
// image par illustration. Le choix d'illustration est purement cosmétique.

export interface DonArt {
  /** Identifiant optcgapi (ex. "don_8"). */
  id: string;
  /** Nom court : « Standard », « Egghead », « Shanks (Gold) »… */
  name: string;
  /** Extension ou produit d'origine. */
  set: string;
  imageUrl: string;
}

/** Illustration de base : la DON!! « Your Turn +1000 » des decks de démarrage. */
export const DEFAULT_DON_ART = 'don_8';

const DON_CACHE_KEY = 'opsimu.don.v1';

interface RawDon {
  card_name: string | null;
  card_image_id: string | null;
  card_image: string | null;
  set_name: string | null;
}

const donArts = new Map<string, DonArt>();

function donName(raw: string): string {
  const name = raw
    .replace(/^DON!!\s*Card\s*/i, '')
    .replace(/^\/\/\s*/, '')
    .replace(/\)\s*\(/g, ', ')
    .replace(/[()]/g, '')
    .trim();
  return name || 'Standard';
}

function normalizeDon(raw: RawDon): DonArt | null {
  if (!raw.card_image_id || !raw.card_image?.startsWith('https://')) return null;
  return {
    id: raw.card_image_id,
    name: donName(raw.card_name ?? ''),
    set: raw.set_name ?? '',
    imageUrl: raw.card_image,
  };
}

/** Charge la liste des illustrations DON!! (cache local 7 jours, comme les cartes). */
export async function loadDonArts(): Promise<number> {
  let cached: { savedAt: number; arts: DonArt[] } | null = null;
  try {
    const raw = localStorage.getItem(DON_CACHE_KEY);
    cached = raw ? JSON.parse(raw) : null;
  } catch {
    cached = null;
  }
  let list = cached?.arts ?? [];
  if (!cached || Date.now() - cached.savedAt > CACHE_MAX_AGE_MS) {
    try {
      const res = await fetch(`${API}allDonCards/`);
      if (!res.ok) throw new Error(`optcgapi allDonCards/ : HTTP ${res.status}`);
      list = ((await res.json()) as RawDon[]).map(normalizeDon).filter((d): d is DonArt => d !== null);
      try {
        localStorage.setItem(DON_CACHE_KEY, JSON.stringify({ savedAt: Date.now(), arts: list }));
      } catch {
        // Stockage indisponible : rechargé à la prochaine visite.
      }
    } catch (err) {
      if (!cached) throw err;
    }
  }
  donArts.clear();
  for (const art of list) donArts.set(art.id, art);
  return donArts.size;
}

/** Toutes les illustrations, l'illustration de base en premier. */
export function getDonArts(): DonArt[] {
  const list = [...donArts.values()];
  return list.sort((a, b) => (a.id === DEFAULT_DON_ART ? -1 : b.id === DEFAULT_DON_ART ? 1 : 0));
}

/** Illustration DON!! préférée du joueur, retenue sur ce navigateur (table et éditeur de deck). */
const DON_ART_KEY = 'opsimu.donArt';

export function preferredDonArt(): string | null {
  try {
    return localStorage.getItem(DON_ART_KEY);
  } catch {
    return null;
  }
}

export function setPreferredDonArt(artId: string): void {
  try {
    localStorage.setItem(DON_ART_KEY, artId);
  } catch {
    // Préférence non retenue : sans conséquence pour la partie en cours.
  }
}

// Illustration personnelle : l'image importée est réduite puis transmise telle quelle comme
// identifiant (URL data: JPEG), pour que l'adversaire la voie sans serveur de fichiers.

/** Taille maximale acceptée pour une illustration personnelle (URL data:). */
export const CUSTOM_DON_MAX_LENGTH = 120_000;

export function isCustomDonArt(artId: string | null | undefined): artId is string {
  return (
    !!artId &&
    artId.length <= CUSTOM_DON_MAX_LENGTH &&
    /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(artId)
  );
}

const CUSTOM_DON_KEY = 'opsimu.donCustom';

/** Dernière illustration personnelle importée sur ce navigateur. */
export function savedCustomDonArt(): string | null {
  try {
    const art = localStorage.getItem(CUSTOM_DON_KEY);
    return isCustomDonArt(art) ? art : null;
  } catch {
    return null;
  }
}

/** Réduit une image (format carte 5:7, JPEG) et la retient comme illustration personnelle. */
export async function importCustomDonArt(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error("Ce fichier n'est pas une image.");
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image illisible.'));
      el.src = url;
    });
    const W = 200;
    const H = 280;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas indisponible.');
    // Recadrage centré au format carte.
    const scale = Math.max(W / img.naturalWidth, H / img.naturalHeight);
    const sw = W / scale;
    const sh = H / scale;
    ctx.drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) / 2, sw, sh, 0, 0, W, H);
    let data = '';
    for (const q of [0.82, 0.7, 0.55, 0.4]) {
      data = canvas.toDataURL('image/jpeg', q);
      if (data.length <= CUSTOM_DON_MAX_LENGTH / 2) break;
    }
    if (!isCustomDonArt(data)) throw new Error('Image trop lourde.');
    try {
      localStorage.setItem(CUSTOM_DON_KEY, data);
    } catch {
      // Non retenue : utilisable quand même pour cette partie.
    }
    return data;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function customDon(artId: string): DonArt {
  return { id: artId, name: 'Image perso', set: 'Importée', imageUrl: artId };
}

/** Fiche d'une illustration DON!! (par défaut : l'illustration de base). */
export function getDonArt(artId: string | null | undefined): DonArt | undefined {
  if (isCustomDonArt(artId)) return customDon(artId);
  return donArts.get(artId ?? DEFAULT_DON_ART) ?? donArts.get(DEFAULT_DON_ART);
}

/** Image d'une illustration DON!!, ou undefined si la liste n'est pas (encore) chargée. */
export function donImageUrl(artId: string | undefined): string | undefined {
  if (isCustomDonArt(artId)) return artId;
  return donArts.get(artId ?? DEFAULT_DON_ART)?.imageUrl ?? donArts.get(DEFAULT_DON_ART)?.imageUrl;
}
