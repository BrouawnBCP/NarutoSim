// Connexion entre les deux joueurs, en pair-à-pair via PeerJS (WebRTC) : aucun serveur à héberger.
//
// Modèle « hôte qui fait foi » :
//   - le joueur qui crée la salle (p1) détient l'état officiel ;
//   - l'invité (p2) envoie ses actions à l'hôte ;
//   - l'hôte les applique puis renvoie l'état complet à l'invité.
// Ce modèle prépare l'automatisation des règles : la validation se fera chez l'hôte.
//
// Une coupure (réseau, F5) est détectée par la fermeture du canal ou par l'absence de signal de vie ;
// la reconnexion (reconnect.ts) recrée alors une salle avec le même code. L'invité se présente avec un
// jeton : l'hôte n'accepte que lui à la place de l'ancienne connexion.

import Peer, { type DataConnection } from 'peerjs';
import type { ActionEnvelope } from '../legacy-op/game/actions';
import type { GameState, PlayerId } from '../legacy-op/game/types';
import type { ReplayData, ReplaySummary } from '../legacy-op/game/replay';

/** Préfixe des salles sur le serveur PeerJS public (distinct d'OPSimu : pas de collision de codes). */
const ID_PREFIX = 'narutosimu-';
/** Signal de vie : fréquence d'envoi, et silence au-delà duquel l'adversaire est considéré parti. */
const BEAT_MS = 3000;
const SILENCE_MS = 12000;

export type RoomMessage =
  | { kind: 'action'; envelope: ActionEnvelope }
  | { kind: 'state'; state: GameState }
  /** Fin de partie : l'hôte envoie le replay à l'invité, qui le garde dans son compte. */
  | { kind: 'replay'; id: string; summary: ReplaySummary; data: ReplayData }
  /** Départ volontaire (bouton « Quitter ») : inutile d'attendre le retour de ce joueur. */
  | { kind: 'leave' };

/** `M` : messages échangés (par défaut ceux de l'ancien moteur One Piece, encore compilé). */
export interface RoomHandlers<M = RoomMessage> {
  onOpen: (roomCode: string, me: PlayerId) => void;
  onPeerConnected: () => void;
  onMessage: (msg: M) => void;
  onClose: () => void;
  /** `type` : catégorie d'erreur PeerJS (« network », « peer-unavailable »…). */
  onError: (message: string, type?: string) => void;
}

/** Erreurs signalant que c'est notre propre accès au réseau qui est en cause. */
export const NETWORK_ERRORS: ReadonlySet<string> = new Set(['network', 'server-error', 'socket-error', 'socket-closed']);

const errorType = (err: unknown) => (err as { type?: string } | null)?.type;

const newToken = () => Math.random().toString(36).slice(2) + Date.now().toString(36);

/** Paramètre d'adresse d'une invitation : https://narutosimu.opsimu.workers.dev/?salle=<code> */
const INVITE_PARAM = 'salle';

export const roomUrl = (code: string): string => `${location.origin}/?${INVITE_PARAM}=${code}`;

export function roomFromUrl(): string | null {
  const code = new URLSearchParams(location.search).get(INVITE_PARAM)?.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
  return code || null;
}

export class Room<M = RoomMessage> {
  private peer: Peer;
  private conn: DataConnection | null = null;
  private closed = false;
  private beat: ReturnType<typeof setInterval> | undefined;
  readonly me: PlayerId;
  /** Jeton de l'invité (le sien, ou chez l'hôte celui de l'invité accepté). */
  token: string | undefined;

  private constructor(peer: Peer, me: PlayerId, token?: string) {
    this.peer = peer;
    this.me = me;
    this.token = token;
    window.addEventListener('pagehide', this.onPageHide);
  }

