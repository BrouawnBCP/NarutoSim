// Une adresse par page (/meta, /classement…) : recharger garde la page et le bouton Retour du
// navigateur revient à la page précédente. La table de jeu (/partie) ne se quitte jamais par ce
// bouton sans passer par `onLeaveGame`, et une page peut retenir le départ (`useLeaveGuard`).

import { useCallback, useEffect, useRef } from 'react';
import type { SitePage } from './SiteNav';

export type Screen = 'game' | SitePage;

const PATHS: Record<Screen, string> = {
  home: '/',
  decks: '/decks',
  meta: '/meta',
  replays: '/replays',
  stats: '/statistiques',
  ladder: '/classement',
  tournaments: '/tournois',
  tutorial: '/tutoriel',
  game: '/partie',
};

/** Page demandée par l'adresse. La table de jeu n'en fait pas partie : elle ne s'ouvre pas ainsi. */
export function pageFromUrl(): SitePage {
  const path = location.pathname.replace(/\/+$/, '') || '/';
  const found = (Object.keys(PATHS) as Screen[]).find((s) => PATHS[s] === path);
  return found && found !== 'game' ? found : 'home';
}

/** Gardé dans l'historique : rang de l'entrée et adresse d'où l'on venait. */
interface Entry {
  i: number;
  from?: string;
}
const entry = (): Entry => (history.state as Entry | null) ?? { i: 0 };

/** Question posée avant de quitter la page affichée (deck non enregistré), ou null. */
let guard: (() => Promise<boolean>) | null = null;

export function useLeaveGuard(active: boolean, confirm: () => Promise<boolean>): void {
  const ref = useRef(confirm);
  ref.current = confirm;
  useEffect(() => {
    if (!active) return;
    const mine = () => ref.current();
    guard = mine;
    return () => {
      if (guard === mine) guard = null;
    };
  }, [active]);
}

/** Renvoie la fonction qui change de page ; `show` affiche l'écran correspondant. */
export function usePageHistory(initial: Screen, show: (screen: Screen) => void, onLeaveGame: () => void): (next: Screen) => void {
  /** Page demandée, à jour tout de suite (l'écran, lui, change après la transition). */
  const page = useRef(initial);
  const index = useRef(0);
  /** À exécuter une fois revenu sur l'entrée qu'on refusait de quitter. */
  const afterReturn = useRef<(() => void) | null>(null);
  const showRef = useRef(show);
  showRef.current = show;
  const leaveRef = useRef(onLeaveGame);
  leaveRef.current = onLeaveGame;

  useEffect(() => {
    const path = PATHS[page.current];
    if (location.pathname !== path) {
      // Partie reprise : son entrée s'ajoute ; sinon adresse inconnue ou table disparue, corrigée.
      if (page.current === 'game') history.pushState({ i: entry().i + 1, from: location.pathname }, '', path);
      else history.replaceState(history.state, '', path + location.search + location.hash);
    }
    index.current = entry().i;

    const onPop = () => {
      const run = afterReturn.current;
      if (run) {
        afterReturn.current = null;
        index.current = entry().i;
        run();
        return;
      }
      const delta = entry().i - index.current;
      /** Revient sur l'entrée quittée, puis exécute `then`. */
      const stay = (then: () => void) => {
        if (!delta) return then();
        afterReturn.current = then;
        history.go(-delta);
      };
      if (page.current === 'game') {
        if (location.pathname === PATHS.game) index.current = entry().i;
        else stay(() => leaveRef.current());
        return;
      }
      const confirm = guard;
      if (confirm) {
        stay(() => {
          void confirm().then((ok) => {
            if (!ok) return;
            guard = null;
            history.go(delta);
          });
        });
        return;
      }
      const target = pageFromUrl();
      index.current = entry().i;
      // « Suivant » vers une partie déjà quittée : l'accueil, à la bonne adresse.
      if (location.pathname === PATHS.game) history.replaceState(history.state, '', PATHS.home);
      if (target !== page.current) {
        page.current = target;
        showRef.current(target);
      }
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  return useCallback((next: Screen) => {
    const apply = () => {
      const path = PATHS[next];
      const current = entry();
      const leavingGame = page.current === 'game';
      page.current = next;
      if (location.pathname !== path) {
        // En quittant la table, son entrée ne reste pas derrière : « Retour » ne doit pas y mener.
        if (leavingGame && current.from === path) {
          index.current = current.i - 1;
          history.back();
        } else if (leavingGame) {
          history.replaceState(current, '', path);
        } else {
          index.current = current.i + 1;
          history.pushState({ i: current.i + 1, from: location.pathname }, '', path);
        }
      }
      showRef.current(next);
    };
    const confirm = guard;
    if (!confirm || next === page.current) return apply();
    void confirm().then((ok) => {
      if (!ok) return;
      guard = null;
      apply();
    });
  }, []);
}
