import { Fragment, useEffect, useRef, useState } from 'react';
import {
  assign,
  bindingOf,
  bindingParts,
  DEFAULT_PREFS,
  isReserved,
  keyBinding,
  mouseBinding,
  saveShortcuts,
  SHORTCUT_GROUPS,
  SHORTCUTS,
  useShortcuts,
  type ShortcutPrefs,
} from './shortcuts';

/** « Ctrl + Z », « Espace »… (chaque morceau est traduit séparément). */
export function KeyName({ binding }: { binding: string }) {
  return (
    <>
      {bindingParts(binding).map((part, i) => (
        <Fragment key={i}>
          {i > 0 && ' + '}
          <span>{part}</span>
        </Fragment>
      ))}
    </>
  );
}

/** Menu « Raccourcis » : une ligne par action ; clic sur la touche, puis nouvelle touche. */
export function ShortcutsDialog({ signedIn, onClose }: { signedIn: boolean; onClose: () => void }) {
  const prefs = useShortcuts();
  const dialog = useRef<HTMLDialogElement>(null);
  /** Action qui attend sa nouvelle touche. */
  const [waiting, setWaiting] = useState<string | null>(null);
  const [message, setMessage] = useState<{ text: string; of?: string } | null>(null);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  const save = (next: ShortcutPrefs) => saveShortcuts(next, () => setMessage({ text: 'Enregistrement dans le compte impossible : gardé sur cet appareil.' }));

  useEffect(() => {
    if (!waiting) return;
    const take = (binding: string) => {
      if (isReserved(binding)) {
        setMessage({ text: 'Cette touche est réservée au navigateur.' });
        return;
      }
      const result = assign(prefs, waiting, binding);
      save(result.prefs);
      setMessage(result.taken ? { text: 'Touche retirée de l’action :', of: result.taken.label } : null);
      setWaiting(null);
    };
    const onKey = (e: KeyboardEvent) => {
      // Échap compris : il ne doit pas fermer la fenêtre pendant le choix.
      e.preventDefault();
      e.stopPropagation();
      const binding = keyBinding(e);
      if (binding) take(binding);
    };
    const onMouse = (e: MouseEvent) => {
      const binding = mouseBinding(e);
      if (binding) {
        e.preventDefault();
        if (e.type === 'mousedown') take(binding);
      } else if (e.type === 'mousedown' && !(e.target as HTMLElement).closest('.shortcut-key.waiting')) {
        // Un clic ailleurs abandonne le choix.
        setWaiting(null);
      }
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('mousedown', onMouse, true);
    window.addEventListener('mouseup', onMouse, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('mousedown', onMouse, true);
      // Le relâchement du bouton latéral arrive après le choix : encore bloqué un instant.
      setTimeout(() => window.removeEventListener('mouseup', onMouse, true), 500);
    };
  }, [waiting, prefs]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (field: 'skipPlayConfirm' | 'skipAttackConfirm', value: boolean) => save({ ...prefs, [field]: value });

  return (
    <dialog
      ref={dialog}
      className="account-dialog shortcuts-dialog"
      onClose={onClose}
      onCancel={(e) => waiting && e.preventDefault()}
      aria-label="Raccourcis"
    >
      <header>
        <h2>Raccourcis</h2>
        <button type="button" onClick={() => dialog.current?.close()} aria-label="Fermer">
          ✕
        </button>
      </header>
      <p className="account-hint">
        {signedIn ? 'Enregistrés dans ton compte.' : 'Enregistrés sur cet appareil : connecte-toi pour les retrouver ailleurs.'}
      </p>

      <h3>Confirmations</h3>
      <label className="shortcut-option">
        <input type="checkbox" checked={prefs.skipPlayConfirm} onChange={(e) => toggle('skipPlayConfirm', e.target.checked)} />
        <span>Jouer une carte sans confirmation</span>
      </label>
      <label className="shortcut-option">
        <input type="checkbox" checked={prefs.skipAttackConfirm} onChange={(e) => toggle('skipAttackConfirm', e.target.checked)} />
        <span>Attaquer sans confirmation</span>
      </label>

      <p className="account-hint">
        Clique sur une touche, puis appuie sur la nouvelle : clavier, clic molette ou boutons latéraux de la souris.
      </p>
      <p className="shortcut-message" role="status">
        {message && (
          <>
            <span>{message.text}</span> {message.of && <span>{message.of}</span>}
          </>
        )}
      </p>

      {SHORTCUT_GROUPS.map((group) => (
        <section key={group.id}>
          <h3>{group.label}</h3>
          <ul>
            {SHORTCUTS.filter((a) => a.group === group.id).map((action) => {
              const binding = bindingOf(prefs, action.id);
              return (
                <li key={action.id}>
                  {action.icon && <i aria-hidden="true">{action.icon}</i>}
                  <span>{action.label}</span>
                  <button
                    type="button"
                    className={`shortcut-key${waiting === action.id ? ' waiting' : ''}${binding ? '' : ' empty'}`}
                    onClick={() => {
                      setMessage(null);
                      setWaiting(action.id);
                    }}
                  >
                    {waiting === action.id ? <span>Appuie…</span> : binding ? <KeyName binding={binding} /> : <span>Aucune</span>}
                  </button>
                  <button
                    type="button"
                    className="shortcut-clear"
                    disabled={!binding}
                    onClick={() => save(assign(prefs, action.id, null).prefs)}
                    title="Retirer ce raccourci"
                    aria-label="Retirer ce raccourci"
                  >
                    ✕
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}

      <footer>
        <button
          type="button"
          className="link"
          onClick={() => {
            save({ ...prefs, keys: DEFAULT_PREFS.keys });
            setMessage({ text: 'Touches d’origine rétablies.' });
          }}
        >
          Rétablir les touches d’origine
        </button>
      </footer>
    </dialog>
  );
}
