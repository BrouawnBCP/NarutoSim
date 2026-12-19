import { useEffect, useRef, useState } from 'react';

interface PrivacyProps {
  /** Compte connecté : propose de le supprimer. */
  onDeleteAccount: (() => Promise<void>) | null;
  onClose: () => void;
}

/** Fenêtre « Confidentialité » : données conservées, et suppression du compte. */
export function Privacy({ onDeleteAccount, onClose }: PrivacyProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  const close = () => dialog.current?.close();

  const remove = async () => {
    if (!onDeleteAccount) return;
    setBusy(true);
    await onDeleteAccount();
    setBusy(false);
    close();
  };

  return (
    <dialog ref={dialog} className="account-dialog privacy-dialog" onClose={onClose} aria-label="Confidentialité">
      <form method="dialog">
        <header>
          <h2>Confidentialité</h2>
          <button type="button" onClick={close} aria-label="Fermer">
            ✕
          </button>
        </header>

        <p>
          <strong>Sans compte</strong> : pseudo, decks et réglages restent dans ton navigateur.
        </p>
        <p>
          <strong>Avec un compte</strong> (hébergé par Supabase) : adresse e-mail, pseudo, decks, replays, statistiques et
          parties classées, liste d'amis. Le pseudo et le classement sont publics ; un replay ne l'est que si tu le partages.
          Seuls tes amis voient si tu es en ligne ou en partie.
        </p>
        <p>
          <strong>En partie</strong> : la connexion est directe entre les deux joueurs (mise en relation par PeerJS) ; ton
          adresse IP peut donc être vue par ton adversaire. Le site est hébergé par Cloudflare et les images des cartes
          viennent de sites tiers.
        </p>
        <p>
          <strong>Rapports de bug</strong> : description, pseudo, état de la partie, type de navigateur et la capture que tu
          joins. Ils ne servent qu'à corriger le site.
        </p>
        <p>Aucune publicité, aucune revente de données.</p>

        {onDeleteAccount &&
          (confirming ? (
            <>
              <p className="account-error">
                Suppression définitive du compte, des decks, des replays, des statistiques et du classement. Impossible à
                annuler. Les copies gardées par tes adversaires (replays, historique) et les rapports de bug restent.
              </p>
              <button type="button" className="account-submit" disabled={busy} onClick={remove}>
                {busy ? 'Patiente…' : 'Oui, supprimer définitivement'}
              </button>
              <button type="button" className="link" disabled={busy} onClick={() => setConfirming(false)}>
                Annuler
              </button>
            </>
          ) : (
            <button type="button" className="link" onClick={() => setConfirming(true)}>
              Supprimer mon compte
            </button>
          ))}
      </form>
    </dialog>
  );
}
