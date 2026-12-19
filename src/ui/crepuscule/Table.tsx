// Table de jeu « Crépuscule » : reprise de docs/maquettes/crepuscule-table.dc.html, branchée sur le
// moteur Naruto (src/game). Mode Libre : bac à sable à deux sur le même écran, tout se joue à la main.
//
// Disposition (scène 1280 × 720) : barre du haut ; rangée arrière adverse (Défausse · Deck, Soutiens,
// Chakra, Apparition · Leader) ; Personnages face à face autour du cercle d'encre ; compteur de Vie
// double au centre ; ta rangée arrière en ordre inversé en bas ; main adverse, détail de carte à
// gauche ; panneau « Riposte ! » et ta main à droite.
//
// Gestes : glisser-déposer entre zones (sur une carte adverse : attaquer), clic = détail,
// double-clic = incliner / redresser (Chakra et Soutiens : retourner), clic droit = menu.

import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode, type WheelEvent } from 'react';
import type { GameAction } from '../../game/actions';
import { newSeed } from '../../game/actions';
import { demoLockedDeck } from '../../game/catalog';
import { dispatch, undo, createSession, type Session } from '../../game/history';
import { createInitialState, currentPower, findCardLocation } from '../../game/reducer';
import type { GameState, PlayerId, ZoneId } from '../../game/types';
import { availableChakra, drawCountFor, mayMulligan, opponentOf } from '../../rules';
import {
  couleurCarte, CREAM, defDe, DOS, FOND_CARTE, fondVie, INK, JAUNE, ligneTypes, MOMENTS, monogramme, nomAffiche,
  prenom, soutienDe, teinteDos, teinteVie, textesDe, conditionDe, VERT, ORANGE,
} from './cartes';
import { Scene, useScene } from './Scene';
import { useAnimationsCartes } from './animations';
import { imageCarte, imageDos } from './images';
import { Dos, Recto } from './Visuels';

export const FOND_TABLE = 'linear-gradient(180deg,#2a2140 0%,#4a3a62 40%,#7a5a78 75%,#9c7078 100%)';

/** Joueur du bas (toi) et joueur du haut (adversaire). */
const MOI: PlayerId = 'p1';
const LUI: PlayerId = 'p2';

const DECK_MOI = 'demo-naruto';
const DECK_LUI = 'demo-sasuke';

/** Nouvelle partie Libre : decks de démo verrouillés, avant-partie prête pour les dés. */
export function nouvellePartie(): Session {
  let state = createInitialState({ p1: 'Toi', p2: 'Adversaire' });
  state = { ...state, settings: { ...state.settings, assisted: false } };
  let session = createSession(state);
  for (const [player, deckId] of [[MOI, DECK_MOI], [LUI, DECK_LUI]] as const) {
    const locked = demoLockedDeck(deckId, newSeed());
    if (locked) session = dispatch(session, { type: 'lockDeck', player, locked });
  }
  return createSession(session.state);
}

// ---------------------------------------------------------------------------------------------
// Petites aides

type Cible = { type: 'zone'; joueur: PlayerId; zone: ZoneId; index?: number } | { type: 'carte'; uid: string };

interface Glisse {
  uid: string;
  x0: number;
  y0: number;
  x: number;
  y: number;
  actif: boolean;
}

type ItemMenu = { libelle: string; action: () => void } | 'sep';

interface Menu {
  x: number;
  y: number;
  titre: string;
  items: ItemMenu[];
}

interface Attaque {
  attaquant: string;
  cible: string;
}

const PHASES: { id: GameState['turn']['phase']; label: string }[] = [
  { id: 'refresh', label: 'Refresh' },
  { id: 'draw', label: 'Pioche' },
  { id: 'main', label: 'Principale' },
  { id: 'end', label: 'Fin' },
];

const LIBELLES_ZONES: Record<ZoneId, string> = {
  leader: 'Leader',
  deck: 'Deck',
  hand: 'Main',
  characters: 'Personnages',
  support: 'Soutiens',
  chakra: 'Chakra',
  summon: 'Apparition',
  trash: 'Défausse',
  exclusion: 'Exclusion',
};

/** Angles d'un éventail de `n` cartes, de `de` à `a` degrés (valeurs exactes de la maquette pour 4 et 5). */
function angles(n: number, de: number, a: number, exact?: number[]): number[] {
  if (exact && exact.length === n) return exact;
  if (n <= 1) return [0];
  return Array.from({ length: n }, (_, i) => Math.round((de + ((a - de) * i) / (n - 1)) * 10) / 10);
}

// ---------------------------------------------------------------------------------------------

export function Table({ session, setSession, accueil }: { session: Session; setSession: (f: (s: Session) => Session) => void; accueil: () => void }) {
  return (
    <Scene fond={FOND_TABLE}>
      <Plateau session={session} setSession={setSession} accueil={accueil} />
    </Scene>
  );
}