  /**
   * Crée une salle ; le code est à transmettre à l'adversaire. En partie classée, le code
   * est imposé par la file d'attente (les deux joueurs le reçoivent). `guest` : à la reprise
   * d'une partie, seul l'invité qui a ce jeton est accepté.
   */
  static host<M = RoomMessage>(handlers: RoomHandlers<M>, fixedCode?: string, guest?: string): Room<M> {
    const code = fixedCode?.toUpperCase() ?? Math.random().toString(36).slice(2, 8).toUpperCase();
    const room = new Room<M>(new Peer(ID_PREFIX + code), 'p1', guest);
    room.peer.on('open', () => !room.closed && handlers.onOpen(code, 'p1'));
    room.peer.on('connection', (conn) => {
      const token = (conn.metadata as { token?: string } | undefined)?.token;
      // Salle pleine, sauf pour le même invité qui revient avant qu'on ait remarqué son départ.
      if (room.token ? token !== room.token : room.conn) {
        conn.close();
        return;
      }
      // Jeton retenu une fois le canal ouvert : une tentative ratée ne doit pas réserver la place.
      conn.on('open', () => {
        room.token = token;
      });
      room.attach(conn, handlers);
    });
    room.watchPeer(handlers);
    return room;
  }

  /** Rejoint la salle d'un autre joueur à partir de son code. */
  static join<M = RoomMessage>(code: string, handlers: RoomHandlers<M>, token: string = newToken()): Room<M> {
    const room = new Room<M>(new Peer(), 'p2', token);
    room.peer.on('open', () => {
      if (room.closed || room.conn) return; // Réouverture après une coupure de la signalisation.
      handlers.onOpen(code.toUpperCase(), 'p2');
      room.attach(room.peer.connect(ID_PREFIX + code.toUpperCase(), { reliable: true, metadata: { token } }), handlers);
    });
    room.watchPeer(handlers);
    return room;
  }

  private watchPeer(handlers: RoomHandlers<M>): void {
    this.peer.on('error', (err) => !this.closed && handlers.onError(String(err), errorType(err)));
    // Liaison avec le serveur de mise en relation perdue : rétablie pour que l'adversaire puisse revenir.
    this.peer.on('disconnected', () => {
      setTimeout(() => {
        if (!this.closed && !this.peer.destroyed && this.peer.disconnected) this.peer.reconnect();
      }, 2000);
    });
  }

  private attach(conn: DataConnection, handlers: RoomHandlers<M>): void {
    const previous = this.conn;
    this.conn = conn;
    previous?.close();
    /** Les événements d'une connexion remplacée ou d'une salle fermée sont ignorés. */
    const current = () => !this.closed && this.conn === conn;
    let lastSeen = Date.now();
    /** Surveillance du silence seulement si l'adversaire envoie bien des signaux de vie. */
    let beats = false;
    const lost = () => {
      if (!current()) return;
      clearInterval(this.beat);
      this.conn = null;
      conn.close();
      handlers.onClose();
    };
    conn.on('open', () => {
      if (!current()) return;
      lastSeen = Date.now();
      clearInterval(this.beat);
      this.beat = setInterval(() => {
        if (beats && Date.now() - lastSeen > SILENCE_MS) lost();
        else if (conn.open) void conn.send({ kind: 'beat' });
      }, BEAT_MS);
      handlers.onPeerConnected();
    });
    conn.on('data', (data) => {
      if (!current()) return;
      lastSeen = Date.now();
      if ((data as { kind: string }).kind === 'beat') beats = true;
      else handlers.onMessage(data as M);
    });
    conn.on('close', lost);
    conn.on('error', (err) => current() && handlers.onError(String(err), errorType(err)));
  }

  send(msg: M): void {
    this.conn?.send(msg);
  }

  /** `leaving` : prévient l'adversaire d'un départ volontaire avant de fermer. */
  close(leaving = false): void {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.beat);
    window.removeEventListener('pagehide', this.onPageHide);
    const conn = this.conn;
    this.conn = null;
    const destroy = () => {
      conn?.close();
      this.peer.destroy();
    };
    if (leaving && conn?.open) {
      void conn.send({ kind: 'leave' } satisfies RoomMessage);
      setTimeout(destroy, 500); // Le temps que le message parte.
    } else destroy();
  }

  /** Page fermée ou rechargée : libère tout de suite le code de la salle pour pouvoir la recréer. */
  private onPageHide = (): void => {
    this.close();
  };
}
