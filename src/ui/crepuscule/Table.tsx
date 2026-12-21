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
import { demoLockedDeck, isEx } from '../../game/catalog';
import { cardRules, hasRush, targetCandidates, type TargetSpec } from '../../game/effects';
import { dispatch, undo, createSession, type Session } from '../../game/history';
import { createInitialState, currentPower, findCardLocation } from '../../game/reducer';
import type { GameState, PlayerId, ZoneId } from '../../game/types';
import { availableChakra, drawCountFor, mayMulligan, opponentOf, supportRefusal } from '../../rules';
import {
  couleurCarte, CREAM, defDe, DOS, FOND_CARTE, fondVie, INK, JAUNE, ligneTypes, MOMENTS, monogramme, nomAffiche,
  prenom, soutienDe, teinteDos, teinteVie, textesDe, conditionDe, VERT,
} from './cartes';
import { BandeauTour } from './BandeauTour';
import { FlecheAttaque, type AttaqueMontree } from './FlecheAttaque';
import { Scene, useScene } from './Scene';
import { useAnimationsCartes } from './animations';
import { imageCarte, imageDos } from './images';
import { Dos, Parchemin, Recto, TexteEffet } from './Visuels';

export const FOND_TABLE = 'linear-gradient(180deg,#2a2140 0%,#4a3a62 40%,#7a5a78 75%,#9c7078 100%)';

/** Libre : joueur du bas (toi) et joueur du haut (adversaire). En Duel, `enLigne.moi` décide (voir Plateau). */
const MOI_LIBRE: PlayerId = 'p1';
const LUI_LIBRE: PlayerId = 'p2';

/**
 * Duel en ligne (chantier D, src/net/Duel.tsx) : ton côté de la table, et les gestes envoyés à l'hôte
 * au lieu d'être appliqués ici. « Annuler » devient une demande à l'adversaire.
 */
export interface EnLigne {
  moi: PlayerId;
  envoyer: (actions: GameAction[]) => void;
  demanderAnnulation: () => void;
}

const DECK_MOI = 'demo-naruto';
const DECK_LUI = 'demo-sasuke';

