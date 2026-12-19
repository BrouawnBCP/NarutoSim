import { useEffect, useRef, useState, type FormEvent } from 'react';
import { sendPasswordReset, signIn, signUp, updatePassword } from '../net/account';
import { MAX_NAME_LENGTH } from './Home';

export type AccountMode = 'signin' | 'signup' | 'forgot' | 'newPassword';

const TITLES: Record<AccountMode, string> = {
  signin: 'Connexion',
  signup: 'Créer un compte',
  forgot: 'Mot de passe oublié',
  newPassword: 'Nouveau mot de passe',
};

interface AccountDialogProps {
  initialMode: AccountMode;
  /** Pseudo déjà saisi sur l'accueil, proposé à l'inscription. */
  suggestedPseudo: string;
  onClose: () => void;
}

/** Fenêtre de compte : connexion, inscription, mot de passe oublié, nouveau mot de passe. */
export function AccountDialog({ initialMode, suggestedPseudo, onClose }: AccountDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState<AccountMode>(initialMode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [pseudo, setPseudo] = useState(suggestedPseudo);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  const switchTo = (next: AccountMode) => {
    setMode(next);
    setError(null);
    setInfo(null);
  };

  const close = () => dialog.current?.close();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      if (mode === 'signin') {
        await signIn(email, password);
        close();
      } else if (mode === 'signup') {
        const { needsConfirmation } = await signUp(email, password, pseudo);
        if (needsConfirmation) {
          setInfo(`Compte créé. Un e-mail de confirmation a été envoyé à ${email.trim()} : clique sur le lien, puis connecte-toi.`);
          setMode('signin');
          setPassword('');
        } else {
          close();
        }
      } else if (mode === 'forgot') {
        await sendPasswordReset(email);
        setInfo('Si un compte existe avec cette adresse, un e-mail pour choisir un nouveau mot de passe vient de partir.');
      } else {
        await updatePassword(password);
        setInfo('Mot de passe modifié.');
        close();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const needsEmail = mode !== 'newPassword';
  const needsPassword = mode !== 'forgot';

  return (
    <dialog ref={dialog} className="account-dialog" onClose={onClose} aria-label={TITLES[mode]}>
      <form onSubmit={submit}>
        <header>
          <h2>{TITLES[mode]}</h2>
          <button type="button" onClick={close} aria-label="Fermer">
            ✕
          </button>
        </header>

        {mode === 'signup' && (
          <p className="account-hint">Ton compte garde tes decks en ligne : tu les retrouves sur n'importe quel appareil.</p>
        )}

        {mode === 'signup' && (
          <label>
            Pseudo
            <input value={pseudo} onChange={(e) => setPseudo(e.target.value)} maxLength={MAX_NAME_LENGTH} required autoComplete="nickname" />
          </label>
        )}
        {needsEmail && (
          <label>
            E-mail
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoComplete="email"
              autoFocus={mode !== 'signup'}
            />
          </label>
        )}
        {needsPassword && (
          <label>
            {mode === 'newPassword' ? 'Nouveau mot de passe' : 'Mot de passe'}
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={mode === 'signin' ? undefined : 6}
              autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
              autoFocus={mode === 'newPassword'}
            />
          </label>
        )}

        {error && <p className="account-error">{error}</p>}
        {info && <p className="account-info">{info}</p>}

        <button type="submit" className="account-submit" disabled={busy}>
          {busy
            ? 'Patiente…'
            : { signin: 'Se connecter', signup: 'Créer mon compte', forgot: "Envoyer l'e-mail", newPassword: 'Enregistrer' }[mode]}
        </button>

        <footer>
          {mode === 'signin' && (
            <>
              <button type="button" className="link" onClick={() => switchTo('signup')}>
                Pas de compte ? Créer un compte
              </button>
              <button type="button" className="link" onClick={() => switchTo('forgot')}>
                Mot de passe oublié
              </button>
            </>
          )}
          {(mode === 'signup' || mode === 'forgot') && (
            <button type="button" className="link" onClick={() => switchTo('signin')}>
              Déjà un compte ? Se connecter
            </button>
          )}
        </footer>
      </form>
    </dialog>
  );
}
