// Données d'exemple des visites guidées : rien n'est lu ni écrit sur le compte du joueur.

import type { SavedDeck } from '../cards/deckStore';
import type { Account } from '../net/account';
import type { FriendsData } from '../net/friends';
import type { Tournament, TournamentSummary } from '../net/tournaments';
import type { TournamentSource } from '../ui/Tournaments';

/** Deck de démarrage ST01 complété à 50 cartes. */
export const SAMPLE_DECK: SavedDeck = {
  id: 'tutorial',
  name: 'Équipage de départ',
  leader: 'ST01-001',
  cards: {
    ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`ST01-${String(i + 2).padStart(3, '0')}`, 4])),
    'ST01-014': 2,
  },
  updatedAt: 0,
};

export const SAMPLE_ACCOUNT: Account = { id: 'me', email: '', pseudo: 'Toi' };

export const SAMPLE_FRIENDS: FriendsData = {
  code: 'PIRATE42',
  incoming: [{ id: 'usopp', pseudo: 'Usopp' }],
  friends: [
    { id: 'nami', pseudo: 'Nami', online: true, playing: false },
    { id: 'zoro', pseudo: 'Zoro', online: true, playing: true },
    { id: 'sanji', pseudo: 'Sanji', online: false, playing: false },
  ],
  outgoing: [],
  invites: [],
  sent: [],
};

const LIST: TournamentSummary[] = [
  { id: 1, name: 'Coupe du dimanche', format: 'swiss', status: 'running', public: true, players: 4, max: 8, organizer: 'Nami', joined: true },
  { id: 2, name: 'Défi des débutants', format: 'bracket', status: 'open', public: true, players: 3, max: 8, organizer: 'Usopp', joined: false },
];

const RUNNING: Tournament = {
  id: 1,
  name: 'Coupe du dimanche',
  format: 'swiss',
  status: 'running',
  public: true,
  max: 8,
  round: 2,
  rounds: 2,
  code: null,
  me: 'me',
  organizer: false,
  joined: true,
  deck: SAMPLE_DECK,
  players: [
    { id: 'me', pseudo: 'Toi', seed: 1, dropped: false, leader: 'ST01-001' },
    { id: 'nami', pseudo: 'Nami', seed: 2, dropped: false, leader: 'ST02-001' },
    { id: 'zoro', pseudo: 'Zoro', seed: 3, dropped: false, leader: 'ST01-001' },
    { id: 'sanji', pseudo: 'Sanji', seed: 4, dropped: false, leader: 'ST02-001' },
  ],
  matches: [
    { id: 1, round: 1, slot: 1, status: 'done', p1: 'me', p2: 'zoro', winner: 'p1' },
    { id: 2, round: 1, slot: 2, status: 'done', p1: 'nami', p2: 'sanji', winner: 'p1' },
    { id: 3, round: 2, slot: 1, status: 'playing', p1: 'me', p2: 'nami', winner: null },
    { id: 4, round: 2, slot: 2, status: 'playing', p1: 'zoro', p2: 'sanji', winner: null },
  ],
  mine: { id: 3, role: 'p1', room: '', opponent: 'Nami', opponentReady: true, reported: false },
};

export const SAMPLE_TOURNAMENTS: TournamentSource = {
  list: async () => LIST,
  view: async () => RUNNING,
  decks: async () => [SAMPLE_DECK],
};