/** Nouvelle partie Libre : decks choisis (src/ui/crepuscule/ChoixDeck.tsx) verrouillés, avant-partie prête pour les dés. */
export function nouvellePartie(deckMoi: string = DECK_MOI, deckLui: string = DECK_LUI): Session {
  let state = createInitialState({ p1: 'Toi', p2: 'Adversaire' });
  // Mode assisté par défaut (pioche et phases automatiques) ; interrupteur dans le menu de la partie.
  state = { ...state, settings: { ...state.settings, assisted: true } };
  let session = createSession(state);
  for (const [player, deckId] of [[MOI_LIBRE, deckMoi], [LUI_LIBRE, deckLui]] as const) {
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

/** Choix de cartes demandé localement avant d'envoyer une action (cibles d'un effet, sacrifices d'un EX). */
interface ChoixLocal {
  titre: string;
  consigne: string;
  candidats: string[];
  min: number;
  max: number;
  valider: (uids: string[]) => void;
}

/** Ta main : haut des cartes (le reste sort de l'écran) et largeur maximale. Ta rangée arrière
 *  (Chakra, Soutiens) s'arrête au-dessus de MAIN_HAUT : la main ne la cache jamais. */
const MAIN_HAUT = 636;

/** Personnages et Soutiens : même format (et Leader, Deck, à hauteur de la ligne Soutiens). */
const CARTE = { w: 74, h: 104, gap: 10 };
/** Chakra (et Apparition, Défausse, à hauteur de la ligne Chakra). */
const TUILE = { w: 40, h: 56, gap: 6 };
/** Hauts des 3 lignes de chaque moitié (scène 1280 × 720). Ta ligne Chakra s'arrête avant MAIN_HAUT ;
 *  la Vie tient entre les deux lignes de Personnages (310 → 358). */
const LIGNES_LUI = { chakra: 38, soutiens: 98, perso: 206 };
const LIGNES_MOI = { chakra: 574, soutiens: 466, perso: 358 };
const MAIN_LARGEUR = 620;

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

interface ProprietesTable {
  session: Session;
  setSession: (f: (s: Session) => Session) => void;
  accueil: () => void;
  enLigne?: EnLigne;
  /** Libre : « Nouvelle partie » ramène au choix des decks (sinon, mêmes decks de démo). */
  nouvelle?: () => void;
  /** Calque posé sur la table (Duel : demande d'annulation, coupure). */
  children?: ReactNode;
}

export function Table({ children, ...p }: ProprietesTable) {
  return (
    <Scene fond={FOND_TABLE}>
      <Plateau {...p} />
      {children}
    </Scene>
  );
}

function Plateau({ session, setSession, accueil, enLigne, nouvelle }: Omit<ProprietesTable, 'children'>) {
  const state = session.state;
  const MOI = enLigne?.moi ?? MOI_LIBRE;
  const LUI = enLigne ? opponentOf(enLigne.moi) : LUI_LIBRE;
  const { versScene } = useScene();
  const [choisie, setChoisie] = useState<string | null>(null);
  const [survol, setSurvol] = useState<string | null>(null);
  const [apercu, setApercuBrut] = useState<'texte' | 'carte'>(() => (localStorage.getItem('crep-apercu') === 'carte' ? 'carte' : 'texte'));
  const setApercu = (v: 'texte' | 'carte') => {
    localStorage.setItem('crep-apercu', v);
    setApercuBrut(v);
  };
  const [menu, setMenu] = useState<Menu | null>(null);
  // Mode assisté : une action refusée par le moteur laisse une entrée « ⚠ » dans le journal, montrée quelques secondes.
  const [refus, setRefus] = useState<string | null>(null);
  const dernier = state.log[state.log.length - 1];
  const refusSeq = dernier && dernier.seq === state.seq && dernier.text.startsWith('⚠') && (!enLigne || dernier.player === MOI || dernier.player === null) ? dernier.seq : -1;
  useEffect(() => {
    if (refusSeq < 0 || !dernier) return;
    setRefus(dernier.text.replace(/^⚠\s*/, ''));
    const t = window.setTimeout(() => setRefus(null), 3500);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refusSeq]);
  const [pile, setPile] = useState<{ joueur: PlayerId; zone: ZoneId } | null>(null);
  const [attaque, setAttaque] = useState<Attaque | null>(null);
  /** Bac à sable : dernière attaque déclarée ici, pour la flèche (en mode assisté, elle vient de l'état). */
  const [flecheLocale, setFlecheLocale] = useState<AttaqueMontree | null>(null);
  const [choix, setChoix] = useState<ChoixLocal | null>(null);
  // Bandeau « Début du tour » : à chaque nouveau tour (pas à la reprise d'une partie, ni après Annuler).
  // En ligne, seulement pour ton tour ; en Libre, pour chaque camp.
  const [bandeau, setBandeau] = useState<{ tour: number; joueur: PlayerId } | null>(null);
  const dernierTour = useRef(state.turn.number);
  useEffect(() => {
    const n = state.turn.number;
    if (state.turn.firstPlayer && n > dernierTour.current && (!enLigne || state.turn.activePlayer === MOI)) {
      setBandeau({ tour: n, joueur: state.turn.activePlayer });
    }
    dernierTour.current = n;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.turn.number]);
  const [journalOuvert, setJournalOuvertBrut] = useState(() => localStorage.getItem('crep-journal') !== 'ferme');
  const setJournalOuvert = (v: boolean) => {
    localStorage.setItem('crep-journal', v ? 'ouvert' : 'ferme');
    setJournalOuvertBrut(v);
  };
  const [selection, setSelection] = useState<string[]>([]);
  const [glisse, setGlisse] = useState<Glisse | null>(null);
  const glisseRef = useRef<Glisse | null>(null);
  const apresGlisse = useRef(false);
  const racine = useRef<HTMLDivElement>(null);
  const calque = useRef<HTMLDivElement>(null);
  const departs = useRef(new Map<string, { x: number; y: number }>());
  useAnimationsCartes(racine, calque, state, departs);

  const act = (...actions: GameAction[]) => (enLigne ? enLigne.envoyer(actions) : setSession((s) => actions.reduce((acc, a) => dispatch(acc, a), s)));
  const annuler = () => (enLigne ? enLigne.demanderAnnulation() : setSession((s) => undo(s)));

  const carte = (uid: string | undefined) => (uid ? state.cards[uid] : undefined);
  const def = (uid: string | undefined) => defDe(carte(uid)?.cardId);
  const zones = (p: PlayerId) => state.players[p].zones;
  const leaderDef = (p: PlayerId) => def(zones(p).leader[0]) ?? defDe(state.lobby.decks[p]?.leader);
  // Couleur du camp selon le côté de la table, quel que soit le Leader (miroir compris) : toi en bas rouge, l'adversaire en haut bleu.
  const couleurJoueur = (p: PlayerId): 'red' | 'blue' => (p === MOI ? 'red' : 'blue');

  // ----- Mode assisté : actions du moteur (combat, Soutiens, capacités, EX) -----

  const assiste = state.settings.assisted;
  /** En ligne, on n'agit que pour soi ; en Libre, on joue les deux camps. */
  const peutAgir = (p: PlayerId) => !enLigne || p === MOI;

  // ----- Fenêtres rouleau déplaçables (sauf la fiche d'aperçu) -----
  // Clic gauche maintenu sur un endroit vide de la fenêtre ou sur un rouleau : la fenêtre suit le pointeur.
  // Le décalage de chaque fenêtre est gardé tant que la table est ouverte.
  const [decalages, setDecalages] = useState<Record<string, { x: number; y: number }>>({});
  const deplaceRef = useRef<{ cle: string; x0: number; y0: number } | null>(null);
  const deplacable = (cle: string) => ({
    onPointerDown: (e: ReactPointerEvent<HTMLElement>) => {
      if (e.button !== 0) return;
      const t = e.target as HTMLElement;
      const vide = t === e.currentTarget || t.classList.contains('crep-rouleau') || t.classList.contains('crep-papier');
      if (!vide) return;
      e.preventDefault();
      e.stopPropagation();
      const p = versScene(e.clientX, e.clientY);
      const d = decalages[cle] ?? { x: 0, y: 0 };
      deplaceRef.current = { cle, x0: p.x - d.x, y0: p.y - d.y };
    },
  });
  const decale = (cle: string): CSSProperties => {
    const d = decalages[cle];
    return d ? { translate: `${d.x}px ${d.y}px` } : {};
  };
  useEffect(() => {
    const bouge = (e: PointerEvent) => {
      const m = deplaceRef.current;
      if (!m) return;
      const p = versScene(e.clientX, e.clientY);
      setDecalages((v) => ({ ...v, [m.cle]: { x: Math.round(p.x - m.x0), y: Math.round(p.y - m.y0) } }));
    };
    const lache = () => (deplaceRef.current = null);
    window.addEventListener('pointermove', bouge);
    window.addEventListener('pointerup', lache);
    window.addEventListener('pointercancel', lache);
    return () => {
      window.removeEventListener('pointermove', bouge);
      window.removeEventListener('pointerup', lache);
      window.removeEventListener('pointercancel', lache);
    };
  }, [versScene]);
  const nomJoueur = (p: PlayerId) => (enLigne ? (p === MOI ? 'Toi' : 'Adversaire') : p === MOI_LIBRE ? 'Toi (bas)' : 'Adversaire (haut)');

  const demanderChoix = (c: ChoixLocal) => {
    setSelection([]);
    setChoix(c);
  };
  /** Fait choisir les cibles d'un « Choose … » si besoin, puis agit. */
  const avecCibles = (titre: string, spec: TargetSpec | undefined, consigne: string, faire: (cibles: string[]) => void) => {
    if (!spec) return faire([]);
    const candidats = targetCandidates(state, spec);
    demanderChoix({ titre, consigne, candidats, min: Math.min(spec.min, candidats.length), max: spec.max, valider: faire });
  };
  const activerSoutien = (uid: string) => {
    const c = carte(uid);
    const d = def(uid);
    if (!c || !d?.support) return;
    avecCibles(d.support.name, cardRules(c.cardId).support?.choose, d.support.text, (cibles) => act({ type: 'activateSupport', player: c.owner, uid, targets: cibles }));
  };
  const capacite = (uid: string) => {
    const c = carte(uid);
    return c ? cardRules(c.cardId).abilities.find((a) => a.trigger === 'activateMain') : undefined;
  };
  const activerCapacite = (uid: string) => {
    const c = carte(uid);
    const ab = capacite(uid);
    if (!c || !ab) return;
    avecCibles('[Activate: Main]', ab.choose, ab.text, (cibles) => act({ type: 'activateAbility', player: c.owner, uid, targets: cibles }));
  };
  const apparitionEx = (uid: string) => {
    const c = carte(uid);
    const d = def(uid);
    if (!c || !d) return;
    const n = (cardRules(c.cardId).requirements ?? []).reduce((t, r) => t + r.count, 0);
    const candidats = zones(c.owner).characters;
    demanderChoix({
      titre: `Apparition EX : ${nomAffiche(d)}`,
      consigne: d.summonRequirements ?? '',
      candidats,
      min: n,
      max: n,
      valider: (sacrifices) => act({ type: 'summonEx', player: c.owner, uid, sacrifices }),
    });
  };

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
    if (assiste) {
      // Le moteur incline, déclenche [When Attacking], ouvre la riposte chez le défenseur ou inflige les dégâts.
      const joueur = carte(attaquant)?.owner;
      if (joueur) act({ type: 'declareAttack', player: joueur, attacker: attaquant, target: cible });
      setChoisie(attaquant);
      return;
    }
    act({ type: 'setRested', uid: attaquant, rested: true });
    const a = { attaquant, cible };
    setChoisie(attaquant);
    setFlecheLocale({ ...a, cle: `l${Date.now()}` });
    // En ligne, les Soutiens du défenseur sont cachés à l'attaquant : pas de panneau « Riposte ! » chez lui,
    // l'attaque se résout (le défenseur peut annuler et riposter à la main). La vraie riposte partagée
    // viendra de state.battle (chantier A).
    const defenseurAilleurs = !!enLigne && carte(cible)?.owner !== MOI;
    if (!defenseurAilleurs && ripostes(a).some((r) => r.jouable)) setAttaque(a);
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
    // Le Leader ne se déplace jamais (il ne fait qu'attaquer), rien ne remplace le Leader, et une carte
    // ne va que dans les zones de son propriétaire : lâchée ailleurs, elle revient à sa place.
    if (from.zone === 'leader' || zone === 'leader' || joueur !== from.player) return;
    if (from.player === joueur && from.zone === zone) {
      if (zone === 'hand') act({ type: 'reorderHand', player: joueur, uid, index: cible.index ?? zones(joueur).hand.length });
      else if (cible.index !== undefined && cible.index !== from.index) act({ type: 'moveCard', uid, to: { player: joueur, zone }, index: cible.index });
      return;
    }
    // Mode assisté : poser un Personnage de sa main = apparition normale (ou EX), poser en Soutien = face cachée.
    if (assiste && from.zone === 'hand' && from.player === joueur) {
      if (zone === 'characters') {
        if (isEx(def(uid))) apparitionEx(uid);
        else act({ type: 'normalSummon', player: joueur, uid });
        return;
      }
      if (zone === 'support') {
        act({ type: 'setSupport', player: joueur, uid });
        return;
      }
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
      // La carte repart du point où elle a été lâchée : vers sa nouvelle place, ou vers l'ancienne
      // si elle n'a été lâchée sur aucune zone.
      departs.current.set(g.uid, versScene(e.clientX, e.clientY));
      const c = cibleSous(e.clientX, e.clientY, g.uid);
      if (c) deposer(g.uid, c);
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
    setMenu({ x: Math.min(p.x, 1280 - 252), y: Math.max(4, Math.min(p.y, 720 - hauteur - 4)), titre, items });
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
        if (assiste && d?.support) items.push({ libelle: `Activer le Soutien (${d.supportCost ?? 0} Chakra)`, action: () => activerSoutien(uid) });
        if (assiste && isEx(d)) items.push({ libelle: 'Apparition EX (Summon Requirements)', action: () => apparitionEx(uid) });
        items.push(
          { libelle: 'Faire apparaître (carte Apparition)', action: () => act({ type: 'normalSummon', player: c.owner, uid }) },
          { libelle: 'Poser en Soutien, face cachée', action: () => act({ type: 'setSupport', player: c.owner, uid }) },
          { libelle: 'Poser en Personnage', action: () => act({ type: 'moveCard', uid, to: { player: c.owner, zone: 'characters' } }) },
          'sep',
        );
        break;
      case 'characters':
        if (assiste && capacite(uid)) items.push({ libelle: 'Activer [Activate: Main]', action: () => activerCapacite(uid) });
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
        if (assiste && capacite(uid)) items.push({ libelle: 'Activer [Activate: Main]', action: () => activerCapacite(uid) });
        items.push(
          incliner,
          { libelle: '[Récupération] : Chakra face visible', action: () => act({ type: 'recovery', player: c.owner }) },
          { libelle: 'Vie +1', action: () => act({ type: 'changeLife', player: c.owner, delta: 1 }) },
          { libelle: 'Vie −1', action: () => act({ type: 'changeLife', player: c.owner, delta: -1 }) },
          { libelle: 'Vie −2', action: () => act({ type: 'changeLife', player: c.owner, delta: -2 }) },
        );
        break;
      case 'support':
        if (assiste && d?.support && !c.faceUp) items.push({ libelle: `Activer le Soutien (${d.supportCost ?? 0} Chakra)`, action: () => activerSoutien(uid) });
        items.push(
          retourner,
          { libelle: 'Faire apparaître', action: () => act({ type: 'moveCard', uid, to: { player: c.owner, zone: 'characters' }, faceUp: true }) },
          'sep',
        );
        break;
      case 'chakra':
        items.push(
          retourner,
          // Règles auto : les Chakra ne remontent que par [Recovery] ou un effet.
          ...(assiste ? [] : [{ libelle: 'Tous face visible', action: () => act({ type: 'flipChakra', player: c.owner, count: 5, faceUp: true }) }]),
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
      // En ligne, le deck adverse reste secret.
      ...(enLigne && p !== MOI ? [] : [{ libelle: 'Voir le deck', action: () => setPile({ joueur: p, zone: 'deck' }) }]),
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
      state.settings.assisted
        ? { libelle: 'Règles auto → passer en bac à sable', action: () => act({ type: 'setSettings', settings: { assisted: false } }) }
        : { libelle: 'Bac à sable → activer les règles auto', action: () => act({ type: 'setSettings', settings: { assisted: true } }) },
      apercu === 'texte'
        ? { libelle: 'Aperçu : grande carte', action: () => setApercu('carte') }
        : { libelle: 'Aperçu : fiche texte', action: () => setApercu('texte') },
      'sep',
      ...(enLigne ? [] : [{ libelle: 'Nouvelle partie', action: () => { setAttaque(null); setChoisie(null); if (nouvelle) nouvelle(); else setSession(() => nouvellePartie()); } }]),
      { libelle: "Retour à l'accueil", action: accueil },
    ]);

  // ----- Clavier -----

  useEffect(() => {
    const surTouche = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        annuler();
      } else if (e.key === ' ' || e.code === 'Space') {
        if (assiste && state.window && peutAgir(state.window.player) && !choix) {
          e.preventDefault();
          act({ type: 'passResponse', player: state.window.player });
        } else if (attaque) {
          e.preventDefault();
          passer();
        }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        if (menu) setMenu(null);
        else if (choix) setChoix(null);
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
    // Aperçu au survol, sauf les cartes cachées de l'adversaire.
    onPointerEnter: () => uid && (face !== false || carte(uid)?.owner === MOI) && setSurvol(uid),
    onPointerLeave: () => setSurvol((v) => (v === uid ? null : v)),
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
    /** Case vide : kanji de la zone en filigrane (style « sceau à l'encre »). */
    vide?: string;
    /** Filtre CSS (carte grisée quand elle ne peut pas attaquer). */
    filtre?: string;
    /** Pastille posée sous la carte. */
    badge?: ReactNode;
    /** Classe CSS ajoutée (ex. pulsation d'un Soutien activable). */
    cls?: string;
  }

  const fondImage = (url: string | undefined, sinon: string) => (url ? `center / cover no-repeat url("${url}"), ${sinon}` : sinon);

  const dos = (cle: string, ring: string, props?: Record<string, unknown>): Tuile => ({ cle, bg: DOS, bd: '3px solid ' + CREAM, glyph: '◎', fg: ring, gs: 24, props, img: imageDos() });
  const vide = (cle: string, k: string): Tuile => ({ cle, bg: '', bd: '', vide: k });
  const lueurChoisie = (uid: string, sh?: string) => (uid === choisie ? '0 0 16px rgba(247,162,27,.9)' : sh);

  /** Soutien face cachée activable maintenant par son propriétaire (surbrillance vue seulement par lui). */
  const soutienActivable = (uid: string) => {
    const c = carte(uid);
    return !!c && assiste && !c.faceUp && peutAgir(c.owner) && supportRefusal(state, c.owner, uid) === null;
  };
  const LUEUR_ACTIVABLE = '0 0 0 2px #4fd4e8, 0 0 16px 3px rgba(79,212,232,.85)';

  const soutiens = (p: PlayerId): Tuile[] => {
    const uids = zones(p).support;
    const tuiles: Tuile[] = uids.map((uid) => {
      const c = state.cards[uid];
      const props = gestes(uid, retourner(uid), c.faceUp);
      if (!c.faceUp && soutienActivable(uid)) {
        // Clic gauche : activer le Soutien (cibles demandées s'il en faut).
        const activer = {
          ...props,
          onClick: () => {
            if (apresGlisse.current) return;
            setChoisie(uid);
            activerSoutien(uid);
          },
        };
        return { ...dos(uid, '#f08a2c', activer), sh: LUEUR_ACTIVABLE, cls: 'crep-activable', titre: "Soutien activable : clic pour l'activer" };
      }
      if (!c.faceUp) return { ...dos(uid, '#f08a2c', props), sh: lueurChoisie(uid) };
      const d = def(uid);
      return { cle: uid, bg: couleurCarte(d), bd: '3px solid ' + CREAM, glyph: monogramme(d), gs: 22, txt: soutienDe(d)?.nom ?? nomAffiche(d), sh: lueurChoisie(uid), props, img: imageCarte(c.cardId) };
    });
    for (let i = uids.length; i < 5; i++) tuiles.push(vide(`vide-s${i}`, '援'));
    return tuiles;
  };

  // Chakra disponibles d'abord, dépensés ensuite (comme sur la maquette).
  const chakras = (p: PlayerId): Tuile[] => {
    const tuiles: Tuile[] = [...zones(p).chakra].sort((a, b) => Number(state.cards[b].faceUp) - Number(state.cards[a].faceUp)).map((uid) => {
      const props = gestes(uid, retourner(uid), state.cards[uid].faceUp);
      if (state.cards[uid].faceUp) {
        return { cle: uid, bg: CREAM, bd: '3px solid #f28a1d', glyph: '気', fg: '#e2471c', gs: 28, sh: uid === choisie ? '0 0 16px rgba(247,162,27,.9)' : '0 0 12px rgba(79,212,232,.8)', props, img: imageCarte(state.cards[uid].cardId) };
      }
      return { ...dos(uid, '#4fd4e8', props), sh: lueurChoisie(uid) };
    });
    for (let i = tuiles.length; i < 5; i++) tuiles.push(vide(`vide-c${i}`, '気'));
    return tuiles;
  };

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
      ...(etatAttaque(uid) === 'effet' ? { filtre: GRIS, badge: badgeAttaque('effet'), titre: TITRE_ATTAQUE.effet } : {}),
      props: { ...gestes(uid, basculer(uid), true), 'data-drop': `${p}|leader` }, img: imageCarte(c.cardId),
    };
  };

  // Chaque côté en 3 lignes, en partant du bord de l'écran : Chakra, Soutiens, puis Personnages
  // (près du centre). Colonnes de côté, à hauteur des lignes : Leader (ligne Soutiens) et Apparition
  // (ligne Chakra) d'un côté ; Deck (ligne Soutiens) et Défausse (ligne Chakra) de l'autre. L'adversaire
  // est le miroir de ta moitié. Étiquettes à l'extérieur des colonnes.
  type Format = typeof CARTE;
  const ligneW = (n: number, f: Format) => n * f.w + (n - 1) * f.gap;
  const xLigne = 640 - ligneW(5, CARTE) / 2;
  // Colonnes de côté (largeur d'une carte) ; les petites tuiles s'y collent côté lignes.
  const xGauche = xLigne - 10 - CARTE.w;
  const xDroite = xLigne + ligneW(5, CARTE) + 10;

  const rendreTuile = (it: Tuile, f: Format = TUILE) => {
    const grand = f.w > TUILE.w;
    return (
    <div
      key={it.cle}
      title={it.titre}
      className={it.vide !== undefined ? (grand ? 'crep-case-vide' : 'crep-case-vide petite') : it.props ? `crep-tuile${it.cls ? ' ' + it.cls : ''}` : undefined}
      data-k={it.vide}
      {...(it.props ?? {})}
      style={{
        width: f.w, height: f.h, boxSizing: 'border-box', borderRadius: grand ? 8 : 6, background: it.bg, border: it.bd, flexShrink: 0,
        transform: it.tf ?? 'none', boxShadow: it.sh ?? 'none', color: it.fg ?? CREAM, display: 'flex', flexDirection: 'column',
        alignItems: 'center', justifyContent: 'center', gap: 2, transition: 'transform .35s cubic-bezier(.2,.8,.2,1), box-shadow .2s, filter .3s', filter: it.filtre,
        overflow: it.img ? 'hidden' : undefined, textShadow: it.bg.includes('url(') ? '0 0 4px #140e16, 0 0 8px #140e16' : undefined,
      }}
    >
      {it.img ? (
        <img src={it.img} alt="" draggable={false} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block', pointerEvents: 'none' }} />
      ) : (
        <>
          <div style={{ fontSize: Math.round((it.gs ?? 22) * (grand ? 1 : 0.65)), lineHeight: 1 }}>{it.glyph ?? ''}</div>
          {grand && <div style={{ fontSize: 10, lineHeight: 1.15, textAlign: 'center', maxWidth: f.w - 8, overflow: 'hidden', overflowWrap: 'anywhere' }}>{it.txt ?? ''}</div>}
        </>
      )}
    </div>
    );
  };

  const rendreLigne = (cle: string, tuiles: Tuile[], drop: string, top: number, f: Format) => (
    <div
      key={cle}
      data-drop={drop}
      style={{ position: 'absolute', left: 640 - ligneW(Math.max(5, tuiles.length), f) / 2, top, width: ligneW(Math.max(5, tuiles.length), f), height: f.h, display: 'flex', gap: f.gap }}
    >
      {tuiles.map((t) => rendreTuile(t, f))}
    </div>
  );

  const rendreCote = (p: PlayerId) => {
    const z = zones(p);
    const y = p === MOI ? LIGNES_MOI : LIGNES_LUI;
    const moi = p === MOI;
    const up = z.chakra.filter((uid) => state.cards[uid].faceUp).length;
    const [deck, defausse] = piles(p, 'deck-defausse');
    // Ta moitié : chefs à gauche, piles à droite ; l'adversaire en miroir.
    const xChefs = moi ? xGauche : xDroite;
    const xPiles = moi ? xDroite : xGauche;
    const seule = (t: Tuile | null, x: number, top: number, f: Format) => t && <div key={t.cle} style={{ position: 'absolute', left: x, top }}>{rendreTuile(t, f)}{t.badge}</div>;
    // Petites tuiles (ligne Chakra) collées au bord intérieur de leur colonne.
    const interieur = (x: number) => (x < 640 ? x + CARTE.w - TUILE.w : x);
    const etiquette: CSSProperties = moi
      ? { position: 'absolute', left: xDroite + CARTE.w + 10, fontSize: 11, color: '#fff4c4', whiteSpace: 'nowrap' }
      : { position: 'absolute', right: 1280 - (xGauche - 10), fontSize: 11, color: '#fff4c4', whiteSpace: 'nowrap', textAlign: 'right' };
    return (
      <>
        {rendreLigne(`chakra-${p}`, chakras(p), `${p}|chakra`, y.chakra, TUILE)}
        {rendreLigne(`soutiens-${p}`, soutiens(p), `${p}|support`, y.soutiens, CARTE)}
        {seule(leader(p), xChefs, y.soutiens, CARTE)}
        {seule(apparition(p), interieur(xChefs), y.chakra, TUILE)}
        {seule(deck, xPiles, y.soutiens, CARTE)}
        {seule(defausse, interieur(xPiles), y.chakra, TUILE)}
        <div style={{ ...etiquette, top: y.soutiens + CARTE.h / 2 - 8 }}>Soutiens {z.support.length}/5</div>
        <div style={{ ...etiquette, top: y.chakra + TUILE.h / 2 - 8 }}>
          Chakra {up}/{z.chakra.length || 5}
          {z.exclusion.length > 0 && (
            <span className="crep-lien" style={{ display: 'block' }} onClick={() => setPile({ joueur: p, zone: 'exclusion' })}>
              Excl. {z.exclusion.length}
            </span>
          )}
        </div>
      </>
    );
  };

  // ----- Personnages -----

  /**
   * Attaque impossible propre à la carte (grisée) : arrivée ce tour sans [Rush], ou bloquée par un effet
   * (« cannot attack during your opponent's next turn »). `rush` : arrivée ce tour mais [Rush] lui permet
   * d'attaquer tout de suite (badge, pas de gris). La règle « pas d'attaque à son premier tour » ne grise rien.
   */
  const etatAttaque = (uid: string): 'effet' | 'arrivee' | 'rush' | null => {
    const c = carte(uid);
    if (!c) return null;
    if (c.cannotAttackTurn !== undefined && c.cannotAttackTurn >= state.turn.number) return 'effet';
    if (c.playedTurn !== state.turn.number || !zones(c.owner).characters.includes(uid)) return null;
    return hasRush(state, uid) ? 'rush' : 'arrivee';
  };
  const GRIS = 'grayscale(1) brightness(.7)';
  const TITRE_ATTAQUE = { effet: 'Ne peut pas attaquer (effet de carte)', arrivee: "Arrivée ce tour : n'attaque pas avant ton prochain tour", rush: '[Rush] : peut attaquer dès son arrivée' };
  const badgeAttaque = (etat: ReturnType<typeof etatAttaque>) =>
    etat && (
      <div
        style={{
          position: 'absolute', left: '50%', bottom: -7, transform: 'translateX(-50%)', padding: '1px 6px', fontSize: 10, lineHeight: 1.4,
          whiteSpace: 'nowrap', pointerEvents: 'none', borderRadius: 2, border: '1.5px solid #fff4de', boxShadow: '0 1px 4px rgba(0,0,0,.5)',
          color: '#fff4de', background: etat === 'rush' ? '#d9541c' : '#4a3f4f',
        }}
      >
        {etat === 'rush' ? 'Rush' : etat === 'effet' ? 'Bloqué' : 'Arrivée'}
      </div>
    );

  const surbrillance = (uid: string) =>
    uid === choisie || uid === attaque?.attaquant || uid === attaque?.cible || uid === state.battle?.attacker || uid === state.battle?.target;

  const rendreTerrain = (p: PlayerId, top: number) => {
    const uids = zones(p).characters;
    const places = Math.max(5, uids.length);
    const largeur = places * CARTE.w + (places - 1) * CARTE.gap;
    return (
      <div
        data-drop={`${p}|characters`}
        data-pas={CARTE.w + CARTE.gap}
        data-marge={CARTE.w / 2}
        style={{ position: 'absolute', left: 640 - largeur / 2, top, display: 'flex', gap: CARTE.gap }}
      >
        {Array.from({ length: places }, (_, i) => {
          const uid = uids[i];
          const c = carte(uid);
          if (!uid || !c) {
            return (
              <div key={`vide-${i}`} style={{ width: CARTE.w, height: CARTE.h, position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <div className="crep-case-vide" data-k="人" style={{ width: CARTE.w, height: CARTE.h }} />
              </div>
            );
          }
          const d = def(uid);
          const vif = surbrillance(uid);
          const etat = c.faceUp ? etatAttaque(uid) : null;
          return (
            <div key={uid} title={etat ? TITRE_ATTAQUE[etat] : undefined} style={{ width: CARTE.w, height: CARTE.h, position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              {c.faceUp ? (
                <div
                  className="crep-tuile"
                  {...gestes(uid, basculer(uid), true)}
                  style={{
                    width: CARTE.w, height: CARTE.h, flexShrink: 0, boxSizing: 'border-box', borderRadius: 8, background: FOND_CARTE, position: 'relative',
                    border: `3px solid ${vif ? '#f7c21b' : CREAM}`, boxShadow: vif ? '0 0 16px rgba(247,162,27,.9)' : 'none', overflow: 'hidden',
                    transform: c.rested ? 'rotate(90deg) scale(.8)' : 'none', display: 'flex', flexDirection: 'column', transition: 'transform .35s cubic-bezier(.2,.8,.2,1), box-shadow .2s, filter .3s',
                    filter: etat === 'effet' || etat === 'arrivee' ? GRIS : undefined,
                  }}
                >
                  <Recto cardId={c.cardId} taille="moyenne" pow={currentPower(state, uid)} />
                </div>
              ) : (
                <div
                  className="crep-tuile"
                  {...gestes(uid, basculer(uid), false)}
                  style={{
                    width: CARTE.w, height: CARTE.h, boxSizing: 'border-box', borderRadius: 8, background: DOS, border: `3px solid ${vif ? '#f7c21b' : CREAM}`,
                    boxShadow: vif ? '0 0 16px rgba(247,162,27,.9)' : 'none', transform: c.rested ? 'rotate(90deg) scale(.8)' : 'none', overflow: 'hidden',
                    display: 'flex', flexDirection: 'column', transition: 'transform .35s cubic-bezier(.2,.8,.2,1), box-shadow .2s',
                  }}
                >
                  <Dos teinte={teinteDos(couleurJoueur(p))} taille={30} />
                </div>
              )}
              {badgeAttaque(etat)}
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
          // Entre les deux lignes de Personnages : pastille haute de 56 px (adversaire en haut, toi en bas).
          position: 'absolute', left: 594, top: 312, width: 92, height: 44, borderRadius: 22, border: '3px solid #fff4de', overflow: 'hidden', boxSizing: 'border-box',
          boxShadow: '0 0 24px rgba(247,162,27,.55)', display: 'flex', flexDirection: 'column',
        }}
      >
        <div
          className="crep-vie"
          title="Vie adverse : clic droit ou molette pour changer"
          onContextMenu={menuVie(LUI)}
          onClick={menuVie(LUI)}
          onWheel={molette(LUI)}
          style={{ height: 18, background: fondVie(couleurJoueur(LUI)), display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 16, lineHeight: 1 }}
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
          style={{ flexGrow: 1, background: fondVie(couleurJoueur(MOI)), display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 16, lineHeight: 1, color: '#fff' }}
        >
          {vie(MOI)}
        </div>
      </div>
      <div style={{ position: 'absolute', left: 694, top: 312, fontSize: 11, color: teinteVie(couleurJoueur(LUI)) }}>{prenom(leaderDef(LUI))} · Vie</div>
      <div style={{ position: 'absolute', left: 694, top: 340, fontSize: 11, color: teinteVie(couleurJoueur(MOI)) }}>{prenom(leaderDef(MOI))} · Vie</div>
    </>
  );

  // ----- Mains -----

  const mainAdverse = (() => {
    const uids = zones(LUI).hand;
    const n = uids.length;
    const pas = n <= 5 ? 52 : Math.max(12, 220 / (n - 1));
    const rot = angles(n, 6, -6, [6, 3, 0, -3, -6]);
    return (
      <div data-drop={`${LUI}|hand`} data-pas={pas} data-marge={10} style={{ position: 'absolute', left: 24, top: 168, width: 300, height: 124 }}>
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

  // Ta main, comme dans OPSimu : en bas au centre, par-dessus le bas de la table (la moitié basse des
  // cartes sort de l'écran) ; la carte survolée se lève en entier. Entre les cartes, la table reste
  // cliquable (la zone ne capte le pointeur que pendant un glisser).
  const maMain = (() => {
    const uids = zones(MOI).hand;
    const n = uids.length;
    const lc = 92;
    const hc = 129;
    // Largeur bornée à la colonne Chakra + Soutiens, dont les cartes s'arrêtent au-dessus de la main.
    const pas = n <= 1 ? lc : Math.min(lc + 6, (MAIN_LARGEUR - lc) / (n - 1));
    const largeur = Math.max(lc, (n - 1) * pas + lc);
    const rot = angles(n, -6, 6);
    const milieu = (n - 1) / 2;
    return (
      <div
        data-drop={`${MOI}|hand`}
        data-pas={pas}
        data-marge={lc / 2 - pas / 2}
        style={{ position: 'absolute', left: 640 - largeur / 2, top: MAIN_HAUT, width: largeur, height: hc, zIndex: 20, pointerEvents: glisse?.actif ? 'auto' : 'none' }}
      >
        <div style={{ position: 'absolute', right: '100%', top: 34, marginRight: 10, fontSize: 11, color: '#fff4c4', whiteSpace: 'nowrap', textShadow: '0 0 6px #140e16' }}>Ta main · {n}</div>
        {uids.map((uid, i) => {
          const ecart = milieu > 0 ? Math.abs(i - milieu) / milieu : 0;
          // L'emplacement (fixe) garde le survol pendant que la carte se lève.
          return (
            <div key={uid} className="crep-main-place" style={{ position: 'absolute', left: i * pas, top: 0, width: lc, height: hc, pointerEvents: 'auto' }}>
              <div
                className="crep-tuile crep-main-carte crep-main-moi"
                {...gestes(uid, undefined, true)}
                style={{
                  width: lc, height: hc, boxSizing: 'border-box', borderRadius: 8, background: FOND_CARTE,
                  border: `3px solid ${uid === choisie ? '#f7c21b' : '#fff4de'}`, ['--rot' as string]: `${rot[i]}deg`, ['--lift' as string]: `${Math.round(ecart * ecart * 12)}px`,
                  boxShadow: '0 6px 16px rgba(10,5,15,.55)', overflow: 'hidden', display: 'flex', flexDirection: 'column',
                } as CSSProperties}
              >
                <Recto cardId={state.cards[uid].cardId} />
              </div>
            </div>
          );
        })}
      </div>
    );
  })();

  // ----- Détail de carte -----

  // Carte montrée à gauche : celle survolée, sinon celle choisie (clic), sinon ton Leader.
  // Deux présentations au choix (menu de la partie) : « texte » = fiche plus haute avec les effets mis
  // en forme ; « carte » = la carte elle-même en grand, assez pour lire son texte.
  const detail = (() => {
    const montree = survol && state.cards[survol] ? survol : choisie && state.cards[choisie] ? choisie : null;
    if (apercu === 'carte' && !survol) return null;
    const uid = montree ?? zones(MOI).leader[0];
    const c = carte(uid);
    const d = c ? def(uid) : leaderDef(MOI);
    if (!d) return null;
    const col = couleurCarte(d);
    const s = soutienDe(d);
    const estLeader = d.type === 'Leader';
    const stats = d.type === 'Chakra' || d.type === 'Summon' ? null : [d.dmg ?? '–', c ? currentPower(state, uid!) : d.pow ?? '–', estLeader ? state.players[c?.owner ?? MOI].life : d.hp ?? '–'];
    const nomsStats = ['DMG', 'POW', estLeader ? 'Vie' : 'HP'];
    const couleursStats = ['#fff', JAUNE, VERT];
    const cond = conditionDe(d);
    const img = imageCarte(d.id);

    // Blocs d'effets, sur papier (fiche) ou sur fond de carte sombre (grande carte sans image : `nuit`).
    const blocs = (nuit: boolean) => (
      <>
        {s && d.support && (
          <div style={{ padding: 7, borderRadius: 8, flexShrink: 0, background: nuit ? '#3a2236' : 'rgba(162,36,28,.07)', border: nuit ? '1px solid #f08a2c' : '1px solid rgba(163,36,28,.35)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', color: nuit ? JAUNE : 'var(--encre-rouge)' }}>
              <span>Soutien · {s.nom}</span>
              <span style={{ flexShrink: 0, marginLeft: 6 }}>coût {d.supportCost ?? 0}</span>
            </div>
            <div style={{ color: nuit ? '#fff4c4' : 'var(--encre-douce)', margin: '2px 0 3px' }}>{MOMENTS[d.support.timing]}</div>
            <div><TexteEffet texte={s.texte} nuit={nuit} /></div>
          </div>
        )}
        {cond && (
          <div style={{ padding: 7, borderRadius: 8, flexShrink: 0, background: nuit ? '#2b2034' : 'rgba(107,90,58,.08)', border: nuit ? '1px solid rgba(255,244,222,.35)' : '1px solid rgba(107,90,58,.4)' }}>
            <div style={{ color: nuit ? JAUNE : 'var(--encre-rouge)', marginBottom: 2 }}>Conditions d'apparition</div>
            <TexteEffet texte={cond} nuit={nuit} />
          </div>
        )}
        {textesDe(d).map((t, i) => (
          <div key={i} style={{ flexShrink: 0 }}><TexteEffet texte={t} nuit={nuit} /></div>
        ))}
        {c && c.damage > 0 && <div style={{ color: nuit ? '#ff8a7a' : '#b3261e', flexShrink: 0 }}>Dégâts : {c.damage}</div>}
      </>
    );

    if (apercu === 'carte') {
      // Proposition B : la carte en grand (360 × 503), par-dessus la colonne de gauche, au survol.
      return (
        <div
          style={{
            position: 'absolute', left: 12, top: 110, width: 360, height: 503, boxSizing: 'border-box', borderRadius: 16, overflow: 'hidden', zIndex: 30,
            border: '3px solid #fff4de', background: FOND_CARTE, boxShadow: '0 16px 40px rgba(10,5,15,.7)', pointerEvents: 'none', display: 'flex', flexDirection: 'column',
          }}
        >
          {img ? (
            <img src={img} alt={nomAffiche(d)} draggable={false} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
          ) : (
            <>
              <div style={{ background: col, padding: '8px 12px', fontSize: 22, lineHeight: 1.1 }}>{nomAffiche(d)}</div>
              <div style={{ fontSize: 12, padding: '4px 12px', color: '#fff4c4' }}>{ligneTypes(d)}</div>
              <div style={{ height: 90, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 64, color: col }}>{monogramme(d)}</div>
              <div style={{ flexGrow: 1, padding: '4px 12px 8px', display: 'flex', flexDirection: 'column', gap: 7, fontSize: 13, lineHeight: 1.4, overflow: 'hidden' }}>{blocs(true)}</div>
              {stats && (
                <div style={{ display: 'flex', justifyContent: 'space-around', fontSize: 20, padding: '6px 0', background: INK }}>
                  {stats.map((v, i) => <span key={i} style={{ color: couleursStats[i] }}>{v}</span>)}
                </div>
              )}
            </>
          )}
        </div>
      );
    }

    // Proposition A : fiche en parchemin (324 de large rouleau compris, 336 de haut au plus : elle
    // s'arrête au-dessus de ta main), en-tête avec vignette et caractéristiques, effets en dessous.
    return (
      <Parchemin
        style={{ left: 16, top: 296, width: 324 }}
        papier={{ maxHeight: 336, padding: '12px 14px 12px 16px', display: 'flex', flexDirection: 'column', gap: 8 }}
      >
        <div style={{ display: 'flex', gap: 10, flexShrink: 0 }}>
          <div style={{ width: 120, height: 168, flexShrink: 0, boxSizing: 'border-box', borderRadius: 9, background: FOND_CARTE, border: '2px solid #6b5a3a', overflow: 'hidden', display: 'flex', flexDirection: 'column', position: 'relative', color: '#fff' }}>
            <Recto cardId={d.id} stats={false} />
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
            <div style={{ fontSize: 15, lineHeight: 1.15 }}>{nomAffiche(d)}</div>
            <div style={{ fontSize: 10, color: 'var(--encre-douce)' }}>{ligneTypes(d) || d.type}</div>
            {stats && (
              <div style={{ display: 'flex', gap: 4, marginTop: 'auto' }}>
                {stats.map((v, i) => (
                  <div key={i} style={{ padding: '2px 4px', borderRadius: 7, background: INK, textAlign: 'center', minWidth: 30 }}>
                    <div style={{ fontSize: 9, color: '#fff4c4' }}>{nomsStats[i]}</div>
                    <div style={{ fontSize: 16, lineHeight: 1.1, color: couleursStats[i] }}>{v}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
        <div className="crep-defile" style={{ display: 'flex', flexDirection: 'column', gap: 7, fontSize: 11.5, lineHeight: 1.4, minHeight: 0, overflowY: 'auto' }}>{blocs(false)}</div>
      </Parchemin>
    );
  })();

  // ----- Riposte -----

  const panneauRiposte = (() => {
    if (!attaque) return null;
    const cible = carte(attaque.cible);
    if (!cible) return null;
    const defenseur = cible.owner;
    // Jamais les Soutiens de l'adversaire à l'écran en ligne (voir declarer).
    if (enLigne && defenseur !== MOI) return null;
    const at = findCardLocation(state, attaque.cible);
    const surLeader = at?.zone === 'leader';
    const a = def(attaque.attaquant);
    const liste = ripostes(attaque).slice(0, 3);
    return (
      <div className="crep-panneau" {...deplacable('reponse')} style={{ left: 960, top: 166, width: 300, height: 248, zIndex: 40, ...decale('reponse') }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
          <div className="crep-panneau-titre">Riposte !</div>
          <div className="crep-panneau-note" style={{ marginLeft: 'auto' }}>Chakra dispo : {availableChakra(state, defenseur)}</div>
        </div>
        <div className="crep-panneau-texte">
          {nomAffiche(a)} attaque {surLeader ? 'ton Leader' : nomAffiche(def(attaque.cible))} · {surLeader ? `DMG ${a?.dmg ?? 0}` : `POW ${currentPower(state, attaque.attaquant)}`}
        </div>
        {liste.map((r) => {
          const s = soutienDe(r.def);
          return (
            <button
              key={r.uid}
              className="crep-option"
              disabled={!r.jouable}
              onClick={() => {
                setChoisie(r.uid);
                act({ type: 'flipChakra', player: defenseur, count: r.cout, faceUp: false }, { type: 'flip', uid: r.uid });
              }}
            >
              <span className="crep-cout">{r.cout}</span>
              <span style={{ fontSize: 12, flexGrow: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s?.nom}</span>
              <span className="crep-panneau-note" style={{ fontSize: 10, flexShrink: 0 }}>{nomAffiche(r.def)}</span>
            </button>
          );
        })}
        <button onClick={passer} className="crep-bouton-papier" style={{ marginTop: 'auto', flexShrink: 0 }}>
          Passer · Espace
        </button>
      </div>
    );
  })();

  // ----- Mode assisté : fenêtre de réponse (riposte, chaîne) et choix de cartes -----

  const cadrePanneau: CSSProperties = { left: 960, top: 166, width: 300, maxHeight: 300, zIndex: 40 };

  const contexteCombat = (() => {
    const b = state.battle;
    const lien = state.chain[state.chain.length - 1];
    if (lien) {
      const d = def(lien.uid);
      return `${nomJoueur(lien.player)} : ${d?.support?.name ?? nomAffiche(d)} (${nomAffiche(d)})`;
    }
    if (!b) return '';
    const surLeader = findCardLocation(state, b.target)?.zone === 'leader';
    return `${nomAffiche(def(b.attacker))} attaque ${surLeader ? 'le Leader' : nomAffiche(def(b.target))}`;
  })();

  const panneauReponse = (() => {
    const w = state.window;
    if (!assiste || !w || choix) return null;
    if (!peutAgir(w.player)) {
      return (
        <div className="crep-panneau attente" {...deplacable('reponse')} style={{ ...cadrePanneau, ...decale('reponse') }}>
          <div style={{ fontSize: 16, color: 'var(--encre-rouge)' }}>En attente de la riposte adverse…</div>
          <div className="crep-panneau-texte">{contexteCombat}</div>
        </div>
      );
    }
    const joueur = w.player;
    const options = [...zones(joueur).support.filter((u) => !state.cards[u].faceUp), ...zones(joueur).hand]
      .filter((u) => def(u)?.support)
      .map((u) => ({ uid: u, d: def(u)!, refus: supportRefusal(state, joueur, u) }))
      .filter((o) => o.refus === null || /Chakra nécessaires/.test(o.refus));
    return (
      <div className="crep-panneau" {...deplacable('reponse')} style={{ ...cadrePanneau, ...decale('reponse') }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
          <div className="crep-panneau-titre">{w.kind === 'attack' ? 'Riposte !' : 'Réponse ?'}</div>
          <div className="crep-panneau-note" style={{ marginLeft: 'auto' }}>Chakra dispo : {availableChakra(state, joueur)}</div>
        </div>
        <div className="crep-panneau-texte">
          {enLigne ? '' : `${nomJoueur(joueur)} · `}{contexteCombat}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, overflowY: 'auto', minHeight: 0 }}>
          {options.length === 0 && <div className="crep-panneau-note">Aucun Soutien activable maintenant.</div>}
          {options.map((o) => {
            const jouable = o.refus === null;
            const depuisMain = zones(joueur).hand.includes(o.uid);
            return (
              <button
                key={o.uid}
                className="crep-option"
                disabled={!jouable}
                title={o.refus ?? o.d.support!.text}
                onClick={() => {
                  setChoisie(o.uid);
                  activerSoutien(o.uid);
                }}
              >
                {/* Aperçu de la carte, coût en Chakra en petit sceau dans le coin (survol = fiche complète). */}
                <span
                  onPointerEnter={() => setSurvol(o.uid)}
                  onPointerLeave={() => setSurvol((v) => (v === o.uid ? null : v))}
                  style={{
                    position: 'relative', flexShrink: 0, width: 44, height: 62, margin: '3px 4px 3px 0',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 16, color: CREAM,
                    background: fondImage(imageCarte(o.d.id), couleurCarte(o.d)), border: '2px solid ' + CREAM,
                    borderRadius: 2, boxShadow: '0 1px 4px rgba(0,0,0,.45)',
                  }}
                >
                  {!imageCarte(o.d.id) && monogramme(o.d)}
                  <span className="crep-cout" style={{ position: 'absolute', top: -5, right: -7, width: 18, height: 18, fontSize: 11 }}>
                    {o.d.supportCost ?? 0}
                  </span>
                </span>
                <span style={{ fontSize: 12, flexGrow: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{o.d.support!.name}</span>
                <span className="crep-panneau-note" style={{ fontSize: 10, flexShrink: 0 }}>{depuisMain ? 'main' : nomAffiche(o.d)}</span>
              </button>
            );
          })}
        </div>
        <button
          onClick={() => act({ type: 'passResponse', player: joueur })}
          className="crep-bouton-papier"
          style={{ marginTop: 'auto', flexShrink: 0 }}
        >
          Passer · Espace
        </button>
      </div>
    );
  })();

  /** Panneau de choix de cartes : choix local (cibles, sacrifices) ou choix demandé par un effet (`state.pending`). */
  const panneauChoix = (() => {
    const attente = state.pending?.[0];
    let c: ChoixLocal | null = choix;
    let annulable = !!choix;
    if (!c && assiste && attente) {
      if (!peutAgir(attente.player)) {
        return (
          <div className="crep-panneau attente" {...deplacable('reponse')} style={{ ...cadrePanneau, ...decale('reponse') }}>
            <div style={{ fontSize: 16, color: 'var(--encre-rouge)' }}>L'adversaire fait un choix…</div>
            <div className="crep-panneau-texte">{nomAffiche(def(attente.source))}</div>
          </div>
        );
      }
      c = {
        titre: `${enLigne ? '' : `${nomJoueur(attente.player)} · `}${nomAffiche(def(attente.source))}`,
        consigne: attente.prompt,
        candidats: attente.candidates,
        min: attente.min,
        max: attente.max,
        valider: (uids) => act({ type: 'chooseCards', player: attente.player, uids }),
      };
      annulable = false;
    }
    if (!c) return null;
    const courant = c;
    const ok = selection.length >= courant.min && selection.length <= courant.max;
    const basculer = (uid: string) =>
      setSelection((sel) => (sel.includes(uid) ? sel.filter((u) => u !== uid) : courant.max === 1 ? [uid] : sel.length < courant.max ? [...sel, uid] : sel));
    const lieu = (uid: string) => {
      const at = findCardLocation(state, uid);
      if (!at) return '';
      const camp = at.player === MOI ? '' : ' adv.';
      return ({ leader: 'Leader', characters: 'en jeu', hand: 'main', deck: 'deck', trash: 'défausse', support: 'Soutien' } as Record<string, string>)[at.zone] + camp;
    };
    return (
      <div className="crep-panneau" {...deplacable('choix')} style={{ left: 290, top: 150, width: 700, gap: 8, padding: '14px 18px 14px 36px', zIndex: 45, ...decale('choix') }}>
        <div className="crep-panneau-titre" style={{ fontSize: 20 }}>{courant.titre}</div>
        <div style={{ fontSize: 12.5, lineHeight: 1.45 }}>{courant.consigne}</div>
        <div className="crep-panneau-note">
          {courant.min === courant.max ? `Choisis ${courant.max} carte(s)` : `Choisis de ${courant.min} à ${courant.max} carte(s)`} · {selection.length} choisie(s)
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, maxHeight: 290, overflowY: 'auto', padding: 2 }}>
          {courant.candidats.length === 0 && <div className="crep-panneau-note" style={{ fontSize: 12 }}>Aucune carte possible.</div>}
          {courant.candidats.map((uid) => (
            <div key={uid} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3 }}>
              <div
                className="crep-candidat"
                onClick={() => basculer(uid)}
                onMouseEnter={() => setSurvol(uid)}
                onMouseLeave={() => setSurvol(null)}
                style={{
                  position: 'relative', width: 74, height: 104, boxSizing: 'border-box', borderRadius: 8, overflow: 'hidden', cursor: 'pointer', background: FOND_CARTE,
                  display: 'flex', flexDirection: 'column', border: `3px solid ${selection.includes(uid) ? 'var(--encre-rouge)' : '#6b5a3a'}`,
                  boxShadow: selection.includes(uid) ? '0 0 0 2px #f8efd5, 0 0 0 3.5px var(--encre-rouge), 0 4px 8px rgba(60,20,10,.35)' : '0 2px 4px rgba(60,40,10,.3)', color: '#fff',
                }}
              >
                <Recto cardId={state.cards[uid]?.cardId} pow={currentPower(state, uid)} />
              </div>
              <div style={{ fontSize: 9, color: 'var(--encre-douce)' }}>{lieu(uid)}</div>
            </div>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
          {annulable && (
            <button onClick={() => setChoix(null)} className="crep-bouton-papier">
              Annuler · Échap
            </button>
          )}
          <button
            disabled={!ok}
            onClick={() => {
              courant.valider(selection);
              setChoix(null);
              setSelection([]);
            }}
            className="crep-bouton-principal"
            style={{ height: 30 }}
          >
            Valider
          </button>
        </div>
      </div>
    );
  })();

  // ----- Journal : ce que le moteur et les joueurs ont fait (dernières entrées) -----

  const journal = (() => {
    if (!state.turn.firstPlayer) return null;
    const miroir = prenom(leaderDef(MOI)) === prenom(leaderDef(LUI));
    const qui = (p: PlayerId | null) =>
      p === null ? '' : enLigne ? (p === MOI ? 'Toi' : 'Adv.') : `${prenom(leaderDef(p))}${miroir ? (p === MOI ? ' (bas)' : ' (haut)') : ''}`;
    // En ligne, les refus « ⚠ » de l'adversaire ne te concernent pas.
    const lignes = state.log.filter((e) => !(enLigne && e.text.startsWith('⚠') && e.player !== MOI)).slice(-9);
    return (
      <div
        className="crep-etiquette"
        style={{
          position: 'absolute', left: 1030, top: 466, width: 236, padding: '5px 9px', zIndex: 30,
        }}
      >
        <div
          className="crep-lien"
          onClick={() => setJournalOuvert(!journalOuvert)}
          title={journalOuvert ? 'Replier le journal' : 'Déplier le journal'}
          style={{ fontSize: 11, color: '#fff4c4', display: 'flex', justifyContent: 'space-between', cursor: 'pointer' }}
        >
          <span>Journal</span>
          <span>{journalOuvert ? '▾' : '▸'}</span>
        </div>
        {journalOuvert && (
          // Les plus récentes en bas ; si le texte déborde, ce sont les plus anciennes qui sortent par le haut.
          <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', gap: 2, marginTop: 3, height: 168, overflow: 'hidden' }}>
            {lignes.map((e, i) => {
              const refus = e.text.startsWith('⚠');
              const coul = e.player ? (couleurJoueur(e.player) === 'red' ? '#e2471c' : couleurJoueur(e.player) === 'blue' ? '#4fa3e8' : '#fff4c4') : '#f7c21b';
              return (
                <div key={`${e.seq}-${i}`} style={{ fontSize: 10, lineHeight: 1.25, color: refus ? '#f7a21b' : '#fff', opacity: i < lignes.length - 4 ? 0.65 : 1 }}>
                  {e.player && <span style={{ color: coul }}>{qui(e.player)} · </span>}
                  {e.text}
                </div>
              );
            })}
          </div>
        )}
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
      // En ligne, seul l'hôte lance (un seul tirage).
      if (enLigne && MOI !== 'p1') {
        boutons = [];
        texte = <>{texte} L'adversaire lance les dés…</>;
      }
    } else if (!lobby.startingPlayer) {
      const g = lobby.dice.first;
      titre = `${nom(g)} : ${Math.max(lobby.dice.p1, lobby.dice.p2)} !`;
      texte = `Dés : Toi ${lobby.dice[MOI]} · Adversaire ${lobby.dice[LUI]}. ${g === MOI ? 'Tu choisis' : "L'adversaire choisit"} qui commence.`;
      boutons = [
        { libelle: g === MOI ? 'Je commence' : "L'adversaire commence", principal: true, action: () => act({ type: 'chooseFirst', player: g, first: g }) },
        { libelle: g === MOI ? "L'adversaire commence" : 'Tu commences', action: () => act({ type: 'chooseFirst', player: g, first: opponentOf(g) }) },
      ];
      if (enLigne && g !== MOI) boutons = [];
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
      // En ligne, la main de l'adversaire reste cachée : on attend sa décision.
      if (enLigne && second !== MOI) {
        boutons = [];
        cartesMain = [];
        texte = <>{nom(lobby.startingPlayer)} {lobby.startingPlayer === MOI ? 'commences' : 'commence'}. L'adversaire décide de garder sa main ou d'en piocher une nouvelle…</>;
      }
    }
    // Main du mulligan en cartes : 84 × 118, éventail léger ; clic = détail (panneau de gauche).
    const pasMain = 92;
    const largeur = Math.max(420, Math.min(820, cartesMain.length * pasMain + 40));
    const rotMain = angles(cartesMain.length, -5, 5);
    return (
      <Parchemin
        {...deplacable('avant-partie')}
        style={{ left: 640 - (largeur + 18) / 2, top: cartesMain.length ? 168 : 250, width: largeur + 18, zIndex: 25, ...decale('avant-partie') }}
        papier={{ padding: '16px 18px 16px 20px', display: 'flex', flexDirection: 'column', gap: 10 }}
      >
        <div style={{ fontSize: 30, lineHeight: 1, color: 'var(--encre-rouge)' }}>{titre}</div>
        <div style={{ fontSize: 12, lineHeight: 1.4 }}>{texte}</div>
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
                onPointerEnter={() => setSurvol(uid)}
                onPointerLeave={() => setSurvol((v) => (v === uid ? null : v))}
                style={{
                  position: 'relative', width: 84, height: 118, flexShrink: 0, boxSizing: 'border-box', borderRadius: 8, background: FOND_CARTE, cursor: 'pointer',
                  border: `3px solid ${uid === choisie ? '#f7c21b' : '#6b5a3a'}`, ['--rot' as string]: `${rotMain[i]}deg`, boxShadow: '0 6px 12px rgba(60,40,10,.4)',
                  overflow: 'hidden', display: 'flex', flexDirection: 'column', color: '#fff',
                } as CSSProperties}
              >
                <Recto cardId={state.cards[uid].cardId} />
              </div>
            ))}
          </div>
        )}
        <div style={{ display: 'flex', gap: 10 }}>
          {boutons.map((b) => (
            <button key={b.libelle} onClick={b.action} className={b.principal ? 'crep-bouton-principal' : 'crep-bouton-papier'} style={{ flexGrow: 1, height: 34, fontSize: 14 }}>
              {b.libelle}
            </button>
          ))}
        </div>
      </Parchemin>
    );
  })();

  // ----- Visionneuse de pile (défausse, deck, exclusion) -----

  const visionneuse = (() => {
    if (!pile) return null;
    const uids = zones(pile.joueur)[pile.zone];
    const proprio = pile.joueur === MOI ? '' : ' adverse';
    return (
      <Parchemin
        {...deplacable('pile')}
        style={{ left: 370, top: 120, width: 640, height: 440, zIndex: 25, opacity: glisse ? 0.25 : 1, pointerEvents: glisse ? 'none' : 'auto', ...decale('pile') }}
        papier={{ height: '100%', padding: '14px 16px 14px 18px', display: 'flex', flexDirection: 'column', gap: 10 }}
      >
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
          <div style={{ fontSize: 26, lineHeight: 1, color: 'var(--encre-rouge)' }}>
            {LIBELLES_ZONES[pile.zone]}{proprio}
          </div>
          <div style={{ fontSize: 11, color: 'var(--encre-douce)', flexGrow: 1 }}>
            {uids.length} carte{uids.length > 1 ? 's' : ''}{pile.zone === 'deck' ? ' · du dessus vers le dessous' : ''} · glisse une carte vers une zone
          </div>
          {pile.zone === 'deck' && (
            <button
              onClick={() => act({ type: 'shuffle', zone: { player: pile.joueur, zone: 'deck' }, seed: newSeed() })}
              className="crep-bouton-papier"
              style={{ fontSize: 12, height: 26, padding: '0 12px' }}
            >
              Mélanger
            </button>
          )}
          <button onClick={() => setPile(null)} className="crep-bouton-papier" style={{ fontSize: 12, height: 26, padding: '0 12px' }}>
            Fermer · Échap
          </button>
        </div>
        <div className="crep-defile" style={{ display: 'flex', flexWrap: 'wrap', gap: 10, overflowY: 'auto', alignContent: 'flex-start', paddingTop: 4 }}>
          {uids.length === 0 && <div style={{ fontSize: 13, color: 'var(--encre-douce)' }}>Aucune carte.</div>}
          {uids.map((uid) => {
            return (
              <div
                key={uid}
                className="crep-tuile"
                {...gestes(uid, undefined, true)}
                style={{
                  width: 84, height: 118, boxSizing: 'border-box', borderRadius: 8, background: FOND_CARTE, border: `3px solid ${uid === choisie ? '#f7c21b' : '#6b5a3a'}`,
                  overflow: 'hidden', display: 'flex', flexDirection: 'column', flexShrink: 0, color: '#fff',
                }}
              >
                <Recto cardId={state.cards[uid].cardId} />
              </div>
            );
          })}
        </div>
      </Parchemin>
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
    // Règles auto : Refresh et Pioche se font seuls au début du tour, les pastilles ne font qu'indiquer la phase.
    if (assiste && id !== 'end') return;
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

  const boutonPetit: CSSProperties = { width: 78, padding: 0 };
  const pioche = (p: PlayerId, top: number, enLigne = false) => (
    <div style={{ position: 'absolute', left: enLigne ? 24 : 14, top, display: 'flex', flexDirection: enLigne ? 'row' : 'column', gap: 8 }}>
      <button className="crep-bouton-ofuda petit" style={boutonPetit} onClick={() => act({ type: 'draw', player: p, count: 1 })}>Piocher</button>
      <button className="crep-bouton-ofuda petit" style={boutonPetit} onClick={() => act({ type: 'shuffle', zone: { player: p, zone: 'deck' }, seed: newSeed() })}>Mélanger</button>
    </div>
  );

  return (
    <div ref={racine} className="crep-ecran" style={{ background: FOND_TABLE }} onPointerDown={() => menu && setMenu(null)} onContextMenu={(e) => e.preventDefault()}>
      <svg aria-hidden="true" width="1280" height="720" viewBox="0 0 1280 720" style={{ position: 'absolute', inset: 0 }}>
        <circle cx="640" cy="360" r="190" fill="#f6b46a" opacity="0.28" />
        <circle cx="640" cy="360" r="190" fill="none" stroke="#140e16" strokeWidth="9" strokeDasharray="420 30 160 50 300 40" opacity="0.8" />
        <circle cx="640" cy="360" r="150" fill="none" stroke="#fff4de" strokeWidth="2" strokeDasharray="4 10" opacity="0.35" />
        <path d="M60 362 C 300 350, 500 356, 640 360 S 1000 366, 1220 356 L 1222 364 C 1000 374, 800 370, 640 366 S 300 362, 58 370 Z" fill="#140e16" opacity="0.55" />
        <path d="M0 464 C 300 456, 900 460, 1280 456 L 1280 720 L 0 720 Z" fill="#140e16" opacity="0.35" />
        <path d="M0 0 L 1280 0 L 1280 200 C 900 206, 300 202, 0 206 Z" fill="#140e16" opacity="0.35" />
      </svg>

      {refus && (
        <div
          onClick={() => setRefus(null)}
          className="crep-alerte"
          style={{ position: 'absolute', left: 440, top: 44, width: 400, zIndex: 60, padding: '9px 16px', fontSize: 13, textAlign: 'center', cursor: 'pointer' }}
        >
          <span style={{ color: 'var(--encre-rouge)' }}>⚠</span> {refus}
        </div>
      )}
      <div className="crep-barre" style={{ position: 'absolute', left: 0, top: 0, width: 1280, height: 34, display: 'flex', alignItems: 'center', gap: 16, padding: '0 18px', boxSizing: 'border-box' }}>
        <div className="crep-lien" title="Menu de la partie" style={{ fontSize: 15, color: '#fff4c4' }} onClick={menuPartie} onContextMenu={menuPartie}>
          {enJeu ? `Tour ${tour.number} · ${actif === MOI ? 'Toi' : 'Adversaire'}` : 'Avant-partie'}
          <span style={{ fontSize: 11, opacity: 0.7, marginLeft: 8 }}>{state.settings.assisted ? '· Règles auto' : '· Bac à sable'}</span>
        </div>
        <div style={{ display: 'flex', gap: 6, flexGrow: 1, justifyContent: 'center' }}>
          {PHASES.map((ph) => {
            const on = enJeu && tour.phase === ph.id;
            return (
              <div
                key={ph.id}
                title={assiste && (ph.id === 'refresh' || ph.id === 'draw') ? `${titresPhases[ph.id].split(' :')[0]} : automatique au début du tour (règles auto)` : titresPhases[ph.id]}
                className={`crep-phase-pastille${on ? ' on' : ''}${enJeu && ph.id !== 'main' && (!assiste || ph.id === 'end') ? ' crep-phase' : ''}`}
                onClick={() => clicPhase(ph.id)}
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
          className="crep-bouton-ofuda petit"
        >
          Annuler
        </button>
        <button
          onClick={() => clicPhase('end')}
          disabled={!enJeu}
          className="crep-bouton-principal petit"
        >
          Fin du tour
        </button>
      </div>

      {rendreCote(LUI)}
      {rendreCote(MOI)}
      {pioche(LUI, 52)}
      {pioche(MOI, 676, true)}

      {rendreTerrain(LUI, LIGNES_LUI.perso)}
      {rendreTerrain(MOI, LIGNES_MOI.perso)}

      {compteurVie}
      <FlecheAttaque state={state} locale={flecheLocale} tenue={!!attaque} />
      {mainAdverse}
      {detail}
      {panneauRiposte}
      {journal}
      {panneauReponse}
      {panneauChoix}
      {bandeau && (() => {
        const p = bandeau.joueur;
        const miroir = prenom(leaderDef(MOI)) === prenom(leaderDef(LUI));
        const camp = `${prenom(leaderDef(p))}${miroir ? (p === MOI ? ' (bas)' : ' (haut)') : ''}`;
        return (
          <BandeauTour
            key={bandeau.tour}
            accent="Début"
            titre="du tour"
            sous={enLigne ? `Tour ${bandeau.tour} · À toi de jouer` : `Tour ${bandeau.tour} · ${camp}`}
            couleur={couleurJoueur(p) === 'blue' ? '#2f6fc0' : '#a3241c'}
            onFin={() => setBandeau(null)}
          />
        );
      })()}
      {maMain}

      {/* Aide : à droite de la main (qui occupe 290 → 990 en bas). */}
      <div style={{ position: 'absolute', left: 1000, right: 14, bottom: 8, display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', columnGap: 12, rowGap: 2, fontSize: 11, color: '#fff4c4' }}>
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
          style={{ position: 'absolute', left: menu.x, top: menu.y, width: 248 }}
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
      {/* Vrai glisser-déposer : la carte saisie quitte sa place (elle n'est plus que sous le pointeur). */}
      {/* Soutien activable : la lueur cyan respire (coupée si mouvement réduit). */}
      <style>{`@keyframes crep-activable{50%{filter:brightness(1.25)}}.crep-activable{animation:crep-activable 1.4s ease-in-out infinite}@media (prefers-reduced-motion: reduce){.crep-activable{animation:none}}`}</style>
      {glisse?.actif && <style>{`[data-carte="${CSS.escape(glisse.uid)}"]{opacity:0 !important;}`}</style>}
      {fantome}
    </div>
  );
}
