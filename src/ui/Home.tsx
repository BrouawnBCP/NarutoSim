import { isTouchDevice } from './device';
import { useState, type FormEvent, type ReactNode } from 'react';
import type { AccountMode } from './AccountDialog';
import { MusicPlayer } from './MusicPlayer';
import { Privacy } from './Privacy';
import type { SiteMenu } from './SiteNav';

interface HomeProps {
  /** Pseudo retenu de la dernière visite. */
  initialName: string;
  /** Connexion en cours (création ou recherche de la salle). */
  busy: boolean;
  error: string | null;
  /** Information neutre (bilan du dernier match classé, par exemple). */
  notice?: string | null;
  onHost: (name: string) => void;
  onJoin: (name: string, code: string) => void;
  onSolo: (name: string) => void;
  /** Prépare une partie contre l'IA. */
  onAi: (name: string) => void;
  /** Compte connecté ou non (les mêmes données que le menu du site). */
  menu: SiteMenu;
  /** Menu du site, ou sa place (barre fixe). */
  nav: ReactNode;
  /** Salle d'un lien d'invitation : son code est déjà saisi. */
  invitedRoom?: string | null;
  /** Lance la recherche d'une partie classée (compte connecté). */
  onRanked: (name: string) => void;
  /** Decks restés dans le navigateur, transférables dans le compte. */
  localDeckCount: number;
  onAccount: (mode: AccountMode) => void;
  onSignOut: () => void;
  onMoveDecks: () => void;
  onDeleteAccount: () => Promise<void>;
}

export const MAX_NAME_LENGTH = 24;
/** Pseudo des parties hors ligne quand le champ est vide. */
export const DEFAULT_NAME = 'Joueur';

/**
 * Page d'accueil et de connexion : on choisit un pseudo, puis on crée une salle,
 * on en rejoint une avec son code, ou on s'entraîne seul sur le plateau.
 */
export function Home({
  initialName,
  busy,
  error,
  notice,
  onHost,
  onJoin,
  onSolo,
  onAi,
  menu,
  nav,
  invitedRoom,
  onRanked,
  localDeckCount,
  onAccount,
  onSignOut,
  onMoveDecks,
  onDeleteAccount,
}: HomeProps) {
  const [privacy, setPrivacy] = useState(false);
  const [name, setName] = useState(initialName);
  const [code, setCode] = useState(invitedRoom ?? '');
  const { account, accountsEnabled } = menu;
  const cleanName = name.trim();
  const ready = cleanName.length > 0 && !busy;

  const join = (e: FormEvent) => {
    e.preventDefault();
    if (ready && code.trim()) onJoin(cleanName, code.trim().toUpperCase());
  };

  return (
    <div className="home" style={{ backgroundImage: 'var(--site-bg)' }}>
      <div className="home-shade" />
      {nav}
      <p className="home-tagline">Simulateur du One Piece Card Game, à deux dans le navigateur.</p>

      <div className="home-extra">
        {accountsEnabled &&
          (account ? (
            <span className="home-account">
              <strong>{account.pseudo}</strong>
              <button className="link" onClick={onSignOut}>
                Se déconnecter
              </button>
            </span>
          ) : (
            <span className="home-account">
              <button className="home-signin" onClick={() => onAccount('signin')}>
                Se connecter
              </button>
              <button className="link" onClick={() => onAccount('signup')}>
                Créer un compte
              </button>
            </span>
          ))}
        {/* Son : mêmes réglages (mémorisés) que pendant la partie. */}
        <span className="home-sound">
          <MusicPlayer />
        </span>
      </div>

      <main className="home-dock">
        <div className="home-messages">
          {busy && <p className="home-status">Connexion à la salle…</p>}
          {error && <p className="home-error">{error}</p>}
          {notice && <p className="home-status">{notice}</p>}
          {invitedRoom && code === invitedRoom && !busy && (
            <p className="home-status">Invitation à la salle {invitedRoom} : choisis un pseudo, puis « Rejoindre ».</p>
          )}
          {!cleanName && <p className="home-hint">Choisis un pseudo pour jouer à deux.</p>}
          {account && localDeckCount > 0 && (
            <div className="home-transfer">
              {localDeckCount} deck(s) enregistré(s) dans ce navigateur.
              <button onClick={onMoveDecks}>Les transférer dans mon compte</button>
            </div>
          )}
        </div>
        <div className="home-bar">
          <input
            className="home-pseudo"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={MAX_NAME_LENGTH}
            placeholder="Ton nom de pirate"
            aria-label="Pseudo"
            onKeyDown={(e) => {
              if (e.key === 'Enter' && invitedRoom) join(e);
            }}
            autoComplete="nickname"
            autoFocus={!isTouchDevice()}
          />
          <button className="home-host" disabled={!ready} onClick={() => onHost(cleanName)}>
            Créer une salle
          </button>
          <form className={invitedRoom ? 'home-join invited' : 'home-join'} onSubmit={join}>
            <input
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="Code de salle"
              aria-label="Code de salle"
              maxLength={12}
              spellCheck={false}
            />
            <button type="submit" disabled={!ready || !code.trim()}>
              Rejoindre
            </button>
          </form>
          {accountsEnabled && (
            <button
              className="home-ranked"
              disabled={!ready || !account}
              onClick={() => onRanked(cleanName)}
              title={account ? 'Affronter un joueur de niveau proche, avec Elo en jeu' : 'Connecte-toi pour jouer en classé'}
            >
              Partie classée{!account && ' (compte requis)'}
            </button>
          )}
          <button disabled={busy} onClick={() => onAi(cleanName || DEFAULT_NAME)} title="Jouer contre l'ordinateur">
            Contre l'IA
          </button>
          <button disabled={busy} onClick={() => onSolo(cleanName || DEFAULT_NAME)} title="S'entraîner seul (bac à sable)">
            Solo
          </button>
        </div>
        <p className="home-legal">
          Projet de fan non officiel et non commercial, non affilié à Bandai, Shueisha ou Toei Animation. Cartes et visuels ©
          leurs ayants droit. Code du simulateur © OPSimu, tous droits réservés.{' '}
          <button type="button" className="link" onClick={() => setPrivacy(true)}>
            Confidentialité
          </button>
        </p>
      </main>
      {privacy && <Privacy onDeleteAccount={account ? onDeleteAccount : null} onClose={() => setPrivacy(false)} />}
    </div>
  );
}
