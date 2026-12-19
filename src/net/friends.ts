// Liste d'amis et invitations (compte connecté) : appels aux fonctions de la base
// (supabase/schema.sql) et suivi régulier, qui sert aussi de signe de vie (« en ligne »).

import { useCallback, useEffect, useRef, useState } from 'react';
import { authErrorMessage, supabase } from './supabase';

export interface Player {
  id: string;
  pseudo: string;
}

export interface Friend extends Player {
  online: boolean;
  playing: boolean;
}

export interface Invite extends Player {
  /** Code de la salle à rejoindre. */
  room: string;
}

export interface FriendsData {
  /** Mon code ami, à donner aux joueurs qui veulent m'ajouter. */
  code: string;
  friends: Friend[];
  incoming: Player[];
  outgoing: Player[];
  invites: Invite[];
  /** Mes invitations encore en cours. */
  sent: { id: string; declined: boolean }[];
}

/** Rythme du suivi : rapide hors partie (invitations), plus lent en partie (simple signe de vie). */
const IDLE_MS = 15000;
const PLAYING_MS = 20000;
/** Onglet caché : juste de quoi rester « en ligne » (présence valable 75 s côté base). */
const HIDDEN_MS = 60000;
/** Après une erreur (script SQL pas encore relancé, réseau coupé…). */
const RETRY_MS = 30000;

async function call<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error('Les comptes ne sont pas configurés sur ce site.');
  const { data, error } = await supabase.rpc(fn, args);
  if (error) {
    if (error.code === 'PGRST202') throw new Error('La liste d’amis n’est pas encore activée sur ce site.');
    throw new Error(authErrorMessage(error.message));
  }
  return data as T;
}

export const addFriend = (code: string) =>
  call<'sent' | 'accepted' | 'pending' | 'friends'>('add_friend', { friend_code: code });
export const answerFriend = (other: string, accept: boolean) => call<void>('answer_friend', { other, accept });
export const removeFriend = (other: string) => call<void>('remove_friend', { other });
export const sendInvite = (friend: string, room: string) => call<void>('send_invite', { friend, room_code: room });
export const cancelInvites = () => call<void>('cancel_invites');
export const answerInvite = (sender: string, accept: boolean) => call<void>('answer_invite', { sender, accept });

export interface Friends {
  /** null tant que la première réponse n'est pas arrivée. */
  data: FriendsData | null;
  error: string | null;
  /** Relit tout de suite (après une action). */
  refresh: () => void;
}

/** Amis du compte `userId` (null : déconnecté), relus régulièrement. */
export function useFriends(userId: string | null, playing: boolean): Friends {
  const [state, setState] = useState<{ user: string; data: FriendsData | null; error: string | null } | null>(null);
  const [nudge, setNudge] = useState(0);
  const refresh = useCallback(() => setNudge((n) => n + 1), []);
  /** Numéro de la dernière demande : une réponse plus ancienne arrivée en retard est ignorée. */
  const latest = useRef(0);

  useEffect(() => {
    if (!userId) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      const n = ++latest.current;
      let wait = document.hidden ? HIDDEN_MS : playing ? PLAYING_MS : IDLE_MS;
      try {
        const data = await call<FriendsData>('friends_poll', { am_playing: playing });
        if (!stopped && n === latest.current) setState({ user: userId, data, error: null });
      } catch (err) {
        wait = RETRY_MS;
        const error = err instanceof Error ? err.message : String(err);
        if (!stopped && n === latest.current) {
          setState((s) => ({ user: userId, data: s?.user === userId ? s.data : null, error }));
        }
      }
      if (!stopped) timer = setTimeout(poll, wait);
    };
    void poll();
    // Retour sur l'onglet : relire tout de suite au lieu d'attendre la fin du long délai.
    const onVisible = () => {
      if (document.hidden || stopped) return;
      clearTimeout(timer);
      void poll();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [userId, playing, nudge]);

  // Après un changement de compte, rien de l'ancien ne doit rester affiché.
  const current = state && state.user === userId ? state : null;
  return { data: current?.data ?? null, error: current?.error ?? null, refresh };
}
