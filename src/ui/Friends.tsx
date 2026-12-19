// Fenêtre « Amis » (code ami, demandes, liste avec présence, invitations) et carte affichée quand
// un ami m'invite dans sa salle.

import { useRef, useState, type FormEvent } from 'react';
import { addFriend, answerFriend, removeFriend, type Friend, type Friends, type Invite } from '../net/friends';
import {
  setPageNotifications,
  setSystemNotifications,
  systemDenied,
  systemSupported,
  useNotifyPrefs,
} from '../net/notifications';
import { copyText } from './clipboard';
import { useDialogOpen } from './inTour';

const ADD_MESSAGES = {
  sent: 'Demande envoyée.',
  accepted: 'Vous êtes maintenant amis.',
  pending: 'Demande déjà envoyée, en attente de sa réponse.',
  friends: 'Vous êtes déjà amis.',
};

/** En ligne et libre d'abord, puis en partie, puis hors ligne ; par pseudo à égalité. */
const rank = (f: Friend) => (f.online ? (f.playing ? 1 : 0) : 2);

interface FriendsDialogProps {
  friends: Friends;
  /** Amis invités dont la réponse est attendue. */
  invited: string | null;
  /** Inviter est impossible pour le moment (partie en cours, par exemple). */
  canInvite: boolean;
  onInvite: (friend: Friend) => void;
  onClose: () => void;
}

export function FriendsDialog({ friends, invited, canInvite, onInvite, onClose }: FriendsDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [code, setCode] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const { data } = friends;

  useDialogOpen(dialog);

  const close = () => dialog.current?.close();

  const act = async (action: () => Promise<string | void>) => {
    setBusy(true);
    setMessage(null);
    try {
      setMessage((await action()) ?? null);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    }
    setBusy(false);
    friends.refresh();
  };

  const add = (e: FormEvent) => {
    e.preventDefault();
    if (!code.trim() || busy) return;
    void act(async () => {
      const result = await addFriend(code);
      setCode('');
      return ADD_MESSAGES[result];
    });
  };

  const copy = async () => {
    if (!data) return;
    if (await copyText(data.code)) setCopied(true);
    else setMessage('Copie impossible : recopie le code à la main.');
  };

  const list = [...(data?.friends ?? [])].sort((a, b) => rank(a) - rank(b) || a.pseudo.localeCompare(b.pseudo));

  return (
    <dialog ref={dialog} className="account-dialog friends-dialog" onClose={onClose} aria-label="Amis">
      <header>
        <h2>Amis</h2>
        <button type="button" onClick={close} aria-label="Fermer">
          ✕
        </button>
      </header>

      {friends.error && <p className="account-error">{friends.error}</p>}
      {!data && !friends.error && <p>Chargement…</p>}

      {data && (
        <>
          {/* Conteneurs sans effet sur PC ; sur téléphone : mon code à gauche, les listes à droite. */}
          <div className="ph-side">
          <p className="friends-code">
            Ton code ami <strong>{data.code}</strong>
            <button type="button" className="link" onClick={copy}>
              {copied ? 'Copié ✓' : 'Copier'}
            </button>
          </p>

          <form className="friends-add" onSubmit={add}>
            <input
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="Code d'un ami"
              aria-label="Code d'un ami"
              maxLength={8}
              spellCheck={false}
            />
            <button type="submit" disabled={busy || !code.trim()}>
              Ajouter
            </button>
          </form>
          {message && <p role="status">{message}</p>}
          <NotifySettings />
          </div>
          <div className="ph-main">

          {data.incoming.length > 0 && (
            <>
              <h3>Demandes reçues</h3>
              <ul>
                {data.incoming.map((p) => (
                  <li key={p.id}>
                    <span className="friends-name">{p.pseudo}</span>
                    <button type="button" disabled={busy} onClick={() => act(() => answerFriend(p.id, true))}>
                      Accepter
                    </button>
                    <button type="button" className="link" disabled={busy} onClick={() => act(() => answerFriend(p.id, false))}>
                      Refuser
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}

          {list.length === 0 ? (
            <p>Aucun ami pour l'instant : donne ton code, ou entre celui d'un autre joueur.</p>
          ) : (
            <ul>
              {list.map((f) => (
                <li key={f.id}>
                  <span className={`friends-dot ${f.online ? (f.playing ? 'busy' : 'on') : ''}`} aria-hidden />
                  <span className="friends-name">
                    {f.pseudo}
                    <small>{f.online ? (f.playing ? 'en partie' : 'en ligne') : 'hors ligne'}</small>
                  </span>
                  {removing === f.id ? (
                    <>
                      <button type="button" disabled={busy} onClick={() => act(() => removeFriend(f.id))}>
                        Retirer
                      </button>
                      <button type="button" className="link" onClick={() => setRemoving(null)}>
                        Annuler
                      </button>
                    </>
                  ) : (
                    <>
                      {f.online && !f.playing && (
                        <button type="button" disabled={!canInvite || invited === f.id} onClick={() => onInvite(f)}>
                          {invited === f.id ? 'Invité…' : 'Inviter'}
                        </button>
                      )}
                      <button
                        type="button"
                        className="link friends-remove"
                        onClick={() => setRemoving(f.id)}
                        title={`Retirer ${f.pseudo} de mes amis`}
                        aria-label={`Retirer ${f.pseudo} de mes amis`}
                      >
                        ✕
                      </button>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}

          {data.outgoing.length > 0 && (
            <>
              <h3>Demandes envoyées</h3>
              <ul>
                {data.outgoing.map((p) => (
                  <li key={p.id}>
                    <span className="friends-name">{p.pseudo}</span>
                    <button type="button" className="link" disabled={busy} onClick={() => act(() => removeFriend(p.id))}>
                      Annuler
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
          </div>
        </>
      )}
    </dialog>
  );
}

/** Réglages des notifications (demandes d'ami, invitations, matchs de tournoi). */
function NotifySettings() {
  const prefs = useNotifyPrefs();
  const [note, setNote] = useState<string | null>(null);
  const toggleSystem = async (on: boolean) => {
    setNote(null);
    const result = await setSystemNotifications(on);
    if (on && !result) setNote(systemDenied() ? 'Notifications bloquées : autorise-les dans les réglages du site.' : 'Notifications non disponibles ici.');
  };
  return (
    <fieldset className="notify-settings">
      <legend>Notifications</legend>
      <label>
        <input type="checkbox" checked={prefs.page} onChange={(e) => setPageNotifications(e.target.checked)} /> Prévenir dans la
        page
      </label>
      {systemSupported() && (
        <label>
          <input type="checkbox" checked={prefs.system} onChange={(e) => void toggleSystem(e.target.checked)} /> Aussi quand
          l'onglet est en arrière-plan
        </label>
      )}
      {note && <p role="status">{note}</p>}
    </fieldset>
  );
}

interface InviteCardProps {
  invite: Invite;
  /** Ce que rejoindre ferait perdre, ou null. */
  warning: string | null;
  onAccept: () => void;
  onDecline: () => void;
}

/** Invitation reçue : carte posée en haut de l'écran, sans bloquer la page. */
export function InviteCard({ invite, warning, onAccept, onDecline }: InviteCardProps) {
  return (
    <div className="invite-card" role="alertdialog" aria-label="Invitation à jouer">
      <p>
        <strong>{invite.pseudo}</strong> t'invite à jouer.
        {warning && <small>{warning}</small>}
      </p>
      <button type="button" className="invite-accept" onClick={onAccept}>
        Rejoindre
      </button>
      <button type="button" onClick={onDecline}>
        Refuser
      </button>
    </div>
  );
}
