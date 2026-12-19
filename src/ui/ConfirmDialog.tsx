import { useCallback, useEffect, useRef, useState } from 'react';

interface ConfirmDialogProps {
  title: string;
  message?: string;
  confirmLabel: string;
  /** Champ de saisie (à la place de `window.prompt`) : sa valeur de départ. */
  input?: string;
  /** Faux : action sans perte, bouton ordinaire au lieu du bouton rouge. */
  danger?: boolean;
  onConfirm: (value: string) => void;
  onClose: () => void;
}

/** Confirmation dans le simulateur (à la place de `window.confirm` du navigateur). */
export function ConfirmDialog({ title, message, confirmLabel, input, danger = true, onConfirm, onClose }: ConfirmDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(input ?? '');
  useEffect(() => {
    dialog.current?.showModal();
    field.current?.select();
  }, []);
  const confirm = () => {
    onConfirm(value);
    dialog.current?.close();
  };
  return (
    <dialog ref={dialog} className="account-dialog confirm-dialog" onClose={onClose} aria-label={title}>
      <header>
        <h2>{title}</h2>
        <button type="button" onClick={() => dialog.current?.close()} aria-label="Fermer">
          ✕
        </button>
      </header>
      {message && <p className="account-hint">{message}</p>}
      {input !== undefined && (
        <input
          ref={field}
          className="confirm-input"
          translate="no"
          maxLength={60}
          value={value}
          aria-label={title}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && value.trim() && confirm()}
        />
      )}
      <div className="confirm-actions">
        <button type="button" className="vs-second" autoFocus={input === undefined} onClick={() => dialog.current?.close()}>
          Annuler
        </button>
        <button
          type="button"
          className={danger ? 'confirm-danger' : 'lobby-lock'}
          disabled={input !== undefined && !value.trim()}
          onClick={confirm}
        >
          {confirmLabel}
        </button>
      </div>
    </dialog>
  );
}

type Question = Omit<ConfirmDialogProps, 'onConfirm' | 'onClose'>;

/**
 * Questions posées en cours de route : `ask` attend la réponse (la valeur saisie, '' sans champ),
 * ou null si le joueur renonce. `dialog` est à placer dans la page.
 */
export function useAsk() {
  const [asked, setAsked] = useState<(Question & { id: number; answer: (value: string | null) => void }) | null>(null);
  const count = useRef(0);
  const ask = useCallback(
    (question: Question) =>
      new Promise<string | null>((answer) => setAsked({ ...question, id: ++count.current, answer })),
    [],
  );
  const dialog = asked && (
    <ConfirmDialog
      key={asked.id}
      {...asked}
      // La première réponse compte : la fermeture qui suit une confirmation ne change rien.
      onConfirm={asked.answer}
      onClose={() => {
        asked.answer(null);
        setAsked(null);
      }}
    />
  );
  return { ask, dialog };
}