function Plateau({ session, setSession, accueil }: { session: Session; setSession: (f: (s: Session) => Session) => void; accueil: () => void }) {
  const state = session.state;
  const { versScene } = useScene();
  const [choisie, setChoisie] = useState<string | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [pile, setPile] = useState<{ joueur: PlayerId; zone: ZoneId } | null>(null);
  const [attaque, setAttaque] = useState<Attaque | null>(null);
  const [glisse, setGlisse] = useState<Glisse | null>(null);
  const glisseRef = useRef<Glisse | null>(null);
  const apresGlisse = useRef(false);
  const racine = useRef<HTMLDivElement>(null);
  const calque = useRef<HTMLDivElement>(null);
  const departs = useRef(new Map<string, { x: number; y: number }>());
  useAnimationsCartes(racine, calque, state, departs);

  const act = (...actions: GameAction[]) => setSession((s) => actions.reduce((acc, a) => dispatch(acc, a), s));
  const annuler = () => setSession((s) => undo(s));

  const carte = (uid: string | undefined) => (uid ? state.cards[uid] : undefined);
  const def = (uid: string | undefined) => defDe(carte(uid)?.cardId);
  const zones = (p: PlayerId) => state.players[p].zones;
  const leaderDef = (p: PlayerId) => def(zones(p).leader[0]) ?? defDe(state.lobby.decks[p]?.leader);
  const couleurJoueur = (p: PlayerId) => leaderDef(p)?.color;

  // ----- Attaque (bac à sable) : déclaration, riposte éventuelle, puis dégâts -----

  const ripostes = (a: Attaque | null) => {
    if (!a) return [];
    const defenseur = carte(a.cible)?.owner;
    if (!defenseur) return [];
    const dispo = availableChakra(state, defenseur);
    return zones(defenseur).support
      .filter((uid) => !state.cards[uid].faceUp)
      .map((uid) => ({ uid, def: def(uid) }))
      .filter(({ def: d }) => d?.support && (d.support.timing === 'opponentAttack' || d.support.timing === 'quick'))
      .map(({ uid, def: d }) => ({ uid, def: d!, cout: d!.supportCost ?? 0, jouable: (d!.supportCost ?? 0) <= dispo }));
  };

  const resoudre = (a: Attaque) => {
    const cible = carte(a.cible);
    const at = findCardLocation(state, a.cible);
    if (!cible || !at) return;
    if (at.zone === 'leader') act({ type: 'changeLife', player: cible.owner, delta: -(def(a.attaquant)?.dmg ?? 0) });
    else act({ type: 'setDamage', uid: a.cible, value: cible.damage + currentPower(state, a.attaquant) });
  };

  const declarer = (attaquant: string, cible: string) => {
    act({ type: 'setRested', uid: attaquant, rested: true });
    const a = { attaquant, cible };
    setChoisie(attaquant);
    if (ripostes(a).some((r) => r.jouable)) setAttaque(a);
    else resoudre(a);
  };

  const passer = () => {
    if (!attaque) return;
    resoudre(attaque);
    setAttaque(null);
  };

  // ----- Déposer une carte -----

  const deposer = (uid: string, cible: Cible) => {
    const from = findCardLocation(state, uid);
    if (!from) return;
    if (cible.type === 'carte') {
      if (cible.uid === uid) return;
      const to = findCardLocation(state, cible.uid);
      if (!to) return;
      const attaquant = from.zone === 'characters' || from.zone === 'leader';
      const visee = to.zone === 'characters' || to.zone === 'leader';
      if (attaquant && visee && to.player !== from.player) {
        declarer(uid, cible.uid);
        return;
      }
      cible = { type: 'zone', joueur: to.player, zone: to.zone, index: to.index };
    }
    const { joueur, zone } = cible;
    if (from.player === joueur && from.zone === zone) {
      if (zone === 'hand') act({ type: 'reorderHand', player: joueur, uid, index: cible.index ?? zones(joueur).hand.length });
      else if (cible.index !== undefined && cible.index !== from.index) act({ type: 'moveCard', uid, to: { player: joueur, zone }, index: cible.index });
      return;
    }
    act({ type: 'moveCard', uid, to: { player: joueur, zone }, index: zone === 'deck' ? 0 : cible.index });
  };

  const cibleSous = (x: number, y: number, uid: string): Cible | null => {
    for (const el of document.elementsFromPoint(x, y)) {
      const h = el as HTMLElement;
      const c = h.dataset?.carte;
      if (c && c !== uid) return { type: 'carte', uid: c };
      const d = h.dataset?.drop;
      if (d) {
        const [joueur, zone] = d.split('|') as [PlayerId, ZoneId];
        let index: number | undefined;
        if (h.dataset.pas) {
          // Position d'arrivée dans une rangée (main, Personnages) d'après l'abscisse.
          const p = versScene(x, y);
          const r = h.getBoundingClientRect();
          const gauche = versScene(r.left, r.top).x;
          index = Math.max(0, Math.round((p.x - gauche - Number(h.dataset.marge ?? 0)) / Number(h.dataset.pas)));
        }
        return { type: 'zone', joueur, zone, index };
      }
    }
    return null;
  };

  useEffect(() => {
    const bouge = (e: PointerEvent) => {
      const g = glisseRef.current;
      if (!g) return;
      const actif = g.actif || Math.hypot(e.clientX - g.x0, e.clientY - g.y0) > 6;
      const next = { ...g, x: e.clientX, y: e.clientY, actif };
      glisseRef.current = next;
      if (actif) setGlisse(next);
    };
    const lache = (e: PointerEvent) => {
      const g = glisseRef.current;
      glisseRef.current = null;
      setGlisse(null);
      if (!g?.actif) return;
      apresGlisse.current = true;
      setTimeout(() => (apresGlisse.current = false), 0);
      const c = cibleSous(e.clientX, e.clientY, g.uid);
      if (c) {
        // La carte glisse depuis le point où elle a été lâchée.
        departs.current.set(g.uid, versScene(e.clientX, e.clientY));
        deposer(g.uid, c);
      }
    };
    window.addEventListener('pointermove', bouge);
    window.addEventListener('pointerup', lache);
    window.addEventListener('pointercancel', lache);
    return () => {
      window.removeEventListener('pointermove', bouge);
      window.removeEventListener('pointerup', lache);
      window.removeEventListener('pointercancel', lache);
    };
  });

  const commencerGlisse = (uid: string | undefined) => (e: ReactPointerEvent) => {
    if (!uid || e.button !== 0) return;
    glisseRef.current = { uid, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, actif: false };
  };

  // ----- Menus -----

  const ouvrirMenu = (e: { clientX: number; clientY: number; preventDefault: () => void }, titre: string, items: ItemMenu[]) => {
    e.preventDefault();
    const p = versScene(e.clientX, e.clientY);
    const hauteur = 44 + items.reduce((h, it) => h + (it === 'sep' ? 9 : 27), 0);
    setMenu({ x: Math.min(p.x, 1280 - 236), y: Math.max(4, Math.min(p.y, 720 - hauteur - 4)), titre, items });
  };

  const deplacements = (uid: string): ItemMenu[] => {
    const c = carte(uid);
    const at = findCardLocation(state, uid);
    if (!c || !at) return [];
    const p = c.owner;
    const vers = (zone: ZoneId, libelle: string, index?: number, faceUp?: boolean): ItemMenu => ({
      libelle,
      action: () => act({ type: 'moveCard', uid, to: { player: p, zone }, index, faceUp }),
    });
    const items: ItemMenu[] = [];
    if (at.zone !== 'hand') items.push(vers('hand', 'Vers la main'));
    if (at.zone !== 'trash') items.push(vers('trash', 'Vers la défausse'));
    if (at.zone !== 'exclusion') items.push(vers('exclusion', "Vers l'exclusion"));
    items.push(vers('deck', 'Sur le dessus du deck', 0), vers('deck', 'Sous le deck'));
    return items;
  };

  const menuCarte = (uid: string) => (e: { clientX: number; clientY: number; preventDefault: () => void }) => {
    const c = carte(uid);
    const at = findCardLocation(state, uid);
    if (!c || !at) return;
    setChoisie(uid);
    const d = def(uid);
    const items: ItemMenu[] = [];
    const incliner: ItemMenu = { libelle: c.rested ? 'Redresser' : 'Incliner', action: () => act({ type: 'setRested', uid, rested: !c.rested }) };
    const retourner: ItemMenu = { libelle: c.faceUp ? 'Retourner face cachée' : 'Retourner face visible', action: () => act({ type: 'flip', uid }) };
    switch (at.zone) {
      case 'hand':
        items.push(
          { libelle: 'Faire apparaître (carte Apparition)', action: () => act({ type: 'normalSummon', player: c.owner, uid }) },
          { libelle: 'Poser en Soutien, face cachée', action: () => act({ type: 'setSupport', player: c.owner, uid }) },
          { libelle: 'Poser en Personnage', action: () => act({ type: 'moveCard', uid, to: { player: c.owner, zone: 'characters' } }) },
          'sep',
        );
        break;
      case 'characters':
        items.push(
          incliner,
          { libelle: 'Dégâts +1', action: () => act({ type: 'setDamage', uid, value: c.damage + 1 }) },
          { libelle: 'Dégâts −1', action: () => act({ type: 'setDamage', uid, value: c.damage - 1 }) },
          { libelle: 'Soigner (0 dégât)', action: () => act({ type: 'setDamage', uid, value: 0 }) },
          { libelle: 'POW +1', action: () => act({ type: 'setPowerModifier', uid, value: c.powerModifier + 1 }) },
          { libelle: 'POW −1', action: () => act({ type: 'setPowerModifier', uid, value: c.powerModifier - 1 }) },
          retourner,
          'sep',
        );
        break;
      case 'leader':
        items.push(
          incliner,
          { libelle: '[Récupération] : Chakra face visible', action: () => act({ type: 'recovery', player: c.owner }) },
          { libelle: 'Vie +1', action: () => act({ type: 'changeLife', player: c.owner, delta: 1 }) },
          { libelle: 'Vie −1', action: () => act({ type: 'changeLife', player: c.owner, delta: -1 }) },
          { libelle: 'Vie −2', action: () => act({ type: 'changeLife', player: c.owner, delta: -2 }) },
        );
        break;
      case 'support':
        items.push(
          retourner,
          { libelle: 'Faire apparaître', action: () => act({ type: 'moveCard', uid, to: { player: c.owner, zone: 'characters' }, faceUp: true }) },
          'sep',
        );
        break;
      case 'chakra':
        items.push(
          retourner,
          { libelle: 'Tous face visible', action: () => act({ type: 'flipChakra', player: c.owner, count: 5, faceUp: true }) },
          { libelle: 'Tous face cachée', action: () => act({ type: 'flipChakra', player: c.owner, count: 5, faceUp: false }) },
        );
        break;
      case 'summon':
        items.push(incliner);
        break;
      default:
        items.push(retourner, 'sep');
    }
    if (at.zone !== 'chakra' && at.zone !== 'summon' && at.zone !== 'leader') items.push(...deplacements(uid));
    ouvrirMenu(e, nomAffiche(d), items);
  };

  const menuDeck = (p: PlayerId) => (e: { clientX: number; clientY: number; preventDefault: () => void }) =>
    ouvrirMenu(e, 'Deck', [
      { libelle: 'Piocher 1', action: () => act({ type: 'draw', player: p, count: 1 }) },
      { libelle: 'Piocher 2', action: () => act({ type: 'draw', player: p, count: 2 }) },
      { libelle: 'Mélanger', action: () => act({ type: 'shuffle', zone: { player: p, zone: 'deck' }, seed: newSeed() }) },
      { libelle: 'Défausser la carte du dessus', action: () => act({ type: 'mill', player: p, count: 1 }) },
      { libelle: 'Voir le deck', action: () => setPile({ joueur: p, zone: 'deck' }) },
    ]);

  const menuDefausse = (p: PlayerId) => (e: { clientX: number; clientY: number; preventDefault: () => void }) =>
    ouvrirMenu(e, 'Défausse', [
      { libelle: 'Voir la défausse', action: () => setPile({ joueur: p, zone: 'trash' }) },
      { libelle: "Voir l'exclusion", action: () => setPile({ joueur: p, zone: 'exclusion' }) },
    ]);

  const menuVie = (p: PlayerId) => (e: { clientX: number; clientY: number; preventDefault: () => void }) =>
    ouvrirMenu(e, `${prenom(leaderDef(p))} · Vie`, [
      { libelle: 'Vie −1', action: () => act({ type: 'changeLife', player: p, delta: -1 }) },
      { libelle: 'Vie −2', action: () => act({ type: 'changeLife', player: p, delta: -2 }) },
      { libelle: 'Vie −3', action: () => act({ type: 'changeLife', player: p, delta: -3 }) },
      { libelle: 'Vie +1', action: () => act({ type: 'changeLife', player: p, delta: 1 }) },
      { libelle: 'Vie +2', action: () => act({ type: 'changeLife', player: p, delta: 2 }) },
      { libelle: `Remettre à ${state.players[p].lifeMax}`, action: () => act({ type: 'setLife', player: p, value: state.players[p].lifeMax }) },
    ]);

  const menuPartie = (e: { clientX: number; clientY: number; preventDefault: () => void }) =>
    ouvrirMenu(e, 'Partie', [
      { libelle: 'Redresser les cartes du joueur actif', action: () => act({ type: 'readyAll', player: state.turn.activePlayer }) },
      { libelle: 'Trier ta main', action: () => act({ type: 'sortHand', player: MOI }) },
      'sep',
      { libelle: 'Nouvelle partie', action: () => { setAttaque(null); setChoisie(null); setSession(() => nouvellePartie()); } },
      { libelle: "Retour à l'accueil", action: accueil },
    ]);

  // ----- Clavier -----

  useEffect(() => {
    const surTouche = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        annuler();
      } else if (e.key === ' ' || e.code === 'Space') {
        if (attaque) {
          e.preventDefault();
          passer();
        }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        if (menu) setMenu(null);
        else if (pile) setPile(null);
        else if (attaque) setAttaque(null);
        else accueil();
      }
    };
    window.addEventListener('keydown', surTouche);
    return () => window.removeEventListener('keydown', surTouche);
  });

  // L'attaque disparaît si une des cartes quitte le terrain (Annuler, déplacement…).
  useEffect(() => {
    if (!attaque) return;
    const ok = [attaque.attaquant, attaque.cible].every((uid) => {
      const at = findCardLocation(state, uid);
      return at && (at.zone === 'characters' || at.zone === 'leader');
    });
    if (!ok) setAttaque(null);
  }, [state, attaque]);

  // ----- Gestes communs d'une carte -----

  const gestes = (uid: string | undefined, double?: () => void, face?: boolean) => ({
    'data-carte': uid,
    'data-face': face === undefined ? undefined : face ? '1' : '0',
    onPointerDown: commencerGlisse(uid),
    onClick: () => {
      if (!apresGlisse.current && uid) setChoisie(uid);
    },
    onDoubleClick: double,
    onContextMenu: uid ? menuCarte(uid) : undefined,
  });

  const basculer = (uid: string) => () => {
    const c = carte(uid);
    if (c) act({ type: 'setRested', uid, rested: !c.rested });
  };
  const retourner = (uid: string) => () => act({ type: 'flip', uid });

  // ----- Rangées arrière -----

  interface Tuile {
    cle: string;
    w?: number;
    h?: number;
    bg: string;
    bd: string;
    tf?: string;
    sh?: string;
    fg?: string;
    glyph?: string;
    gs?: number;
    txt?: string;
    props?: Record<string, unknown>;
    titre?: string;
    /** Image locale qui remplace le symbole et le texte. */
    img?: string;
  }

  const fondImage = (url: string | undefined, sinon: string) => (url ? `center / cover no-repeat url("${url}"), ${sinon}` : sinon);

  const dos = (cle: string, ring: string, props?: Record<string, unknown>): Tuile => ({ cle, bg: DOS, bd: '3px solid ' + CREAM, glyph: '◎', fg: ring, gs: 24, props, img: imageDos() });
  const vide = (cle: string): Tuile => ({ cle, bg: 'transparent', bd: '2px dashed rgba(255,244,222,.3)' });
  const lueurChoisie = (uid: string, sh?: string) => (uid === choisie ? '0 0 16px rgba(247,162,27,.9)' : sh);

  const soutiens = (p: PlayerId): Tuile[] => {
    const uids = zones(p).support;
    const tuiles: Tuile[] = uids.map((uid) => {
      const c = state.cards[uid];
      const props = gestes(uid, retourner(uid), c.faceUp);
      if (!c.faceUp) return { ...dos(uid, '#f08a2c', props), sh: lueurChoisie(uid) };
      const d = def(uid);
      return { cle: uid, bg: couleurCarte(d), bd: '3px solid ' + CREAM, glyph: monogramme(d), gs: 22, txt: soutienDe(d)?.nom ?? nomAffiche(d), sh: lueurChoisie(uid), props, img: imageCarte(c.cardId) };
    });
    for (let i = uids.length; i < 5; i++) tuiles.push(vide(`vide-s${i}`));
    return tuiles;
  };

  // Chakra disponibles d'abord, dépensés ensuite (comme sur la maquette).
  const chakras = (p: PlayerId): Tuile[] =>
    [...zones(p).chakra].sort((a, b) => Number(state.cards[b].faceUp) - Number(state.cards[a].faceUp)).map((uid) => {
      const props = gestes(uid, retourner(uid), state.cards[uid].faceUp);
      if (state.cards[uid].faceUp) {
        return { cle: uid, bg: CREAM, bd: '3px solid #f28a1d', glyph: '気', fg: '#e2471c', gs: 28, sh: uid === choisie ? '0 0 16px rgba(247,162,27,.9)' : '0 0 12px rgba(79,212,232,.8)', props, img: imageCarte(state.cards[uid].cardId) };
      }
      return { ...dos(uid, '#4fd4e8', props), sh: lueurChoisie(uid) };
    });

  const piles = (p: PlayerId, ordre: 'defausse-deck' | 'deck-defausse'): Tuile[] => {
    const z = zones(p);
    const dessus = z.deck[0];
    const derniere = z.trash[z.trash.length - 1];
    const deck: Tuile = {
      cle: 'deck', w: 74, h: 104, bg: fondImage(imageDos(), DOS), bd: '3px solid ' + CREAM, glyph: String(z.deck.length), gs: 24, txt: 'deck',
      titre: 'Deck : double-clic pour piocher, clic droit pour le menu',
      props: {
        'data-drop': `${p}|deck`,
        'data-pile': `${p}|deck`,
        onPointerDown: commencerGlisse(dessus),
        onDoubleClick: () => act({ type: 'draw', player: p, count: 1 }),
        onContextMenu: menuDeck(p),
      },
    };
    const defausse: Tuile = {
      cle: 'defausse', w: 74, h: 104, bg: fondImage(imageCarte(carte(derniere)?.cardId), DOS), bd: '3px solid ' + CREAM, glyph: String(z.trash.length), gs: 24, txt: 'défausse',
      titre: 'Défausse : clic pour la voir',
      props: {
        'data-drop': `${p}|trash`,
        'data-pile': `${p}|trash`,
        onPointerDown: commencerGlisse(derniere),
        onClick: () => !apresGlisse.current && setPile({ joueur: p, zone: 'trash' }),
        onContextMenu: menuDefausse(p),
      },
    };
    return ordre === 'defausse-deck' ? [defausse, deck] : [deck, defausse];
  };

  const apparition = (p: PlayerId): Tuile | null => {
    const uid = zones(p).summon[0];
    const c = carte(uid);
    if (!uid || !c) return null;
    return {
      cle: uid, w: 74, h: 104, bg: DOS, bd: '3px solid #f6c23a', glyph: '召', fg: '#f6c23a', gs: 22,
      tf: c.rested ? 'rotate(90deg) scale(.78)' : 'none', txt: c.rested ? 'utilisée' : 'prête', sh: lueurChoisie(uid),
      props: { ...gestes(uid, basculer(uid), true), 'data-drop': `${p}|summon` }, img: imageCarte(c.cardId),
    };
  };

  const leader = (p: PlayerId): Tuile | null => {
    const uid = zones(p).leader[0];
    const c = carte(uid);
    if (!uid || !c) return null;
    const d = def(uid);
    const moi = p === MOI;
    return {
      cle: uid, w: 74, h: 104, bg: couleurCarte(d), bd: moi ? '3px solid #f7c21b' : '3px solid ' + CREAM,
      sh: moi || uid === choisie ? '0 0 18px rgba(247,194,27,.8)' : undefined, glyph: monogramme(d), gs: 26,
      txt: `${prenom(d)} · Leader`, tf: c.rested ? 'rotate(90deg) scale(.78)' : 'none',
      props: { ...gestes(uid, basculer(uid), true), 'data-drop': `${p}|leader` }, img: imageCarte(c.cardId),
    };
  };

  interface Groupe {
    cle: string;
    label: ReactNode;
    tuiles: Tuile[];
    drop?: string;
  }

  const rangee = (p: PlayerId): Groupe[] => {
    const z = zones(p);
    const up = z.chakra.filter((uid) => state.cards[uid].faceUp).length;
    const exclusion = z.exclusion.length > 0 && (
      <span className="crep-lien" onClick={() => setPile({ joueur: p, zone: 'exclusion' })}> · Excl. {z.exclusion.length}</span>
    );
    const g = {
      piles: (ordre: 'defausse-deck' | 'deck-defausse'): Groupe => ({
        cle: 'piles',
        label: <>{ordre === 'defausse-deck' ? 'Défausse · Deck' : 'Deck · Défausse'}{exclusion}</>,
        tuiles: piles(p, ordre),
      }),
      soutiens: { cle: 'soutiens', label: `Soutiens ${z.support.length}/5`, tuiles: soutiens(p), drop: `${p}|support` },
      chakra: { cle: 'chakra', label: `Chakra ${up}/${z.chakra.length || 5}`, tuiles: chakras(p), drop: `${p}|chakra` },
      chefs: (ordre: 'app-leader' | 'leader-app'): Groupe => {
        const a = apparition(p);
        const l = leader(p);
        const tuiles = (ordre === 'app-leader' ? [a, l] : [l, a]).filter((t): t is Tuile => !!t);
        return { cle: 'chefs', label: ordre === 'app-leader' ? 'Apparition · Leader' : 'Leader · Apparition', tuiles };
      },
    };
    return p === LUI ? [g.piles('defausse-deck'), g.soutiens, g.chakra, g.chefs('app-leader')] : [g.chefs('leader-app'), g.chakra, g.soutiens, g.piles('deck-defausse')];
  };

  const rendreRangee = (p: PlayerId, top: number) => (
    <div style={{ position: 'absolute', left: 0, top, width: 1280, display: 'flex', justifyContent: 'center', gap: 28, alignItems: 'flex-start', pointerEvents: 'none' }}>
      {rangee(p).map((g) => (
        <div key={g.cle} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3, pointerEvents: 'auto' }}>
          <div data-drop={g.drop} style={{ display: 'flex', gap: 8, alignItems: 'center', height: 104 }}>
            {g.tuiles.map((it) => (
              <div
                key={it.cle}
                title={it.titre}
                className={it.props ? 'crep-tuile' : undefined}
                {...(it.props ?? {})}
                style={{
                  width: it.w ?? 62, height: it.h ?? 86, boxSizing: 'border-box', borderRadius: 7, background: it.bg, border: it.bd,
                  transform: it.tf ?? 'none', boxShadow: it.sh ?? 'none', color: it.fg ?? CREAM, display: 'flex', flexDirection: 'column',
                  alignItems: 'center', justifyContent: 'center', gap: 3, transition: 'transform .35s cubic-bezier(.2,.8,.2,1), box-shadow .2s',
                  overflow: it.img ? 'hidden' : undefined, textShadow: it.bg.includes('url(') ? '0 0 4px #140e16, 0 0 8px #140e16' : undefined,
                }}
              >
                {it.img ? (
                  <img src={it.img} alt="" draggable={false} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block', pointerEvents: 'none' }} />
                ) : (
                  <>
                    <div style={{ fontSize: it.gs ?? 22, lineHeight: 1 }}>{it.glyph ?? ''}</div>
                    <div style={{ fontSize: 10, lineHeight: 1.1, textAlign: 'center', maxWidth: (it.w ?? 62) - 8, overflow: 'hidden', overflowWrap: 'anywhere' }}>{it.txt ?? ''}</div>
                  </>
                )}
              </div>
            ))}
          </div>
          <div style={{ fontSize: 11, color: '#fff4c4' }}>{g.label}</div>
        </div>
      ))}
    </div>
  );

  // ----- Personnages -----

  const surbrillance = (uid: string) => uid === choisie || uid === attaque?.attaquant || uid === attaque?.cible;

  const rendreTerrain = (p: PlayerId, top: number) => {
    const uids = zones(p).characters;
    const places = Math.max(5, uids.length);
    const largeur = places * 90 + (places - 1) * 14;
    return (
      <div
        data-drop={`${p}|characters`}
        data-pas={104}
        data-marge={45}
        style={{ position: 'absolute', left: 640 - largeur / 2, top, display: 'flex', gap: 14 }}
      >
        {Array.from({ length: places }, (_, i) => {
          const uid = uids[i];
          const c = carte(uid);
          if (!uid || !c) {
            return (
              <div key={`vide-${i}`} style={{ width: 90, height: 126, position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <div style={{ width: 86, height: 122, borderRadius: 8, border: '2px dashed rgba(255,244,222,.3)' }} />
              </div>
            );
          }
          const d = def(uid);
          const vif = surbrillance(uid);
          return (
            <div key={uid} style={{ width: 90, height: 126, position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              {c.faceUp ? (
                <div
                  className="crep-tuile"
                  {...gestes(uid, basculer(uid), true)}
                  style={{
                    width: 90, height: 126, flexShrink: 0, boxSizing: 'border-box', borderRadius: 8, background: FOND_CARTE, position: 'relative',
                    border: `3px solid ${vif ? '#f7c21b' : CREAM}`, boxShadow: vif ? '0 0 16px rgba(247,162,27,.9)' : 'none', overflow: 'hidden',
                    transform: c.rested ? 'rotate(90deg) scale(.8)' : 'none', display: 'flex', flexDirection: 'column', transition: 'transform .35s cubic-bezier(.2,.8,.2,1), box-shadow .2s',
                  }}
                >
                  <Recto cardId={c.cardId} taille="moyenne" pow={currentPower(state, uid)} />
                </div>
              ) : (
                <div
                  className="crep-tuile"
                  {...gestes(uid, basculer(uid), false)}
                  style={{
                    width: 90, height: 126, boxSizing: 'border-box', borderRadius: 8, background: DOS, border: `3px solid ${vif ? '#f7c21b' : CREAM}`,
                    boxShadow: vif ? '0 0 16px rgba(247,162,27,.9)' : 'none', transform: c.rested ? 'rotate(90deg) scale(.8)' : 'none', overflow: 'hidden',
                    display: 'flex', flexDirection: 'column', transition: 'transform .35s cubic-bezier(.2,.8,.2,1), box-shadow .2s',
                  }}
                >
                  <Dos teinte={teinteDos(couleurJoueur(p))} taille={30} />
                </div>
              )}
              {c.damage > 0 && (
                <div
                  style={{
                    position: 'absolute', right: -8, top: -8, width: 32, height: 32, borderRadius: '50%', background: '#c8201c', border: '2px solid #fff4de',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 13, pointerEvents: 'none',
                    boxShadow: d?.hp !== undefined && c.damage >= d.hp ? '0 0 12px rgba(255,60,40,.95)' : 'none',
                  }}
                >
                  −{c.damage}
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  };

  // ----- Compteur de Vie -----

  const vie = (p: PlayerId) => state.players[p].life;
  const molette = (p: PlayerId) => (e: WheelEvent) => act({ type: 'changeLife', player: p, delta: e.deltaY < 0 ? 1 : -1 });

  const compteurVie = (
    <>
      <div
        style={{
          position: 'absolute', left: 588, top: 312, width: 104, height: 104, borderRadius: '50%', border: '4px solid #fff4de', overflow: 'hidden',
          boxShadow: '0 0 24px rgba(247,162,27,.55)', display: 'flex', flexDirection: 'column',
        }}
      >
        <div
          className="crep-vie"
          title="Vie adverse : clic droit ou molette pour changer"
          onContextMenu={menuVie(LUI)}
          onClick={menuVie(LUI)}
          onWheel={molette(LUI)}
          style={{ height: 50, background: fondVie(couleurJoueur(LUI)), display: 'flex', alignItems: 'flex-end', justifyContent: 'center', fontSize: 34, lineHeight: 1 }}
        >
          {vie(LUI)}
        </div>
        <div style={{ height: 2, background: '#fff4de' }} />
        <div
          className="crep-vie"
          title="Ta Vie : clic droit ou molette pour changer"
          onContextMenu={menuVie(MOI)}
          onClick={menuVie(MOI)}
          onWheel={molette(MOI)}
          style={{ flexGrow: 1, background: fondVie(couleurJoueur(MOI)), display: 'flex', alignItems: 'flex-start', justifyContent: 'center', fontSize: 34, lineHeight: 1.1, color: '#fff' }}
        >
          {vie(MOI)}
        </div>
      </div>
      <div style={{ position: 'absolute', left: 700, top: 322, fontSize: 12, color: teinteVie(couleurJoueur(LUI)) }}>{prenom(leaderDef(LUI))} · Vie</div>
      <div style={{ position: 'absolute', left: 700, top: 386, fontSize: 12, color: teinteVie(couleurJoueur(MOI)) }}>{prenom(leaderDef(MOI))} · Vie</div>
    </>
  );

  // ----- Mains -----

  const mainAdverse = (() => {
    const uids = zones(LUI).hand;
    const n = uids.length;
    const pas = n <= 5 ? 56 : Math.max(12, 250 / (n - 1));
    const rot = angles(n, 6, -6, [6, 3, 0, -3, -6]);
    return (
      <div data-drop={`${LUI}|hand`} data-pas={pas} data-marge={10} style={{ position: 'absolute', left: 24, top: 168, width: 330, height: 124 }}>
        <div style={{ position: 'absolute', left: 0, top: 0, fontSize: 11, color: '#cfe0ff' }}>Main adverse · {n}</div>
        {uids.map((uid, i) => (
          <div
            key={uid}
            className="crep-tuile crep-main-carte"
            {...gestes(uid, undefined, false)}
            style={{
              position: 'absolute', left: 10 + i * pas, top: 18, width: 70, height: 98, boxSizing: 'border-box', borderRadius: 7, background: DOS,
              border: `3px solid ${uid === choisie ? '#f7c21b' : '#fff4de'}`, ['--rot' as string]: `${rot[i]}deg`, boxShadow: '0 6px 12px rgba(10,5,15,.5)',
              display: 'flex', flexDirection: 'column', overflow: 'hidden',
            } as CSSProperties}
          >
            <Dos teinte={teinteDos(couleurJoueur(LUI))} />
          </div>
        ))}
      </div>
    );
  })();

  const maMain = (() => {
    const uids = zones(MOI).hand;
    const n = uids.length;
    const pas = n <= 4 ? 74 : Math.max(12, 232 / (n - 1));
    const rot = angles(n, -7, 7, [-7, -2, 2, 7]);
    return (
      <div data-drop={`${MOI}|hand`} data-pas={pas} data-marge={14} style={{ position: 'absolute', left: 930, top: 420, width: 330, height: 140 }}>
        <div style={{ position: 'absolute', left: 0, top: -2, fontSize: 11, color: '#fff4c4' }}>Ta main · {n}</div>
        {uids.map((uid, i) => {
          return (
            <div
              key={uid}
              className="crep-tuile crep-main-carte"
              {...gestes(uid, undefined, true)}
              style={{
                position: 'absolute', left: 14 + i * pas, top: 16, width: 84, height: 118, boxSizing: 'border-box', borderRadius: 8, background: FOND_CARTE,
                border: `3px solid ${uid === choisie ? '#f7c21b' : '#fff4de'}`, ['--rot' as string]: `${rot[i]}deg`, boxShadow: '0 8px 16px rgba(10,5,15,.5)',
                overflow: 'hidden', display: 'flex', flexDirection: 'column',
              } as CSSProperties}
            >
              <Recto cardId={state.cards[uid].cardId} />
            </div>
          );
        })}
      </div>
    );
  })();

  // ----- Détail de carte -----

  const detail = (() => {
    const uid = choisie && state.cards[choisie] ? choisie : zones(MOI).leader[0];
    const c = carte(uid);
    const d = c ? def(uid) : leaderDef(MOI);
    if (!d) return null;
    const col = couleurCarte(d);
    const s = soutienDe(d);
    const estLeader = d.type === 'Leader';
    const stats = d.type === 'Chakra' || d.type === 'Summon' ? null : [d.dmg ?? '–', c ? currentPower(state, uid!) : d.pow ?? '–', estLeader ? state.players[c?.owner ?? MOI].life : d.hp ?? '–'];
    const cond = conditionDe(d);
    return (
      <div
        style={{
          position: 'absolute', left: 24, top: 316, width: 330, height: 226, boxSizing: 'border-box', borderRadius: 14, background: 'rgba(20,14,22,.72)',
          border: '2px solid rgba(255,244,222,.3)', padding: 12, display: 'flex', gap: 12,
        }}
      >
        <div style={{ width: 140, height: 198, flexShrink: 0, boxSizing: 'border-box', borderRadius: 10, background: FOND_CARTE, border: '3px solid #fff4de', overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
          {imageCarte(d.id) ? (
            <img src={imageCarte(d.id)} alt={nomAffiche(d)} draggable={false} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
          ) : (
          <>
          <div style={{ background: col, padding: '6px 8px', fontSize: 15, lineHeight: 1.1 }}>{nomAffiche(d)}</div>
          <div style={{ fontSize: 10, padding: '3px 8px', color: '#fff4c4' }}>{ligneTypes(d)}</div>
          <div style={{ flexGrow: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 50, color: col }}>{monogramme(d)}</div>
          {stats && (
            <div style={{ display: 'flex', justifyContent: 'space-around', fontSize: 15, padding: '6px 0', background: INK }}>
              <span>{stats[0]}</span>
              <span style={{ color: JAUNE }}>{stats[1]}</span>
              <span style={{ color: VERT }}>{stats[2]}</span>
            </div>
          )}
          </>
          )}
        </div>
        <div className="crep-defile" style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 11, lineHeight: 1.35, minWidth: 0, overflowY: 'auto' }}>
          {stats && (
            <div style={{ color: '#fff4c4' }}>
              {estLeader ? 'DMG · POW · Vie' : 'DMG · POW · HP'}
              {imageCarte(d.id) ? ` : ${stats.join(' · ')}` : ''}
            </div>
          )}
          {s && d.support && (
            <div style={{ padding: 7, borderRadius: 8, background: '#3a2236', border: '1px solid #f08a2c', flexShrink: 0 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', color: JAUNE }}>
                <span>Soutien</span>
                <span>coût {d.supportCost ?? 0}</span>
              </div>
              <div style={{ fontSize: 12, margin: '3px 0' }}>{s.nom}</div>
              <div style={{ color: '#fff4c4' }}>{MOMENTS[d.support.timing]}</div>
              <div style={{ marginTop: 3 }}>{s.texte}</div>
            </div>
          )}
          {cond && (
            <div style={{ padding: 7, borderRadius: 8, background: '#2b2034', border: '1px solid rgba(255,244,222,.35)', flexShrink: 0 }}>
              <div style={{ color: JAUNE }}>Conditions d'apparition</div>
              <div style={{ marginTop: 3 }}>{cond}</div>
            </div>
          )}
          {textesDe(d).map((t, i) => (
            <div key={i} style={{ flexShrink: 0 }}>{t}</div>
          ))}
          {c && c.damage > 0 && <div style={{ color: '#ff8a7a', flexShrink: 0 }}>Dégâts : {c.damage}</div>}
        </div>
      </div>
    );
  })();

  // ----- Riposte -----

  const panneauRiposte = (() => {
    if (!attaque) return null;
    const cible = carte(attaque.cible);
    if (!cible) return null;
    const defenseur = cible.owner;
    const at = findCardLocation(state, attaque.cible);
    const surLeader = at?.zone === 'leader';
    const a = def(attaque.attaquant);
    const liste = ripostes(attaque).slice(0, 3);
    return (
      <div
        style={{
          position: 'absolute', left: 926, top: 166, width: 330, height: 248, boxSizing: 'border-box', borderRadius: 14, background: INK, border: '3px solid #f28a1d',
          padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 6, boxShadow: '0 0 30px rgba(242,138,29,.35)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
          <div style={{ fontSize: 26, lineHeight: 1, background: 'linear-gradient(100deg,#e2471c,#f7d21b)', WebkitBackgroundClip: 'text', backgroundClip: 'text', color: 'transparent' }}>Riposte !</div>
          <div style={{ fontSize: 11, color: '#fff4c4' }}>Chakra dispo : {availableChakra(state, defenseur)}</div>
        </div>
        <div style={{ fontSize: 11, color: '#fff' }}>
          {nomAffiche(a)} attaque {surLeader ? 'ton Leader' : nomAffiche(def(attaque.cible))} · {surLeader ? `DMG ${a?.dmg ?? 0}` : `POW ${currentPower(state, attaque.attaquant)}`}
        </div>
        {liste.map((r) => {
          const s = soutienDe(r.def);
          return (
            <button
              key={r.uid}
              className="crep-riposte"
              disabled={!r.jouable}
              onClick={() => {
                setChoisie(r.uid);
                act({ type: 'flipChakra', player: defenseur, count: r.cout, faceUp: false }, { type: 'flip', uid: r.uid });
              }}
              style={{
                display: 'flex', alignItems: 'center', gap: 8, textAlign: 'left', height: 38, padding: '0 8px', borderRadius: 9,
                border: `2px solid ${r.jouable ? JAUNE : 'rgba(255,244,222,.35)'}`, background: FOND_CARTE, color: '#fff', opacity: r.jouable ? 1 : 0.6,
              }}
            >
              <span style={{ width: 24, height: 24, flexShrink: 0, borderRadius: '50%', background: ORANGE, color: INK, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 13 }}>{r.cout}</span>
              <span style={{ fontSize: 12, flexGrow: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s?.nom}</span>
              <span style={{ fontSize: 10, color: '#fff4c4', flexShrink: 0 }}>{nomAffiche(r.def)}</span>
            </button>
          );
        })}
        <button onClick={passer} style={{ marginTop: 'auto', height: 30, borderRadius: 9, border: '2px solid #fff4de', background: 'transparent', color: '#fff', fontSize: 13 }}>
          Passer · Espace
        </button>
      </div>
    );
  })();

  // ----- Avant-partie : dés, choix du premier joueur, mulligan du second -----

  const avantPartie = (() => {
    const lobby = state.lobby;
    if (state.turn.firstPlayer) return null;
    const nom = (p: PlayerId) => (p === MOI ? 'Toi' : 'Adversaire');
    let titre = 'Les dés !';
    let cartesMain: string[] = [];
    let texte: ReactNode = `${nomAffiche(leaderDef(MOI))} contre ${nomAffiche(leaderDef(LUI))} · decks de démo de 30 cartes. Le plus haut dé choisit qui commence.`;
    let boutons: { libelle: string; action: () => void; principal?: boolean }[] = [];
    if (!lobby.dice) {
      boutons = [
        {
          libelle: 'Lancer les dés',
          principal: true,
          action: () => {
            const a = 1 + Math.floor(Math.random() * 6);
            let b = 1 + Math.floor(Math.random() * 6);
            while (b === a) b = 1 + Math.floor(Math.random() * 6);
            act({ type: 'rollDice', p1: a, p2: b });
          },
        },
      ];
    } else if (!lobby.startingPlayer) {
      const g = lobby.dice.first;
      titre = `${nom(g)} : ${Math.max(lobby.dice.p1, lobby.dice.p2)} !`;
      texte = `Dés : Toi ${lobby.dice.p1} · Adversaire ${lobby.dice.p2}. ${g === MOI ? 'Tu choisis' : "L'adversaire choisit"} qui commence.`;
      boutons = [
        { libelle: g === MOI ? 'Je commence' : "L'adversaire commence", principal: true, action: () => act({ type: 'chooseFirst', player: g, first: g }) },
        { libelle: g === MOI ? "L'adversaire commence" : 'Tu commences', action: () => act({ type: 'chooseFirst', player: g, first: opponentOf(g) }) },
      ];
    } else {
      const second = ([MOI, LUI] as PlayerId[]).find((p) => !lobby.mulligan?.[p] && mayMulligan(state, p)) ?? opponentOf(lobby.startingPlayer);
      titre = 'Mulligan ?';
      cartesMain = zones(second).hand;
      texte = (
        <>
          {nom(lobby.startingPlayer)} {lobby.startingPlayer === MOI ? 'commences' : 'commence'}. {nom(second)} : garder cette main ou en piocher une nouvelle (une fois) ?
        </>
      );
      boutons = [
        { libelle: 'Garder', principal: true, action: () => act({ type: 'mulligan', player: second, redraw: false, seed: newSeed() }) },
        { libelle: 'Nouvelle main', action: () => act({ type: 'mulligan', player: second, redraw: true, seed: newSeed() }) },
      ];
    }
    // Main du mulligan en cartes : 84 × 118, éventail léger ; clic = détail (panneau de gauche).
    const pasMain = 92;
    const largeur = Math.max(420, Math.min(820, cartesMain.length * pasMain + 40));
    const rotMain = angles(cartesMain.length, -5, 5);
    return (
      <div
        style={{
          position: 'absolute', left: 640 - largeur / 2, top: cartesMain.length ? 168 : 250, width: largeur, boxSizing: 'border-box', borderRadius: 14, background: INK, border: '3px solid #f28a1d',
          padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10, boxShadow: '0 0 30px rgba(242,138,29,.35)',
        }}
      >
        <div style={{ fontSize: 30, lineHeight: 1, background: 'linear-gradient(100deg,#e2471c,#f7d21b)', WebkitBackgroundClip: 'text', backgroundClip: 'text', color: 'transparent' }}>{titre}</div>
        <div style={{ fontSize: 12, lineHeight: 1.4, color: '#fff' }}>{texte}</div>
        {cartesMain.length > 0 && (
          <div style={{ display: 'flex', justifyContent: 'center', gap: pasMain - 84, padding: '6px 0 10px' }}>
            {cartesMain.map((uid, i) => (
              <div
                key={uid}
                className="crep-main-carte"
                data-carte={uid}
                data-face="1"
                title={nomAffiche(def(uid))}
                onClick={() => setChoisie(uid)}
                style={{
                  position: 'relative', width: 84, height: 118, flexShrink: 0, boxSizing: 'border-box', borderRadius: 8, background: FOND_CARTE, cursor: 'pointer',
                  border: `3px solid ${uid === choisie ? '#f7c21b' : '#fff4de'}`, ['--rot' as string]: `${rotMain[i]}deg`, boxShadow: '0 8px 16px rgba(10,5,15,.5)',
                  overflow: 'hidden', display: 'flex', flexDirection: 'column',
                } as CSSProperties}
              >
                <Recto cardId={state.cards[uid].cardId} />
              </div>
            ))}
          </div>
        )}
        <div style={{ display: 'flex', gap: 10 }}>
          {boutons.map((b) => (
            <button
              key={b.libelle}
              onClick={b.action}
              style={
                b.principal
                  ? { flexGrow: 1, fontSize: 14, height: 34, borderRadius: 9, border: 0, background: 'linear-gradient(100deg,#e2471c,#f7a21b)', color: '#1b1320' }
                  : { flexGrow: 1, fontSize: 14, height: 34, borderRadius: 9, border: '2px solid #fff4de', background: 'transparent', color: '#fff' }
              }
            >
              {b.libelle}
            </button>
          ))}
        </div>
      </div>
    );
  })();

  // ----- Visionneuse de pile (défausse, deck, exclusion) -----

  const visionneuse = (() => {
    if (!pile) return null;
    const uids = zones(pile.joueur)[pile.zone];
    const proprio = pile.joueur === MOI ? '' : ' adverse';
    return (
      <div
        style={{
          position: 'absolute', left: 380, top: 120, width: 620, height: 440, boxSizing: 'border-box', borderRadius: 14, background: 'rgba(20,14,22,.95)',
          border: '3px solid #f28a1d', padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 10, boxShadow: '0 0 30px rgba(242,138,29,.35)',
          opacity: glisse ? 0.25 : 1, pointerEvents: glisse ? 'none' : 'auto',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
          <div style={{ fontSize: 26, lineHeight: 1, background: 'linear-gradient(100deg,#e2471c,#f7d21b)', WebkitBackgroundClip: 'text', backgroundClip: 'text', color: 'transparent' }}>
            {LIBELLES_ZONES[pile.zone]}{proprio}
          </div>
          <div style={{ fontSize: 11, color: '#fff4c4', flexGrow: 1 }}>
            {uids.length} carte{uids.length > 1 ? 's' : ''}{pile.zone === 'deck' ? ' · du dessus vers le dessous' : ''} · glisse une carte vers une zone
          </div>
          {pile.zone === 'deck' && (
            <button
              onClick={() => act({ type: 'shuffle', zone: { player: pile.joueur, zone: 'deck' }, seed: newSeed() })}
              style={{ fontSize: 12, padding: '3px 12px', borderRadius: 8, border: '2px solid #fff4de', background: 'transparent', color: '#fff' }}
            >
              Mélanger
            </button>
          )}
          <button onClick={() => setPile(null)} style={{ fontSize: 12, padding: '3px 12px', borderRadius: 8, border: '2px solid #fff4de', background: 'transparent', color: '#fff' }}>
            Fermer · Échap
          </button>
        </div>
        <div className="crep-defile" style={{ display: 'flex', flexWrap: 'wrap', gap: 10, overflowY: 'auto', alignContent: 'flex-start', paddingTop: 4 }}>
          {uids.length === 0 && <div style={{ fontSize: 13, color: '#fff4c4' }}>Aucune carte.</div>}
          {uids.map((uid) => {
            return (
              <div
                key={uid}
                className="crep-tuile"
                {...gestes(uid, undefined, true)}
                style={{
                  width: 84, height: 118, boxSizing: 'border-box', borderRadius: 8, background: FOND_CARTE, border: `3px solid ${uid === choisie ? '#f7c21b' : '#fff4de'}`,
                  overflow: 'hidden', display: 'flex', flexDirection: 'column', flexShrink: 0,
                }}
              >
                <Recto cardId={state.cards[uid].cardId} />
              </div>
            );
          })}
        </div>
      </div>
    );
  })();

  // ----- Carte qui suit le pointeur pendant un glisser -----

  const fantome = (() => {
    if (!glisse?.actif) return null;
    const c = carte(glisse.uid);
    if (!c) return null;
    const p = versScene(glisse.x, glisse.y);
    const cachee = !c.faceUp && c.owner === LUI;
    return (
      <div
        style={{
          position: 'absolute', left: p.x - 42, top: p.y - 59, width: 84, height: 118, boxSizing: 'border-box', borderRadius: 8,
          background: cachee ? DOS : FOND_CARTE, border: '3px solid #f7c21b', boxShadow: '0 0 18px rgba(247,162,27,.8), 0 12px 24px rgba(10,5,15,.6)',
          overflow: 'hidden', display: 'flex', flexDirection: 'column', pointerEvents: 'none', transform: 'rotate(4deg)', opacity: 0.92, zIndex: 50,
        }}
      >
        {cachee ? <Dos teinte={teinteDos(couleurJoueur(LUI))} taille={26} /> : <Recto cardId={c.cardId} stats={false} />}
      </div>
    );
  })();

  // ----- Barre du haut -----

  const tour = state.turn;
  const actif = tour.activePlayer;
  const enJeu = !!tour.firstPlayer;
  const clicPhase = (id: GameState['turn']['phase']) => {
    if (!enJeu) return;
    if (id === 'refresh') act({ type: 'readyAll', player: actif });
    else if (id === 'draw') act({ type: 'draw', player: actif, count: drawCountFor(state, actif) });
    else if (id === 'end') act({ type: 'endTurn', player: actif, at: Date.now() });
  };
  const titresPhases: Record<string, string> = {
    refresh: 'Refresh : redresser les cartes du joueur actif',
    draw: 'Pioche : piocher pour le joueur actif',
    main: 'Phase principale',
    end: 'Fin : passer au tour suivant',
  };

  const boutonPetit: CSSProperties = { fontSize: 11, padding: '3px 0', width: 76, borderRadius: 8, border: '2px solid #fff4de', background: 'transparent', color: '#fff' };
  const pioche = (p: PlayerId, top: number) => (
    <div style={{ position: 'absolute', left: 14, top, display: 'flex', flexDirection: 'column', gap: 8 }}>
      <button style={boutonPetit} onClick={() => act({ type: 'draw', player: p, count: 1 })}>Piocher</button>
      <button style={boutonPetit} onClick={() => act({ type: 'shuffle', zone: { player: p, zone: 'deck' }, seed: newSeed() })}>Mélanger</button>
    </div>
  );

  return (
    <div ref={racine} className="crep-ecran" style={{ background: FOND_TABLE }} onPointerDown={() => menu && setMenu(null)} onContextMenu={(e) => e.preventDefault()}>
      <svg aria-hidden="true" width="1280" height="720" viewBox="0 0 1280 720" style={{ position: 'absolute', inset: 0 }}>
        <circle cx="640" cy="360" r="190" fill="#f6b46a" opacity="0.28" />
        <circle cx="640" cy="360" r="190" fill="none" stroke="#140e16" strokeWidth="9" strokeDasharray="420 30 160 50 300 40" opacity="0.8" />
        <circle cx="640" cy="360" r="150" fill="none" stroke="#fff4de" strokeWidth="2" strokeDasharray="4 10" opacity="0.35" />
        <path d="M60 362 C 300 350, 500 356, 640 360 S 1000 366, 1220 356 L 1222 364 C 1000 374, 800 370, 640 366 S 300 362, 58 370 Z" fill="#140e16" opacity="0.55" />
        <path d="M0 556 C 300 548, 900 552, 1280 548 L 1280 720 L 0 720 Z" fill="#140e16" opacity="0.35" />
        <path d="M0 0 L 1280 0 L 1280 162 C 900 168, 300 164, 0 168 Z" fill="#140e16" opacity="0.35" />
      </svg>

      <div style={{ position: 'absolute', left: 0, top: 0, width: 1280, height: 34, background: INK, display: 'flex', alignItems: 'center', gap: 16, padding: '0 18px', boxSizing: 'border-box' }}>
        <div className="crep-lien" title="Menu de la partie" style={{ fontSize: 15, color: '#fff4c4' }} onClick={menuPartie} onContextMenu={menuPartie}>
          {enJeu ? `Tour ${tour.number} · ${actif === MOI ? 'Toi' : 'Adversaire'}` : 'Avant-partie'}
        </div>
        <div style={{ display: 'flex', gap: 6, flexGrow: 1, justifyContent: 'center' }}>
          {PHASES.map((ph) => {
            const on = enJeu && tour.phase === ph.id;
            return (
              <div
                key={ph.id}
                title={titresPhases[ph.id]}
                className={enJeu && ph.id !== 'main' ? 'crep-phase' : undefined}
                onClick={() => clicPhase(ph.id)}
                style={{ fontSize: 12, padding: '2px 12px', borderRadius: 12, background: on ? '#f28a1d' : 'transparent', color: on ? INK : '#fff' }}
              >
                {ph.label}
              </div>
            );
          })}
        </div>
        <button
          onClick={annuler}
          disabled={session.past.length === 0}
          title="Annuler la dernière action (Ctrl+Z)"
          style={{ fontSize: 12, padding: '3px 12px', borderRadius: 8, border: '2px solid #fff4de', background: 'transparent', color: '#fff', opacity: session.past.length === 0 ? 0.45 : 1 }}
        >
          Annuler
        </button>
        <button
          onClick={() => clicPhase('end')}
          disabled={!enJeu}
          style={{ fontSize: 12, padding: '3px 12px', borderRadius: 8, border: 0, background: 'linear-gradient(100deg,#e2471c,#f7a21b)', color: '#1b1320', opacity: enJeu ? 1 : 0.45 }}
        >
          Fin du tour
        </button>
      </div>

      {rendreRangee(LUI, 40)}
      {rendreRangee(MOI, 566)}
      {pioche(LUI, 52)}
      {pioche(MOI, 588)}

      {rendreTerrain(LUI, 178)}
      {rendreTerrain(MOI, 416)}

      {compteurVie}
      {mainAdverse}
      {detail}
      {panneauRiposte}
      {maMain}

      <div style={{ position: 'absolute', right: 20, bottom: 10, display: 'flex', gap: 18, fontSize: 12, color: '#fff4c4' }}>
        <span>Clic : détail</span>
        <span>{attaque ? "Échap : stopper l'attaque" : 'Glisser : déplacer'}</span>
        <span>Espace : passer</span>
      </div>

      {avantPartie}
      {visionneuse}

      {menu && (
        <div
          className="crep-menu"
          onPointerDown={(e) => e.stopPropagation()}
          style={{ position: 'absolute', left: menu.x, top: menu.y, width: 232 }}
        >
          <div className="crep-menu-titre">{menu.titre}</div>
          {menu.items.map((it, i) =>
            it === 'sep' ? (
              <div key={`sep-${i}`} className="crep-menu-sep" />
            ) : (
              <button
                key={it.libelle}
                className="crep-menu-item"
                onClick={() => {
                  setMenu(null);
                  it.action();
                }}
              >
                {it.libelle}
              </button>
            ),
          )}
        </div>
      )}

      <div ref={calque} aria-hidden="true" style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 45 }} />
      {fantome}
    </div>
  );
}
