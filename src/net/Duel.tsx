// Mode Duel (chantier D) : partie à deux en ligne, en pair-à-pair (PeerJS), sur la table « Crépuscule ».
//
// L'hôte (p1, qui crée la salle) détient la partie et son historique ; l'invité (p2) lui envoie ses
// gestes, l'hôte les applique avec le moteur puis renvoie l'état complet. « Annuler » devient une
// demande que l'adversaire accepte ou refuse. Une coupure laisse RECONNECT_MS pour revenir (même code).
// On partage un code de salle ou un lien d'invitation ; « Partie rapide » et « Classée » passent par la
// file d'attente du serveur (compte requis), qui impose le code de salle et désigne l'hôte.
// Avec un compte des deux côtés, la partie est enregistrée : chacun annonce le gagnant au serveur
// (fin de partie, abandon, départ de l'adversaire), qui ne retient le résultat que s'ils concordent.

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { newSeed, type GameAction } from '../game/actions';
import { demoLockedDeck } from '../game/catalog';
import { createInitialState } from '../game/reducer';
import { createSession, dispatch, type Session } from '../game/history';
import type { GameState, PlayerId } from '../game/types';
import { AideClavier, BandeauBas, BandeauEncre, DecorAccueil, EventailDos, FOND_ACCUEIL } from '../ui/crepuscule/Accueil';
import { Scene } from '../ui/crepuscule/Scene';
import { ChoixDeck, deckRetenu, retenirDeck } from '../ui/crepuscule/ChoixDeck';
import { Table } from '../ui/crepuscule/Table';
import { Parchemin } from '../ui/crepuscule/Visuels';
import {
  annoncerPartie,
  interrogerFile,
  joueurActuel,
  lirePartie,
  quitterFile,
  rafraichirCompte,
  rapporterResultat,
  rejoindrePartie,
  useCompte,
  type ModePartie,
  type PartieEnregistree,
} from './api';
import { FormulaireCompte } from './EcranCompte';
import { useReconnect, type Reconnecting } from './reconnect';
import { Room, roomFromUrl, roomUrl, type RoomHandlers } from './room';
import { RECONNECT_MS } from './session';

/** Messages du Duel : deck choisi par l'invité, ses gestes, état officiel de l'hôte, départ volontaire. */
export type DuelMessage =
  | { kind: 'deck'; deckId: string; pseudo?: string }
  | { kind: 'actions'; actions: GameAction[] }
  | { kind: 'state'; state: GameState }
  | { kind: 'leave' };

type Etape =
  | { type: 'choix' }
  | { type: 'file'; mode: ModePartie }
  | { type: 'saisie' }
  | { type: 'attente'; code: string }
  | { type: 'connexion'; code: string }
  | { type: 'partie' }
  | { type: 'fin'; message: string };

