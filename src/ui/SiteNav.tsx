// Menu du site, le même sur toutes les pages hors partie (accueil compris). `App.tsx` pose la barre
// une seule fois, fixe : au changement de page elle reste en place, seul le bouton allumé change.
// Les pages réservent sa hauteur avec `NavSpace` (`--nav-h`).

import { useLayoutEffect, useRef, useState } from 'react';
import type { Account } from '../net/account';
import { isTouchDevice } from './device';
import { LangSwitch } from './LangSwitch';
import { Logo } from './HorizonHud';
import { ShortcutsDialog } from './ShortcutsDialog';

export type SitePage = 'home' | 'decks' | 'replays' | 'stats' | 'ladder' | 'tournaments' | 'meta' | 'tutorial';

const LINKS: { page: SitePage; label: string; account?: boolean; online?: boolean }[] = [
  { page: 'home', label: 'Jouer' },
  { page: 'decks', label: 'Mes decks' },
  { page: 'meta', label: 'Méta' },
  { page: 'replays', label: 'Replays', account: true },
  { page: 'stats', label: 'Statistiques', account: true },
  { page: 'ladder', label: 'Classement', online: true },
  { page: 'tournaments', label: 'Tournois', online: true },
  { page: 'tutorial', label: 'Tutoriel' },
];

export interface SiteMenu {
  account: Account | null;
  /** Comptes disponibles sur ce site (Supabase configuré). */
  accountsEnabled: boolean;
  /** Demandes d'ami en attente de ma réponse. */
  friendRequests: number;
  onFriends: () => void;
  onNavigate: (page: SitePage) => void;
}

/** Place de la barre fixe dans une page. */
export const NavSpace = <div className="site-nav nav-space" aria-hidden="true" />;

function SiteLinks({ current, menu }: { current: SitePage; menu: SiteMenu }) {
  const [shortcuts, setShortcuts] = useState(false);
  const { account, accountsEnabled, friendRequests } = menu;
  // Une page qui demande un compte reste dans le menu quand on y est (adresse rechargée).
  const links = LINKS.filter((l) => (!l.account || account || l.page === current) && (!l.online || accountsEnabled));
  return (
    <>
      {links.map((l) => (
        <button key={l.page} className={l.page === current ? 'on' : undefined} aria-current={l.page === current ? 'page' : undefined} onClick={() => menu.onNavigate(l.page)}>
          {l.label}
        </button>
      ))}
      {account && (
        <button onClick={menu.onFriends}>
          Amis
          {friendRequests > 0 && (
            <span className="friends-badge" title={`${friendRequests} demande(s) d'ami`}>
              {friendRequests}
            </span>
          )}
        </button>
      )}
      {!isTouchDevice() && <button onClick={() => setShortcuts(true)}>Raccourcis</button>}
      {shortcuts && <ShortcutsDialog signedIn={!!account} onClose={() => setShortcuts(false)} />}
    </>
  );
}

export function SiteNav({ current, menu, onSignIn, fixed }: { current: SitePage; menu: SiteMenu; onSignIn: () => void; fixed?: boolean }) {
  const bar = useRef<HTMLElement>(null);
  // Hauteur mesurée : le menu passe à la ligne dans une fenêtre étroite.
  useLayoutEffect(() => {
    const el = bar.current;
    if (!fixed || !el) return;
    const measure = () => el.offsetHeight && document.documentElement.style.setProperty('--nav-h', `${el.offsetHeight}px`);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [fixed]);
  return (
    <header className={fixed ? 'site-nav fixed' : 'site-nav'} ref={bar}>
      <Logo />
      <nav aria-label="Pages du site">
        <SiteLinks current={current} menu={menu} />
      </nav>
      <span className="site-user">
        {menu.account ? (
          <span translate="no">{menu.account.pseudo}</span>
        ) : (
          menu.accountsEnabled && (
            <button className="site-signin" onClick={onSignIn}>
              Se connecter
            </button>
          )
        )}
        <LangSwitch />
      </span>
    </header>
  );
}
