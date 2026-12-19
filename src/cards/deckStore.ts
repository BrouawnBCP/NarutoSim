// Decks enregistrés par le joueur, derrière une même interface (DeckStore) :
//   - joueur connecté : dans son compte (Supabase, table « decks ») ;
//   - sinon : dans le navigateur (localStorage).
// L'éditeur et la table passent par getDeckStore() et ne savent pas lequel est utilisé.

import { supabase } from '../net/supabase';

export interface SavedDeck {
  id: string;
  name: string;
  /** Code du Leader, '' si pas encore choisi. */
  leader: string;
  /** Nombre d'exemplaires par code de carte (hors Leader). */
  cards: Record<string, number>;
  /** Illustration choisie par code de carte (Leader compris), si ce n'est pas celle de base. */
  arts?: Record<string, string>;
  /** Ordre d'affichage choisi dans l'éditeur (codes) ; absent = tri automatique. */
  order?: string[];
  /** Ordre verrouillé (cadenas) : les cartes ne se déplacent plus à la souris. */
  locked?: boolean;
  /** Sleeves (dos des cartes) du deck, voir ui/sleeves.ts. */
  sleeve?: string;
  /** Date de dernière modification (ms). */
  updatedAt: number;
}

/**
 * Dans le compte, l'ordre, le verrou et les sleeves voyagent dans la colonne « arts » sous des clés
 * réservées (« # … ») : pas de changement de schéma Supabase.
 */
const META = { order: '#order', locked: '#locked', sleeve: '#sleeve' } as const;

function packArts(deck: SavedDeck): Record<string, string> {
  const arts: Record<string, string> = { ...(deck.arts ?? {}) };
  if (deck.order?.length) arts[META.order] = deck.order.join(',');
  if (deck.locked) arts[META.locked] = '1';
  if (deck.sleeve) arts[META.sleeve] = deck.sleeve;
  return arts;
}

function unpackArts(raw: Record<string, string> | null | undefined): Pick<SavedDeck, 'arts' | 'order' | 'locked' | 'sleeve'> {
  const arts: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw ?? {})) if (!k.startsWith('#')) arts[k] = v;
  const order = raw?.[META.order]?.split(',').filter(Boolean);
  return {
    arts,
    ...(order?.length ? { order } : {}),
    ...(raw?.[META.locked] ? { locked: true } : {}),
    ...(raw?.[META.sleeve] ? { sleeve: raw[META.sleeve] } : {}),
  };
}

export interface DeckStore {
  list(): Promise<SavedDeck[]>;
  save(deck: SavedDeck): Promise<SavedDeck>;
  remove(id: string): Promise<void>;
}

const LOCAL_KEY = 'opsimu.decks.v1';

function readLocal(): SavedDeck[] {
  try {
    const raw = localStorage.getItem(LOCAL_KEY);
    const list = raw ? (JSON.parse(raw) as SavedDeck[]) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function writeLocal(list: SavedDeck[]): void {
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(list));
  } catch {
    throw new Error("Impossible d'enregistrer le deck : le stockage du navigateur est plein ou bloqué.");
  }
}

/** Decks gardés dans ce navigateur uniquement. */
export const localDeckStore: DeckStore = {
  async list() {
    return readLocal().sort((a, b) => b.updatedAt - a.updatedAt);
  },
  async save(deck) {
    const saved = { ...deck, updatedAt: Date.now() };
    const list = readLocal().filter((d) => d.id !== deck.id);
    writeLocal([saved, ...list]);
    return saved;
  },
  async remove(id) {
    writeLocal(readLocal().filter((d) => d.id !== id));
  },
};

/** Ligne de la table « decks » de Supabase (voir supabase/schema.sql). */
interface DeckRow {
  id: string;
  name: string;
  leader: string;
  cards: Record<string, number>;
  arts?: Record<string, string> | null;
  updated_at: string;
}

function fromRow(row: DeckRow): SavedDeck {
  return {
    id: row.id,
    name: row.name,
    leader: row.leader,
    cards: row.cards ?? {},
    ...unpackArts(row.arts),
    updatedAt: Date.parse(row.updated_at),
  };
}

function storeError(action: string, err: { message: string }): Error {
  return new Error(`Impossible ${action} : ${err.message}`);
}

/**
 * La colonne « arts » (illustrations choisies) a été ajoutée après coup au schéma : tant qu'elle
 * n'existe pas dans le projet Supabase, les decks s'enregistrent sans elle (code d'erreur 42703).
 */
let artsColumn = true;
const isMissingArtsColumn = (err: { code?: string; message: string }) =>
  err.code === '42703' || err.code === 'PGRST204' || /arts/.test(err.message);

function columns(): string {
  return artsColumn ? 'id, name, leader, cards, arts, updated_at' : 'id, name, leader, cards, updated_at';
}

/** Decks enregistrés dans le compte du joueur connecté (Supabase). */
export const accountDeckStore: DeckStore = {
  async list() {
    if (!supabase) return [];
    let { data, error } = await supabase.from('decks').select(columns()).order('updated_at', { ascending: false });
    if (error && artsColumn && isMissingArtsColumn(error)) {
      artsColumn = false;
      ({ data, error } = await supabase.from('decks').select(columns()).order('updated_at', { ascending: false }));
    }
    if (error) throw storeError('de lire tes decks', error);
    return (data as unknown as DeckRow[]).map(fromRow);
  },
  async save(deck) {
    if (!supabase) throw new Error('Les comptes ne sont pas configurés sur ce site.');
    const row = () => ({
      id: deck.id,
      name: deck.name.slice(0, 60),
      leader: deck.leader,
      cards: deck.cards,
      ...(artsColumn ? { arts: packArts(deck) } : {}),
      updated_at: new Date().toISOString(),
    });
    let { data, error } = await supabase.from('decks').upsert(row()).select(columns()).single();
    if (error && artsColumn && isMissingArtsColumn(error)) {
      artsColumn = false;
      ({ data, error } = await supabase.from('decks').upsert(row()).select(columns()).single());
    }
    if (error) throw storeError("d'enregistrer le deck", error);
    return fromRow(data as unknown as DeckRow);
  },
  async remove(id) {
    if (!supabase) return;
    const { error } = await supabase.from('decks').delete().eq('id', id);
    if (error) throw storeError('de supprimer le deck', error);
  },
};

let active: DeckStore = localDeckStore;

/** Magasin en service : celui du compte si le joueur est connecté, sinon celui du navigateur. */
export function getDeckStore(): DeckStore {
  return active;
}

export function selectDeckStore(connected: boolean): void {
  active = connected && supabase ? accountDeckStore : localDeckStore;
}

/** Decks restés dans le navigateur (pour proposer de les transférer dans le compte). */
export async function localDecks(): Promise<SavedDeck[]> {
  return localDeckStore.list();
}

/** Copie les decks du navigateur dans le compte, puis les retire du navigateur. */
export async function moveLocalDecksToAccount(): Promise<number> {
  const decks = await localDeckStore.list();
  for (const deck of decks) {
    await accountDeckStore.save(deck);
    await localDeckStore.remove(deck.id);
  }
  return decks.length;
}

export function newDeckId(): string {
  return `deck-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function emptyDeck(name = 'Nouveau deck'): SavedDeck {
  return { id: newDeckId(), name, leader: '', cards: {}, updatedAt: Date.now() };
}

export function deckSize(deck: Pick<SavedDeck, 'cards'>): number {
  return Object.values(deck.cards).reduce((sum, n) => sum + n, 0);
}
