// Notifications : réglages (dans le navigateur), notification du système quand l'onglet est caché,
// et suivi des tournois (« ton match est prêt »). Pas de service worker : rien ne arrive onglet fermé.

import { useEffect, useRef, useState } from 'react';
import { listTournaments, viewTournament } from './tournaments';

export interface NotifyPrefs {
  /** Toasts dans la page. */
  page: boolean;
  /** Notifications du navigateur quand l'onglet est en arrière-plan (permission demandée au clic). */
  system: boolean;
}

const KEY = 'opsimu.notify';
const DEFAULTS: NotifyPrefs = { page: true, system: false };
const listeners = new Set<() => void>();

export function getPrefs(): NotifyPrefs {
  try {
    return { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<NotifyPrefs>) };
  } catch {
    return DEFAULTS;
  }
}

function savePrefs(prefs: NotifyPrefs) {
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    /* stockage plein ou interdit : réglage valable jusqu'au rechargement seulement */
  }
  listeners.forEach((l) => l());
}

export const systemSupported = () => typeof Notification !== 'undefined';
export const systemDenied = () => systemSupported() && Notification.permission === 'denied';

/** Active ou coupe les notifications du navigateur ; true si elles sont actives ensuite. */
export async function setSystemNotifications(on: boolean): Promise<boolean> {
  if (on) {
    if (!systemSupported()) return false;
    const permission = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission;
    on = permission === 'granted';
  }
  savePrefs({ ...getPrefs(), system: on });
  return on;
}

export const setPageNotifications = (page: boolean) => savePrefs({ ...getPrefs(), page });

export function useNotifyPrefs(): NotifyPrefs {
  const [prefs, setPrefs] = useState(getPrefs);
  useEffect(() => {
    const update = () => setPrefs(getPrefs());
    listeners.add(update);
    return () => void listeners.delete(update);
  }, []);
  return prefs;
}

export interface NotifyEvent {
  text: string;
  /** Titre de la notification du navigateur (le texte en est le corps). */
  title: string;
  /** Clic sur la notification du navigateur. */
  onClick?: () => void;
  /** Déjà visible à l'écran (page des tournois ouverte, par exemple) : pas de toast. */
  seen?: boolean;
}

/** Toast dans la page (onglet visible) ou notification du navigateur (onglet caché), selon les réglages. */
export function deliver(event: NotifyEvent, toast: (text: string) => void) {
  const prefs = getPrefs();
  if (document.hidden) {
    if (!prefs.system || !systemSupported() || Notification.permission !== 'granted') return;
    try {
      const n = new Notification(event.title, { body: event.text, tag: event.title, icon: '/icons/icon-192.png' });
      n.onclick = () => {
        window.focus();
        event.onClick?.();
        n.close();
      };
    } catch {
      /* certains navigateurs mobiles refusent le constructeur */
    }
  } else if (prefs.page && !event.seen) {
    toast(event.text);
  }
}

export interface TournamentAlert {
  kind: 'match' | 'waiting';
  tournamentId: number;
  tournament: string;
  opponent: string;
}

const WATCH_MS = 30000;

/**
 * Suit mes tournois en cours (hors partie) et signale un nouveau match, ou un adversaire qui m'attend.
 * La première lecture ne signale rien : on ne prévient que de ce qui change.
 */
export function useTournamentWatch(userId: string | null, paused: boolean, onAlert: (alert: TournamentAlert) => void) {
  const alertRef = useRef(onAlert);
  alertRef.current = onAlert;
  const seen = useRef<{ user: string; state: Map<number, string> } | null>(null);

  useEffect(() => {
    if (!userId || paused) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      let wait = WATCH_MS;
      try {
        const mine = (await listTournaments()).filter((t) => t.joined && t.status === 'running');
        const first = seen.current?.user !== userId;
        if (first) seen.current = { user: userId, state: new Map() };
        const known = seen.current!.state;
        for (const t of mine) {
          const v = await viewTournament(t.id);
          if (stopped) return;
          // « <match>:<adversaire prêt ?> » ; vide quand je n'ai pas de match à jouer.
          const now = v.mine && !v.mine.reported ? `${v.mine.id}:${v.mine.opponentReady ? 1 : 0}` : '';
          const before = known.get(t.id);
          known.set(t.id, now);
          if (first || !v.mine || !now || now === before) continue;
          const kind = before?.split(':')[0] === String(v.mine.id) ? 'waiting' : 'match';
          if (kind === 'waiting' && !v.mine.opponentReady) continue;
          alertRef.current({ kind, tournamentId: t.id, tournament: t.name, opponent: v.mine.opponent });
        }
      } catch {
        wait = WATCH_MS * 2; // tournois non activés, réseau coupé…
      }
      if (!stopped) timer = setTimeout(poll, wait);
    };
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [userId, paused]);
}