/** Partie neuve de l'hôte : chaque joueur avec le deck qu'il a choisi, avant-partie prête pour les dés. */
function partieDuel(deckHote: string, deckInvite: string, noms: { p1: string; p2: string }): Session {
  const initial = createInitialState(noms);
  let s = createSession({ ...initial, settings: { ...initial.settings, assisted: true } });
  for (const [player, deckId] of [['p1', deckHote], ['p2', deckInvite]] as const) {
    const locked = demoLockedDeck(deckId, newSeed());
    if (locked) s = dispatch(s, { type: 'lockDeck', player, locked });
  }
  return createSession(s.state);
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
  /** Partie enregistrée sur le serveur (comptes des deux côtés). */
  partie?: PartieEnregistree | null;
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

/** Abandonne le Duel gardé dans cet onglet (écran d'erreur : s'il est la cause du plantage). */
export const oublierDuel = (): void => ecrireSauvegarde(null);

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

/** Essais de l'invité d'une partie trouvée par la file, le temps que l'hôte ouvre la salle. */
const ESSAIS_AUTO = 15;

/** `classee` : ouvre directement la file d'attente classée (mode « Classé » de l'accueil). */
export function Duel({ accueil, classee }: { accueil: () => void; classee?: boolean }) {
  const invitation = useRef(roomFromUrl());
  const [etape, setEtape] = useState<Etape>(classee ? { type: 'file', mode: 'classee' } : { type: 'choix' });
  const { joueur } = useCompte();
  const [partie, setPartieBrute] = useState<PartieEnregistree | null>(null);
  const partieRef = useRef<PartieEnregistree | null>(null);
  const setPartie = (p: PartieEnregistree | null) => {
    partieRef.current = p;
    setPartieBrute(p);
  };
  /** Partie trouvée par la file : salle imposée, l'invité réessaie tant que l'hôte n'est pas prêt. */
  const auto = useRef(false);
  const essais = useRef(0);
  const rapporte = useRef(false);
  const [session, setSession] = useState<Session | null>(null);
  const [moi, setMoi] = useState<PlayerId>('p1');
  const [coupure, setCoupure] = useState<Reconnecting | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [copie, setCopie] = useState(false);
  /** Confirmation demandée avant de quitter une partie enregistrée en cours (= abandon). */
  const [confirmer, setConfirmer] = useState(false);
  const [deck, setDeckBrut] = useState(() => deckRetenu('moi'));
  const deckRef = useRef(deck);
  deckRef.current = deck;
  const setDeck = (id: string) => {
    retenirDeck('moi', id);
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
      // Invitation d'un joueur connecté : la partie est annoncée au serveur (enregistrée si l'invité a un compte).
      if (me === 'p1' && !auto.current && !partieRef.current && joueurActuel()) {
        annoncerPartie(code, deckRef.current).then(setPartie, () => undefined);
      }
      setEtape(me === 'p1' ? { type: 'attente', code } : { type: 'connexion', code });
    },
    onPeerConnected: () => {
      setErreur(null);
      // Retour après coupure : l'hôte renvoie l'état en cours. Première arrivée : l'invité annonce son deck,
      // l'hôte crée la partie en le recevant.
      if (moiRef.current === 'p1' && sessionRef.current) publier(sessionRef.current);
      // Hôte d'une invitation : savoir si l'invité a enregistré la partie (compte des deux côtés).
      const annoncee = partieRef.current;
      if (moiRef.current === 'p1' && annoncee?.statut === 'attente') {
        setTimeout(() => lirePartie(annoncee.id).then(setPartie, () => undefined), 5000);
      }
      if (moiRef.current === 'p2' && !sessionRef.current) {
        room.current?.send({ kind: 'deck', deckId: deckRef.current, pseudo: joueurActuel()?.pseudo });
        if (!auto.current && !partieRef.current && joueurActuel()) {
          const code = codeDe();
          // L'hôte annonce la partie en ouvrant sa salle : un second essai si on arrive avant lui.
          rejoindrePartie(code, deckRef.current)
            .catch(() => new Promise<PartieEnregistree>((ok, ko) => setTimeout(() => rejoindrePartie(code, deckRef.current).then(ok, ko), 2500)))
            .then(setPartie, () => undefined);
        }
      }
      setEtape({ type: 'partie' });
    },
    onMessage: (msg) => {
      if (msg.kind === 'state' && moiRef.current === 'p2') {
        const s = { state: msg.state, past: [] };
        sessionRef.current = s;
        setSession(s);
      } else if (msg.kind === 'deck' && moiRef.current === 'p1') {
        if (!sessionRef.current) publier(partieDuel(deckRef.current, msg.deckId, { p1: joueurActuel()?.pseudo ?? 'Hôte', p2: msg.pseudo ?? 'Invité' }));
      } else if (msg.kind === 'actions' && moiRef.current === 'p1') {
        appliquer(msg.actions);
      } else if (msg.kind === 'leave') {
        terminer("L'adversaire a quitté la partie.", moiRef.current);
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
      if (type === 'peer-unavailable' && auto.current && moiRef.current === 'p2' && essais.current < ESSAIS_AUTO && !sessionRef.current) {
        essais.current++;
        const code = codeDe();
        room.current?.close();
        room.current = null;
        setTimeout(() => !room.current && auto.current && rejoindre(code), 2000);
        return;
      }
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

  /** Annonce le gagnant au serveur, une seule fois, si la partie est enregistrée. */
  const rapporter = (gagnant: PlayerId) => {
    const p = partieRef.current;
    if (!p || rapporte.current || (p.statut !== 'en_cours' && p.statut !== 'attente')) return;
    rapporte.current = true;
    // Hôte d'une invitation : la partie a pu passer « en cours » à l'arrivée de l'invité.
    (p.statut === 'attente' ? lirePartie(p.id) : Promise.resolve(p))
      .then((frais) => {
        if (frais.statut !== 'en_cours') {
          setPartie(frais);
          return frais;
        }
        return rapporterResultat(frais.id, gagnant);
      })
      .then(
      (maj) => {
        setPartie(maj);
        void rafraichirCompte();
      },
      () => (rapporte.current = false),
    );
  };
  const autreQue = (p: PlayerId): PlayerId => (p === 'p1' ? 'p2' : 'p1');

  /** `gagnant` : partie interrompue (départ, abandon) avant sa fin : ce joueur l'emporte. */
  const terminer = (message: string, gagnant?: PlayerId) => {
    if (gagnant && sessionRef.current && !sessionRef.current.state.gameOver) rapporter(gagnant);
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
      terminer(absent ? "L'adversaire n'est pas revenu." : 'Connexion perdue.', absent ? moiRef.current : undefined);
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
  /** Partie trouvée par la file : l'hôte ouvre la salle imposée, l'invité la rejoint. */
  const demarrerAuto = (p: PartieEnregistree) => {
    auto.current = true;
    essais.current = 0;
    setPartie(p);
    setErreur(null);
    oublierInvitation();
    if (p.moi === 'p1') room.current = Room.host<DuelMessage>(handlers(), p.salle);
    else setTimeout(() => rejoindre(p.salle), 1500); // Laisse à l'hôte le temps d'ouvrir la salle.
    codeRef.current = p.salle;
    setEtape({ type: 'connexion', code: p.salle });
  };
  const quitter = () => {
    // Quitter une partie enregistrée en cours = abandon.
    const s = sessionRef.current;
    if (s && !s.state.gameOver && etape.type === 'partie') rapporter(autreQue(moiRef.current));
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
      if (sauve.partie) setPartie(sauve.partie);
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
    ecrireSauvegarde({ code: codeRef.current, me: moi, token, state: session.state, at: Date.now(), partie });
  }, [session, etape, coupure, moi, partie]);

  // Fin de partie : chacun annonce le gagnant ; on suit ensuite la confirmation de l'adversaire.
  const fin = session?.state.gameOver;
  useEffect(() => {
    if (fin) rapporter(fin.winner);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fin, partie?.id]);
  useEffect(() => {
    if (!partie || partie.statut !== 'en_cours' || !partie.monRapport) return;
    const t = setInterval(() => lirePartie(partie.id).then((p) => {
      setPartie(p);
      if (p.statut !== 'en_cours') void rafraichirCompte();
    }, () => undefined), 4000);
    return () => clearInterval(t);
  }, [partie]);

  if (etape.type === 'partie' && session) {
    const state = session.state;
    const demande = state.undoRequest;
    const envoyer = (actions: GameAction[]) => (moi === 'p1' ? appliquer(actions) : room.current?.send({ kind: 'actions', actions }));
    return (
      <Table
        session={session}
        setSession={() => undefined}
        accueil={() => (partie && (partie.statut === 'en_cours' || partie.statut === 'attente') && !state.gameOver ? setConfirmer(true) : quitter())}
        enLigne={{ moi, envoyer, demanderAnnulation: () => !demande && envoyer([{ type: 'requestUndo', player: moi }]) }}
      >
        {demande && demande.by !== moi && (
          <Parchemin style={{ left: 440, top: 250, width: 400, zIndex: 40 }} papier={{ padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontSize: 24, color: 'var(--encre-rouge)' }}>Annuler ?</div>
            <div style={{ fontSize: 12 }}>L'adversaire demande d'annuler la dernière action.</div>
            <div style={{ display: 'flex', gap: 10 }}>
              <button className="crep-bouton-principal" onClick={() => envoyer([{ type: 'answerUndo', player: moi, accept: true }])}>Accepter</button>
              <button className="crep-bouton-papier" onClick={() => envoyer([{ type: 'answerUndo', player: moi, accept: false }])}>Refuser</button>
            </div>
          </Parchemin>
        )}
        {confirmer && (
          <Parchemin style={{ left: 440, top: 250, width: 400, zIndex: 41 }} papier={{ padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontSize: 24, color: 'var(--encre-rouge)' }}>Abandonner ?</div>
            <div style={{ fontSize: 12 }}>Quitter maintenant compte comme une défaite{partie?.mode === 'classee' ? ' (ta cote baisse)' : ''}.</div>
            <div style={{ display: 'flex', gap: 10 }}>
              <button className="crep-bouton-principal" onClick={quitter}>Abandonner</button>
              <button className="crep-bouton-papier" autoFocus onClick={() => setConfirmer(false)}>Continuer</button>
            </div>
          </Parchemin>
        )}
        {demande && demande.by === moi && <Bandeau texte="Annulation demandée : en attente de l'adversaire…" />}
        {coupure && <Bandeau texte="Adversaire déconnecté : on attend son retour…" />}
        {!coupure && !demande && partie && partie.statut !== 'attente' && <Bandeau texte={texteResultat(partie)} />}
      </Table>
    );
  }

  return (
    <Scene fond={FOND_ACCUEIL}>
      <div className="crep-ecran" style={{ background: FOND_ACCUEIL }}>
        <DecorAccueil />
        <EventailDos />
        <BandeauEncre titre={etape.type === 'file' && etape.mode === 'classee' ? 'Classé' : 'Duel'} />
        <Parchemin style={{ left: 100, top: 170, width: 680, zIndex: 5 }} papier={{ padding: '20px 24px', display: 'flex', flexDirection: 'column', gap: 14 }}>
          {etape.type === 'choix' && (
            <>
              <div style={{ fontSize: 28, color: 'var(--encre-rouge)' }}>Affronte un ami</div>
              <div style={{ fontSize: 13, lineHeight: 1.5 }}>
                Choisis ton deck, puis crée une salle et envoie le lien à ton adversaire, ou entre le code qu'il t'a donné.
              </div>
              <ChoixDeck deck={deck} setDeck={setDeck} />
              <div style={{ display: 'flex', gap: 12 }}>
                <button className="crep-bouton-principal" onClick={creer}>Créer une salle</button>
                <button className="crep-bouton-papier" onClick={() => setEtape({ type: 'saisie' })}>Rejoindre</button>
                <button className="crep-bouton-papier" onClick={() => setEtape({ type: 'file', mode: 'classique' })}>Partie rapide</button>
              </div>
              <div style={{ fontSize: 11, opacity: 0.8 }}>
                {joueur ? `Connecté : ${joueur.pseudo}. La partie est enregistrée si ton adversaire a aussi un compte.` : 'Sans compte, la partie n’est pas enregistrée (Profil, à l’accueil).'}
              </div>
            </>
          )}
          {etape.type === 'file' &&
            (joueur ? (
              <FileAttente mode={etape.mode} deck={deck} setDeck={setDeck} trouve={demarrerAuto} retour={classee ? quitter : () => setEtape({ type: 'choix' })} />
            ) : (
              <FormulaireCompte note={etape.mode === 'classee' ? 'Les parties classées demandent un compte : ta cote monte ou descend selon tes résultats.' : 'La partie rapide demande un compte.'} />
            ))}
          {etape.type === 'saisie' && (
            <Saisie initial={invitation.current ?? ''} rejoindre={rejoindre} retour={() => setEtape({ type: 'choix' })}>
              <ChoixDeck deck={deck} setDeck={setDeck} />
            </Saisie>
          )}
          {etape.type === 'attente' && (
            <>
              <div style={{ fontSize: 28, color: 'var(--encre-rouge)' }}>Salle {etape.code}</div>
              {auto.current && partie ? (
                <div style={{ fontSize: 13, lineHeight: 1.5 }}>Adversaire trouvé{partie.adversaire ? ` : ${partie.adversaire.pseudo} (${partie.adversaire.cote})` : ''}. Connexion…</div>
              ) : (
                <>
              <div style={{ fontSize: 13, lineHeight: 1.5 }}>Envoie ce lien à ton adversaire. La partie commence dès qu'il arrive.</div>
              <div style={{ fontSize: 12, padding: '8px 10px', background: 'rgba(255,255,255,.4)', boxShadow: 'inset 0 0 0 1px rgba(107,90,58,.55)', borderRadius: 1, userSelect: 'all', wordBreak: 'break-all' }}>{roomUrl(etape.code)}</div>
              <div style={{ display: 'flex', gap: 12 }}>
                <button
                  className="crep-bouton-principal"
                  onClick={() => void navigator.clipboard?.writeText(roomUrl(etape.code)).then(() => setCopie(true))}
                >
                  {copie ? 'Lien copié !' : 'Copier le lien'}
                </button>
                <button className="crep-bouton-papier" onClick={quitter}>Annuler</button>
              </div>
                </>
              )}
            </>
          )}
          {etape.type === 'connexion' && (
            <>
              <div style={{ fontSize: 28, color: 'var(--encre-rouge)' }}>Salle {etape.code}</div>
              <div style={{ fontSize: 13 }}>
                {partie?.adversaire ? `Adversaire trouvé : ${partie.adversaire.pseudo} (${partie.adversaire.cote}). ` : ''}Connexion à l'hôte…
              </div>
              <div>
                <button className="crep-bouton-papier" onClick={quitter}>Annuler</button>
              </div>
            </>
          )}
          {etape.type === 'partie' && <div style={{ fontSize: 13 }}>Chargement de la partie…</div>}
          {etape.type === 'fin' && (
            <>
              <div style={{ fontSize: 28, color: 'var(--encre-rouge)' }}>Partie terminée</div>
              <div style={{ fontSize: 13 }}>{etape.message}</div>
              {partie && <div style={{ fontSize: 13 }}>{texteResultat(partie)}</div>}
              <div>
                <button className="crep-bouton-principal" onClick={quitter}>Retour à l'accueil</button>
              </div>
            </>
          )}
          {erreur && <div style={{ fontSize: 12, color: '#b3261e' }}>{erreur}</div>}
        </Parchemin>
        <BandeauBas texte="Partie en pair-à-pair. Avec un compte des deux côtés, le résultat est enregistré quand les deux joueurs le confirment." />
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
        className="crep-champ"
        style={{ fontSize: 20, padding: '8px 12px', textTransform: 'uppercase' }}
      />
      {children}
      <div style={{ display: 'flex', gap: 12 }}>
        <button type="submit" className="crep-bouton-principal" disabled={!propre}>Rejoindre</button>
        <button type="button" className="crep-bouton-papier" onClick={retour}>Retour</button>
      </div>
    </form>
  );
}

function Bandeau({ texte }: { texte: string }) {
  return (
    <div className="crep-etiquette" style={{ position: 'absolute', left: '50%', top: 54, transform: 'translateX(-50%)', zIndex: 40, padding: '6px 14px', color: '#fff4c4', fontSize: 13 }}>
      {texte}
    </div>
  );
}


/** Où en est la partie enregistrée (bandeau sur la table, écran de fin). */
function texteResultat(p: PartieEnregistree): string {
  const genre = p.mode === 'classee' ? 'Partie classée' : 'Partie enregistrée';
  const contre = p.adversaire ? ` contre ${p.adversaire.pseudo} (${p.adversaire.cote})` : '';
  if (p.statut === 'terminee') {
    const gagne = p.gagnant === p.moi;
    const delta = p.delta === null ? '' : ` · cote ${p.delta > 0 ? '+' : ''}${p.delta}`;
    return `${gagne ? 'Victoire' : 'Défaite'} enregistrée${delta}`;
  }
  if (p.statut === 'contestee') return 'Résultats contraires : partie contestée, rien n’est compté.';
  if (p.statut === 'abandonnee') return 'Partie abandonnée, rien n’est compté.';
  if (p.monRapport) return 'Résultat envoyé : en attente de la confirmation de l’adversaire…';
  return `${genre}${contre}`;
}

/** File d'attente (classée ou partie rapide) : interroge le serveur toutes les 2 s jusqu'à trouver un adversaire. */
function FileAttente({
  mode,
  deck,
  setDeck,
  trouve,
  retour,
}: {
  mode: ModePartie;
  deck: string;
  setDeck: (id: string) => void;
  trouve: (p: PartieEnregistree) => void;
  retour: () => void;
}) {
  const { joueur } = useCompte();
  const [cherche, setCherche] = useState(false);
  const [info, setInfo] = useState<{ depuis: number; enFile: number } | null>(null);
  const [maintenant, setMaintenant] = useState(Date.now());
  const [erreur, setErreur] = useState<string | null>(null);
  const trouveRef = useRef(trouve);
  trouveRef.current = trouve;

  useEffect(() => {
    if (!cherche) return;
    let fini = false;
    let t: ReturnType<typeof setTimeout> | undefined;
    const tour = () => {
      interrogerFile(mode, deck).then(
        (r) => {
          if (fini) return;
          setErreur(null);
          if (r.etat === 'trouve') {
            fini = true;
            trouveRef.current(r.partie);
            return;
          }
          setInfo({ depuis: r.depuis, enFile: r.enFile });
          t = setTimeout(tour, 2000);
        },
        (e: Error) => {
          if (fini) return;
          setErreur(e.message);
          t = setTimeout(tour, 4000);
        },
      );
    };
    tour();
    const horloge = setInterval(() => setMaintenant(Date.now()), 1000);
    const partir = () => void quitterFile();
    window.addEventListener('pagehide', partir);
    return () => {
      clearTimeout(t);
      clearInterval(horloge);
      window.removeEventListener('pagehide', partir);
      if (!fini) void quitterFile();
      fini = true;
    };
  }, [cherche, mode, deck]);

  const secondes = info ? Math.max(0, Math.floor((maintenant - info.depuis) / 1000)) : 0;
  return (
    <>
      <div style={{ fontSize: 28, color: 'var(--encre-rouge)' }}>{mode === 'classee' ? 'Partie classée' : 'Partie rapide'}</div>
      <div style={{ fontSize: 13, lineHeight: 1.5 }}>
        {mode === 'classee'
          ? `${joueur?.pseudo} · cote ${joueur?.cote}. Tu affrontes un joueur de cote proche ; l'écart accepté grandit avec l'attente.`
          : 'Tu affrontes le premier joueur disponible. La partie est enregistrée dans ton historique, sans changer ta cote.'}
      </div>
      {!cherche && <ChoixDeck deck={deck} setDeck={setDeck} />}
      {cherche && (
        <div style={{ fontSize: 16 }}>
          Recherche d'un adversaire… {Math.floor(secondes / 60)}:{String(secondes % 60).padStart(2, '0')}
          {info && <span style={{ fontSize: 12, opacity: 0.75 }}> · {info.enFile} en file</span>}
        </div>
      )}
      <div style={{ display: 'flex', gap: 12 }}>
        {!cherche ? (
          <button className="crep-bouton-principal" onClick={() => setCherche(true)}>
            Chercher un adversaire
          </button>
        ) : (
          <button className="crep-bouton-papier" onClick={() => setCherche(false)}>
            Arrêter
          </button>
        )}
        <button className="crep-bouton-papier" onClick={retour}>
          Retour
        </button>
      </div>
      {erreur && <div style={{ fontSize: 12, color: '#b3261e' }}>{erreur}</div>}
    </>
  );
}
