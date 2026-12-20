// Tutoriel (chantier F) : positions de départ des leçons. On part d'une vraie partie du moteur
// (decks de démo verrouillés, dés, mulligans), puis on range les cartes à la main : l'état reste
// un GameState ordinaire, que le moteur continue en mode assisté.

import { demoLockedDeck } from '../game/catalog';
import { cloneData } from '../game/clone';
import { applyAction, createInitialState } from '../game/reducer';
import type { GameAction } from '../game/actions';
import type { CardInstance, GameState, PlayerId, ZoneId } from '../game/types';

export const MOI: PlayerId = 'p1';
export const LUI: PlayerId = 'p2';

const DECK_MOI = 'demo-naruto';
const DECK_LUI = 'demo-sasuke';

const suite = (s: GameState, ...actions: GameAction[]) => actions.reduce((acc, a) => applyAction(acc, a), s);

/** Avant-partie : decks verrouillés, règles auto, dés pas encore lancés. */
export function avantPartie(): GameState {
  let s = createInitialState({ p1: 'Toi', p2: 'Adversaire' });
  s = { ...s, settings: { ...s.settings, assisted: true } };
  const moi = demoLockedDeck(DECK_MOI, 1234);
  const lui = demoLockedDeck(DECK_LUI, 5678);
  if (moi) s = applyAction(s, { type: 'lockDeck', player: MOI, locked: moi });
  if (lui) s = applyAction(s, { type: 'lockDeck', player: LUI, locked: lui });
  return s;
}

/** Partie lancée : tu commences, les deux mains gardées. Tour 1, ta phase principale. */
export function partieLancee(): GameState {
  return suite(
    avantPartie(),
    { type: 'rollDice', p1: 5, p2: 2 },
    { type: 'chooseFirst', player: MOI, first: MOI },
    { type: 'mulligan', player: MOI, redraw: false, seed: 1 },
    { type: 'mulligan', player: LUI, redraw: false, seed: 2 },
  );
}

/** Un Personnage posé : identifiant imprimé, incliné ou non, arrivé ce tour-ci ou non. */
export type Perso = string | { id: string; inclinee?: boolean; nouveau?: boolean };

export interface Camp {
  /** Main exacte (identifiants imprimés). Absente : 5 cartes du dessus du deck. */
  main?: string[];
  persos?: Perso[];
  /** Soutiens posés face cachée. */
  soutiens?: string[];
  defausse?: string[];
  vie?: number;
  /** Chakra déjà dépensés (face cachée). */
  chakraCaches?: number;
  leaderIncline?: boolean;
}

export interface Arrangement {
  /** Numéro du tour : impair = ton tour, pair = celui de l'adversaire. */
  tour: number;
  moi?: Camp;
  lui?: Camp;
}

function remettre(c: CardInstance): void {
  c.faceUp = false;
  c.rested = false;
  c.damage = 0;
  c.powerModifier = 0;
  c.playedTurn = undefined;
  c.usedOnce = undefined;
  c.dmgModifier = undefined;
  c.rushTurn = undefined;
  c.cannotAttackTurn = undefined;
  c.shield = undefined;
  c.negated = undefined;
}

function rangerCamp(s: GameState, p: PlayerId, camp: Camp, tour: number): void {
  const pl = s.players[p];
  const z = pl.zones;
  const mobiles: ZoneId[] = ['hand', 'characters', 'support', 'trash', 'exclusion'];
  for (const zone of mobiles) {
    for (const uid of z[zone]) remettre(s.cards[uid]);
    z.deck.push(...z[zone]);
    z[zone] = [];
  }
  const prendre = (id: string): string => {
    const i = z.deck.findIndex((u) => s.cards[u].cardId === id);
    if (i < 0) throw new Error(`Tutoriel : plus de ${id} dans le deck de ${p}`);
    return z.deck.splice(i, 1)[0];
  };
  for (const perso of camp.persos ?? []) {
    const spec = typeof perso === 'string' ? { id: perso } : perso;
    const uid = prendre(spec.id);
    const c = s.cards[uid];
    c.faceUp = true;
    c.rested = !!spec.inclinee;
    c.playedTurn = spec.nouveau ? tour : Math.max(0, tour - 2);
    z.characters.push(uid);
  }
  for (const id of camp.soutiens ?? []) z.support.push(prendre(id));
  for (const id of camp.defausse ?? []) {
    const uid = prendre(id);
    s.cards[uid].faceUp = true;
    z.trash.push(uid);
  }
  if (camp.main) z.hand = camp.main.map(prendre);
  else z.hand = z.deck.splice(0, 5);
  z.chakra.forEach((uid, i) => {
    s.cards[uid].faceUp = i >= (camp.chakraCaches ?? 0);
  });
  for (const uid of [...z.leader, ...z.summon]) s.cards[uid].rested = false;
  if (camp.leaderIncline) s.cards[z.leader[0]].rested = true;
  if (camp.vie !== undefined) pl.life = camp.vie;
  pl.normalSummons = undefined;
  pl.chakraLockUntil = undefined;
}

/** Position préparée d'une leçon, à partir d'une partie lancée. */
export function arranger(a: Arrangement): GameState {
  const s = cloneData(partieLancee());
  s.turn = { ...s.turn, number: a.tour, activePlayer: a.tour % 2 ? MOI : LUI, phase: 'main' };
  s.battle = undefined;
  s.window = undefined;
  s.pending = undefined;
  s.chain = [];
  rangerCamp(s, MOI, a.moi ?? {}, a.tour);
  rangerCamp(s, LUI, a.lui ?? {}, a.tour);
  s.log = [{ seq: s.seq, player: null, text: `leçon : tour ${a.tour}, position préparée` }];
  return s;
}

/** UID d'un exemplaire (identifiant imprimé) dans une zone d'un joueur ; le premier trouvé. */
export function uidDe(s: GameState, p: PlayerId, cardId: string, zone?: ZoneId): string | undefined {
  const zones = s.players[p].zones;
  // Sans zone : la carte la plus visible d'abord (en jeu, puis Soutiens, main… le deck en dernier).
  const ordre: ZoneId[] = ['characters', 'leader', 'support', 'hand', 'trash', 'exclusion', 'chakra', 'summon', 'deck'];
  const liste = zone ? zones[zone] : ordre.flatMap((z) => zones[z]);
  return liste.find((u) => s.cards[u]?.cardId === cardId);
}
