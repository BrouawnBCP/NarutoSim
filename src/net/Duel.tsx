// Mode Duel (chantier D) : partie à deux en ligne, en pair-à-pair (PeerJS), sur la table « Crépuscule ».
//
// L'hôte (p1, qui crée la salle) détient la partie et son historique ; l'invité (p2) lui envoie ses
// gestes, l'hôte les applique avec le moteur puis renvoie l'état complet. « Annuler » devient une
// demande que l'adversaire accepte ou refuse. Une coupure laisse RECONNECT_MS pour revenir (même code).
// Pas de comptes pour l'instant : on partage un code de salle ou un lien d'invitation.

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { newSeed, type GameAction } from '../game/actions';
import { demoDecks, demoLockedDeck } from '../game/catalog';
import { createInitialState } from '../game/reducer';
import { createSession, dispatch, type Session } from '../game/history';
import type { GameState, PlayerId } from '../game/types';
import { AideClavier, BandeauBas, BandeauEncre, DecorAccueil, EventailDos, FOND_ACCUEIL } from '../ui/crepuscule/Accueil';
import { Scene } from '../ui/crepuscule/Scene';
import { couleurCarte, defDe, nomAffiche } from '../ui/crepuscule/cartes';
import { Table } from '../ui/crepuscule/Table';
import { Parchemin } from '../ui/crepuscule/Visuels';
import { useReconnect, type Reconnecting } from './reconnect';
import { Room, roomFromUrl, roomUrl, type RoomHandlers } from './room';
import { RECONNECT_MS } from './session';

/** Messages du Duel : deck choisi par l'invité, ses gestes, état officiel de l'hôte, départ volontaire. */
export type DuelMessage =
  | { kind: 'deck'; deckId: string }
  | { kind: 'actions'; actions: GameAction[] }
  | { kind: 'state'; state: GameState }
  | { kind: 'leave' };

type Etape =
  | { type: 'choix' }
  | { type: 'saisie' }
  | { type: 'attente'; code: string }
  | { type: 'connexion'; code: string }
  | { type: 'partie' }
  | { type: 'fin'; message: string };

/** Partie neuve de l'hôte : chaque joueur avec le deck qu'il a choisi, avant-partie prête pour les dés. */
function partieDuel(deckHote: string, deckInvite: string): Session {
  const initial = createInitialState({ p1: 'Hôte', p2: 'Invité' });
  let s = createSession({ ...initial, settings: { ...initial.settings, assisted: false } });
  for (const [player, deckId] of [['p1', deckHote], ['p2', deckInvite]] as const) {
    const locked = demoLockedDeck(deckId, newSeed());
    if (locked) s = dispatch(s, { type: 'lockDeck', player, locked });
  }
  return createSession(s.state);
}

/** Deck choisi, gardé d'une partie à l'autre sur cet ordinateur. */
const CLE_DECK = 'narutosimu.deck';
function deckRetenu(): string {
  const id = localStorage.getItem(CLE_DECK);
  const decks = demoDecks();
  return decks.find((d) => d.id === id)?.id ?? decks[0]?.id ?? '';
}

/** Partie en cours gardée dans l'onglet : après un F5, on retrouve la table et on se reconnecte. */
const CLE = 'narutosimu.duel';
/** Au-delà (onglet laissé de côté), la partie sauvegardée est oubliée. */
const GARDE_MS = 6 * 3600 * 1000;

interface Sauvegarde {
  code: string;
  me: PlayerId;
  /** Invité : son jeton ; hôte : celui de l'invité accepté. */
  token?: string;
  state: GameState;
  at: number;
}

function lireSauvegarde(): Sauvegarde | null {
  try {
    const s = JSON.parse(sessionStorage.getItem(CLE) ?? 'null') as Sauvegarde | null;
    return s && Date.now() - s.at < GARDE_MS ? s : null;
  } catch {
    return null;
  }
}

/** Un Duel est à reprendre dans cet onglet (après un F5) : l'application ouvre directement le Duel. */
export const duelEnCours = (): boolean => lireSauvegarde() !== null;

function ecrireSauvegarde(s: Sauvegarde | null) {
  try {
    if (s) sessionStorage.setItem(CLE, JSON.stringify(s));
    else sessionStorage.removeItem(CLE);
  } catch {
    // Stockage plein ou interdit : pas de reprise après un F5.
  }
}

/** Retire le code d'invitation de l'adresse (un F5 ne rejoint pas une salle fermée). */
function oublierInvitation() {
  if (roomFromUrl()) history.replaceState(null, '', location.pathname);
}

