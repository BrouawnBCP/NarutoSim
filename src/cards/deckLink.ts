// Partage d'un deck par lien : https://opsimu.opsimu.workers.dev/?deck=<code>
// Le deck entier est écrit dans l'adresse (JSON en base64) : rien n'est envoyé à un serveur, le lien
// marche sans compte et montre le deck tel qu'il était au moment du partage.

import { getCard } from './cardData';
import { DECK_SIZE } from './deckList';
import type { SavedDeck } from './deckStore';

const PARAM = 'deck';

/** Ce qu'un lien transporte (une image de sleeve importée est trop lourde : elle n'y est pas). */
export type SharedDeckData = Pick<SavedDeck, 'name' | 'leader' | 'cards' | 'arts' | 'order' | 'sleeve'>;

interface Payload {
  /** Nom, Leader, cartes (« CODE:n,CODE:n »). */
  n: string;
  l: string;
  c: string;
  /** Illustrations choisies, sleeves, ordre des cartes choisi à la main. */
  a?: Record<string, string>;
  s?: string;
  o?: 1;
}

export function encodeDeck(deck: SharedDeckData): string {
  const owned = Object.keys(deck.cards).filter((code) => deck.cards[code] > 0);
  const ordered = deck.order?.length
    ? [...deck.order.filter((c) => owned.includes(c)), ...owned.filter((c) => !deck.order!.includes(c))]
    : owned.sort();
  const arts = Object.entries(deck.arts ?? {}).filter(([code]) => code === deck.leader || owned.includes(code));
  const payload: Payload = {
    n: deck.name,
    l: deck.leader,
    c: ordered.map((code) => `${code}:${deck.cards[code]}`).join(','),
    ...(arts.length ? { a: Object.fromEntries(arts) } : {}),
    ...(deck.sleeve && !deck.sleeve.startsWith('data:') ? { s: deck.sleeve } : {}),
    ...(deck.order?.length ? { o: 1 as const } : {}),
  };
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Relit le code d'un lien (à appeler une fois la base de cartes chargée). Un lien est écrit par
 * n'importe qui : tout est vérifié, et les cartes inconnues sont signalées dans `unknown`.
 */
export function decodeDeck(code: string): { deck: SharedDeckData; unknown: string[] } {
  const broken = () => new Error('Ce lien de deck est incomplet ou abîmé.');
  let payload: Partial<Payload>;
  try {
    const binary = atob(code.replace(/-/g, '+').replace(/_/g, '/'));
    payload = JSON.parse(new TextDecoder().decode(Uint8Array.from(binary, (ch) => ch.charCodeAt(0)))) as Partial<Payload>;
  } catch {
    throw broken();
  }
  if (!payload || typeof payload.l !== 'string' || typeof payload.c !== 'string') throw broken();
  const unknown: string[] = [];
  const leader = getCard(payload.l)?.category === 'leader' ? payload.l : '';
  if (payload.l && !leader) unknown.push(payload.l.slice(0, 20));
  const cards: Record<string, number> = {};
  const order: string[] = [];
  let total = 0;
  for (const entry of payload.c.split(',').filter(Boolean)) {
    const [id, count] = entry.split(':');
    const n = Number(count);
    if (!Number.isInteger(n) || n < 1) throw broken();
    const card = getCard(id);
    if (!card || card.category === 'leader') {
      unknown.push(id.slice(0, 20));
      continue;
    }
    total += n;
    if (id in cards || total > DECK_SIZE) throw broken();
    cards[id] = n;
    order.push(id);
  }
  if (!leader && total === 0) throw broken();
  const arts: Record<string, string> = {};
  for (const [id, imageId] of Object.entries(payload.a ?? {})) {
    if ((id !== leader && !(id in cards)) || typeof imageId !== 'string') continue;
    // Variante connue, ou découverte chez Limitless par le joueur qui partage (CODE_p1, CODE_r1…).
    const known = getCard(id)?.arts?.some((a) => a.imageId === imageId);
    if (known || (imageId.startsWith(`${id}_`) && /^_[pr]\d$/.test(imageId.slice(id.length)))) arts[id] = imageId;
  }
  const name = typeof payload.n === 'string' ? payload.n.trim().slice(0, 60) : '';
  const sleeve = typeof payload.s === 'string' && /^[\w :.-]{1,60}$/.test(payload.s) && !payload.s.startsWith('data:') ? payload.s : undefined;
  return {
    deck: {
      name: name || 'Deck partagé',
      leader,
      cards,
      arts,
      ...(payload.o ? { order } : {}),
      ...(sleeve ? { sleeve } : {}),
    },
    unknown,
  };
}

export function deckShareUrl(deck: SharedDeckData): string {
  return `${location.origin}/?${PARAM}=${encodeDeck(deck)}`;
}

/** Code du deck partagé dans l'adresse de la page, s'il y en a un. */
export function sharedDeckFromUrl(): string | null {
  return new URLSearchParams(location.search).get(PARAM);
}
