// Reconnexion après une coupure : l'hôte recrée la salle avec le même code, l'invité la rejoint,
// en réessayant jusqu'à la fin du délai.

import { useEffect, useRef } from 'react';
import type { PlayerId } from '../legacy-op/game/types';
import { NETWORK_ERRORS, Room, type RoomHandlers, type RoomMessage } from './room';

const RETRY_MS = 2000;
/** Durée maximale d'une tentative : l'invité réessaie vite, l'hôte rafraîchit sa salle de temps en temps. */
const ATTEMPT_MS: Record<PlayerId, number> = { p1: 30000, p2: 8000 };
/**
 * Durée minimale pendant laquelle notre propre connexion doit avoir fonctionné pour imputer
 * l'absence à l'adversaire (sinon la coupure vient peut-être de chez nous).
 */
const PROOF_MS = 60000;

export interface Reconnecting {
  me: PlayerId;
  code: string;
  token?: string;
  /** Fin du délai (heure de cet ordinateur). */
  until: number;
  /** Faux après un rechargement de page : c'est nous qui étions partis. */
  claim: boolean;
}

export interface ReconnectHandlers<M = RoomMessage> {
  /** Adversaire retrouvé : `room` est la nouvelle connexion, désormais suivie par `app`. */
  onBack: (room: Room<M>) => void;
  /** Délai écoulé ; `opponentGone` : l'absence est bien celle de l'adversaire. */
  onGiveUp: (opponentGone: boolean) => void;
}

export function useReconnect<M = RoomMessage>(
  target: Reconnecting | null,
  app: () => RoomHandlers<M>,
  handlers: ReconnectHandlers<M>,
): void {
  const ref = useRef({ app, handlers });
  ref.current = { app, handlers };

  useEffect(() => {
    if (!target) return;
    const { me, code, token, until, claim } = target;
    let over = false;
    let room: Room<M> | null = null;
    let live = false;
    /** Depuis quand notre accès au serveur de mise en relation fonctionne. */
    let onlineSince: number | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const stopTimers = () => {
      clearTimeout(retry);
      clearTimeout(timeout);
      retry = undefined;
    };

    const attempt = () => {
      if (over) return;
      stopTimers();
      room?.close();
      let opened = false;
      const again = () => {
        if (!over && retry === undefined) retry = setTimeout(attempt, RETRY_MS);
      };
      const wrapped: RoomHandlers<M> = {
        onOpen: () => {
          opened = true;
          onlineSince ??= Date.now();
        },
        onPeerConnected: () => {
          if (live) {
            ref.current.app().onPeerConnected();
            return;
          }
          if (over) return;
          over = live = true;
          stopTimers();
          clearTimeout(deadline);
          ref.current.handlers.onBack(attemptRoom);
        },
        onMessage: (msg) => ref.current.app().onMessage(msg),
        onClose: () => (live ? ref.current.app().onClose() : again()),
        onError: (message, type) => {
          if (live) {
            ref.current.app().onError(message, type);
            return;
          }
          if (type && NETWORK_ERRORS.has(type)) onlineSince = null;
          again();
        },
      };
      const attemptRoom = me === 'p1' ? Room.host<M>(wrapped, code, token) : Room.join<M>(code, wrapped, token);
      room = attemptRoom;
      timeout = setTimeout(() => {
        if (!opened) onlineSince = null;
        attempt();
      }, ATTEMPT_MS[me]);
    };

    const deadline = setTimeout(() => {
      over = true;
      stopTimers();
      room?.close();
      ref.current.handlers.onGiveUp(claim && onlineSince !== null && Date.now() - onlineSince >= PROOF_MS);
    }, Math.max(0, until - Date.now()));

    const offline = () => {
      onlineSince = null;
    };
    window.addEventListener('online', attempt);
    window.addEventListener('offline', offline);
    attempt();

    return () => {
      over = true;
      stopTimers();
      clearTimeout(deadline);
      window.removeEventListener('online', attempt);
      window.removeEventListener('offline', offline);
      if (!live) room?.close();
    };
  }, [target]);
}