export function Duel({ accueil }: { accueil: () => void }) {
  const invitation = useRef(roomFromUrl());
  const [etape, setEtape] = useState<Etape>({ type: 'choix' });
  const [session, setSession] = useState<Session | null>(null);
  const [moi, setMoi] = useState<PlayerId>('p1');
  const [coupure, setCoupure] = useState<Reconnecting | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [copie, setCopie] = useState(false);
  const [deck, setDeckBrut] = useState(deckRetenu);
  const deckRef = useRef(deck);
  deckRef.current = deck;
  const setDeck = (id: string) => {
    localStorage.setItem(CLE_DECK, id);
    setDeckBrut(id);
  };
  const room = useRef<Room<DuelMessage> | null>(null);
  const sessionRef = useRef<Session | null>(null);
  sessionRef.current = session;
  const moiRef = useRef(moi);
  moiRef.current = moi;

  const publier = (s: Session) => {
    sessionRef.current = s;
    setSession(s);
    room.current?.send({ kind: 'state', state: s.state });
  };

  /** Gestes reçus (ou faits par l'hôte lui-même) : appliqués chez l'hôte, état renvoyé. */
  const appliquer = (actions: GameAction[]) => {
    const s = sessionRef.current;
    if (!s) return;
    publier(actions.reduce((acc, a) => dispatch(acc, a), s));
  };

  const handlers = (): RoomHandlers<DuelMessage> => ({
    onOpen: (code, me) => {
      setMoi(me);
      setEtape(me === 'p1' ? { type: 'attente', code } : { type: 'connexion', code });
    },
    onPeerConnected: () => {
      setErreur(null);
      // Retour après coupure : l'hôte renvoie l'état en cours. Première arrivée : l'invité annonce son deck,
      // l'hôte crée la partie en le recevant.
      if (moiRef.current === 'p1' && sessionRef.current) publier(sessionRef.current);
      if (moiRef.current === 'p2' && !sessionRef.current) room.current?.send({ kind: 'deck', deckId: deckRef.current });
      setEtape({ type: 'partie' });
    },
    onMessage: (msg) => {
      if (msg.kind === 'state' && moiRef.current === 'p2') {
        const s = { state: msg.state, past: [] };
        sessionRef.current = s;
        setSession(s);
      } else if (msg.kind === 'deck' && moiRef.current === 'p1') {
        if (!sessionRef.current) publier(partieDuel(deckRef.current, msg.deckId));
      } else if (msg.kind === 'actions' && moiRef.current === 'p1') {
        appliquer(msg.actions);
      } else if (msg.kind === 'leave') {
        terminer("L'adversaire a quitté la partie.");
      }
    },
    onClose: () => {
      const r = room.current;
      if (!r || !sessionRef.current) {
        terminer('Connexion perdue avant le début de la partie.');
        return;
      }
      room.current = null;
      r.close();
      setCoupure({ me: r.me, code: codeDe(), token: r.token, until: Date.now() + RECONNECT_MS, claim: true });
    },
    onError: (message, type) => {
      if (type === 'peer-unavailable') setErreur('Salle introuvable : vérifie le code (ou l\'hôte est parti).');
      else if (type === 'unavailable-id') setErreur('Ce code de salle est déjà pris. Réessaie.');
      else if (type === 'network' || type === 'server-error' || type === 'socket-error') setErreur('Pas de connexion au serveur de mise en relation.');
      else setErreur(message);
    },
  });

  const codeRef = useRef('');
  const codeDe = () => codeRef.current;
  useEffect(() => {
    if (etape.type === 'attente' || etape.type === 'connexion') codeRef.current = etape.code;
  }, [etape]);

  const terminer = (message: string) => {
    ecrireSauvegarde(null);
    room.current?.close();
    room.current = null;
    setCoupure(null);
    setEtape({ type: 'fin', message });
  };

  useReconnect<DuelMessage>(coupure, handlers, {
    onBack: (r) => {
      room.current = r;
      setCoupure(null);
      // L'hôte a pu jouer pendant la coupure : l'invité reçoit l'état à jour.
      if (r.me === 'p1' && sessionRef.current) r.send({ kind: 'state', state: sessionRef.current.state });
    },
    onGiveUp: (absent) => {
      setCoupure(null);
      terminer(absent ? "L'adversaire n'est pas revenu." : 'Connexion perdue.');
    },
  });

  const creer = () => {
    setErreur(null);
    oublierInvitation();
    room.current = Room.host<DuelMessage>(handlers());
  };
  const rejoindre = (code: string) => {
    setErreur(null);
    room.current = Room.join<DuelMessage>(code, handlers());
    codeRef.current = code.toUpperCase();
    setEtape({ type: 'connexion', code: code.toUpperCase() });
  };
  const quitter = () => {
    ecrireSauvegarde(null);
    room.current?.close(true);
    room.current = null;
    setCoupure(null);
    oublierInvitation();
    accueil();
  };

  // Partie sauvegardée (F5) : on la reprend ; sinon lien d'invitation : on rejoint directement.
  useEffect(() => {
    const sauve = lireSauvegarde();
    const code = invitation.current;
    if (sauve) {
      setMoi(sauve.me);
      moiRef.current = sauve.me;
      codeRef.current = sauve.code;
      const s = { state: sauve.state, past: [] };
      sessionRef.current = s;
      setSession(s);
      setEtape({ type: 'partie' });
      setCoupure({ me: sauve.me, code: sauve.code, token: sauve.token, until: Date.now() + RECONNECT_MS, claim: false });
    } else if (code) setEtape({ type: 'saisie' });
    return () => room.current?.close(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sauvegarde à chaque nouvel état (et au changement de connexion, pour le jeton).
  useEffect(() => {
    if (etape.type !== 'partie' || !session) return;
    const token = room.current?.token ?? coupure?.token;
    ecrireSauvegarde({ code: codeRef.current, me: moi, token, state: session.state, at: Date.now() });
  }, [session, etape, coupure, moi]);

  if (etape.type === 'partie' && session) {
    const state = session.state;
    const demande = state.undoRequest;
    const envoyer = (actions: GameAction[]) => (moi === 'p1' ? appliquer(actions) : room.current?.send({ kind: 'actions', actions }));
    return (
      <Table
        session={session}
        setSession={() => undefined}
        accueil={quitter}
        enLigne={{ moi, envoyer, demanderAnnulation: () => !demande && envoyer([{ type: 'requestUndo', player: moi }]) }}
      >
        {demande && demande.by !== moi && (
          <Parchemin style={{ left: 440, top: 250, width: 400, zIndex: 40 }} papier={{ padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontSize: 24, color: 'var(--encre-rouge)' }}>Annuler ?</div>
            <div style={{ fontSize: 12 }}>L'adversaire demande d'annuler la dernière action.</div>
            <div style={{ display: 'flex', gap: 10 }}>
              <button style={bouton(true)} onClick={() => envoyer([{ type: 'answerUndo', player: moi, accept: true }])}>Accepter</button>
              <button style={bouton(false)} onClick={() => envoyer([{ type: 'answerUndo', player: moi, accept: false }])}>Refuser</button>
            </div>
          </Parchemin>
        )}
        {demande && demande.by === moi && <Bandeau texte="Annulation demandée : en attente de l'adversaire…" />}
        {coupure && <Bandeau texte="Adversaire déconnecté : on attend son retour…" />}
      </Table>
    );
  }

  return (
    <Scene fond={FOND_ACCUEIL}>
      <div className="crep-ecran" style={{ background: FOND_ACCUEIL }}>
        <DecorAccueil />
        <EventailDos />
        <BandeauEncre titre="Duel" />
        <Parchemin style={{ left: 120, top: 170, width: 560, zIndex: 5 }} papier={{ padding: '20px 24px', display: 'flex', flexDirection: 'column', gap: 14 }}>
          {etape.type === 'choix' && (
            <>
              <div style={{ fontSize: 28, color: 'var(--encre-rouge)' }}>Affronte un ami</div>
              <div style={{ fontSize: 13, lineHeight: 1.5 }}>
                Choisis ton deck, puis crée une salle et envoie le lien à ton adversaire, ou entre le code qu'il t'a donné.
              </div>
              <ChoixDeck deck={deck} setDeck={setDeck} />
              <div style={{ display: 'flex', gap: 12 }}>
                <button style={bouton(true)} onClick={creer}>Créer une salle</button>
                <button style={bouton(false)} onClick={() => setEtape({ type: 'saisie' })}>Rejoindre</button>
              </div>
            </>
          )}
          {etape.type === 'saisie' && (
            <Saisie initial={invitation.current ?? ''} rejoindre={rejoindre} retour={() => setEtape({ type: 'choix' })}>
              <ChoixDeck deck={deck} setDeck={setDeck} />
            </Saisie>
          )}
          {etape.type === 'attente' && (
            <>
              <div style={{ fontSize: 28, color: 'var(--encre-rouge)' }}>Salle {etape.code}</div>
              <div style={{ fontSize: 13, lineHeight: 1.5 }}>Envoie ce lien à ton adversaire. La partie commence dès qu'il arrive.</div>
              <div style={{ fontSize: 12, padding: '8px 10px', background: 'rgba(60,30,20,.08)', borderRadius: 6, userSelect: 'all', wordBreak: 'break-all' }}>{roomUrl(etape.code)}</div>
              <div style={{ display: 'flex', gap: 12 }}>
                <button
                  style={bouton(true)}
                  onClick={() => void navigator.clipboard?.writeText(roomUrl(etape.code)).then(() => setCopie(true))}
                >
                  {copie ? 'Lien copié !' : 'Copier le lien'}
                </button>
                <button style={bouton(false)} onClick={quitter}>Annuler</button>
              </div>
            </>
          )}
          {etape.type === 'connexion' && (
            <>
              <div style={{ fontSize: 28, color: 'var(--encre-rouge)' }}>Salle {etape.code}</div>
              <div style={{ fontSize: 13 }}>Connexion à l'hôte…</div>
              <div>
                <button style={bouton(false)} onClick={quitter}>Annuler</button>
              </div>
            </>
          )}
          {etape.type === 'partie' && <div style={{ fontSize: 13 }}>Chargement de la partie…</div>}
          {etape.type === 'fin' && (
            <>
              <div style={{ fontSize: 28, color: 'var(--encre-rouge)' }}>Partie terminée</div>
              <div style={{ fontSize: 13 }}>{etape.message}</div>
              <div>
                <button style={bouton(true)} onClick={quitter}>Retour à l'accueil</button>
              </div>
            </>
          )}
          {erreur && <div style={{ fontSize: 12, color: '#b3261e' }}>{erreur}</div>}
        </Parchemin>
        <BandeauBas texte="Partie en pair-à-pair : rien n'est enregistré sur un serveur." />
        <AideClavier touches={[{ touche: 'Échap', libelle: 'Retour', action: quitter }]} />
      </div>
    </Scene>
  );
}

function Saisie({ initial, rejoindre, retour, children }: { initial: string; rejoindre: (code: string) => void; retour: () => void; children: ReactNode }) {
  const [code, setCode] = useState(initial);
  const propre = code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
  return (
    <form
      style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
      onSubmit={(e) => {
        e.preventDefault();
        if (propre) rejoindre(propre);
      }}
    >
      <div style={{ fontSize: 28, color: 'var(--encre-rouge)' }}>Rejoindre</div>
      <input
        autoFocus
        value={code}
        onChange={(e) => setCode(e.target.value)}
        placeholder="Code de la salle"
        style={{ font: 'inherit', fontSize: 20, padding: '8px 12px', borderRadius: 8, border: '2px solid #6b3a2a', textTransform: 'uppercase' }}
      />
      {children}
      <div style={{ display: 'flex', gap: 12 }}>
        <button type="submit" style={bouton(true)} disabled={!propre}>Rejoindre</button>
        <button type="button" style={bouton(false)} onClick={retour}>Retour</button>
      </div>
    </form>
  );
}

/** Decks proposés (decks de démo pour l'instant ; les decks construits viendront du chantier C). */
function ChoixDeck({ deck, setDeck }: { deck: string; setDeck: (id: string) => void }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ fontSize: 12 }}>Ton deck</div>
      <div role="radiogroup" style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        {demoDecks().map((d) => {
          const leader = defDe(d.leader);
          const choisi = d.id === deck;
          const total = Object.values(d.cards).reduce((a, n) => a + n, 0);
          return (
            <button
              key={d.id}
              type="button"
              role="radio"
              aria-checked={choisi}
              onClick={() => setDeck(d.id)}
              style={{
                font: 'inherit', cursor: 'pointer', textAlign: 'left', padding: '8px 12px', borderRadius: 8, minWidth: 180,
                border: `3px solid ${choisi ? '#d8541c' : 'rgba(107,58,42,.35)'}`,
                background: choisi ? 'rgba(240,138,44,.15)' : 'transparent', color: '#3a2218',
                display: 'flex', alignItems: 'center', gap: 10,
              }}
            >
              <span style={{ width: 14, height: 40, borderRadius: 4, background: couleurCarte(leader), flex: 'none' }} />
              <span>
                <span style={{ display: 'block', fontSize: 15 }}>{nomAffiche(leader)}</span>
                <span style={{ display: 'block', fontSize: 11, opacity: 0.75 }}>{d.name} · {total} cartes</span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Bandeau({ texte }: { texte: string }) {
  return (
    <div style={{ position: 'absolute', left: '50%', top: 54, transform: 'translateX(-50%)', zIndex: 40, padding: '6px 14px', borderRadius: 8, background: 'rgba(20,14,22,.85)', color: '#fff4c4', fontSize: 13 }}>
      {texte}
    </div>
  );
}

function bouton(principal: boolean): CSSProperties {
  return {
    font: 'inherit', fontSize: 15, padding: '8px 18px', borderRadius: 8, cursor: 'pointer',
    border: principal ? '2px solid #b8461c' : '2px solid #6b3a2a',
    background: principal ? 'linear-gradient(180deg,#f08a2c,#d8541c)' : 'transparent',
    color: principal ? '#fff' : '#4a2a1e',
  };
}
