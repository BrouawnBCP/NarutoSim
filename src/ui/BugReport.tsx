// « Signaler un bug » : description, capture d'écran facultative et contexte de la partie,
// envoyés dans la table Supabase `bug_reports` (voir supabase/schema.sql). Les rapports se
// récupèrent ensuite avec `npm run reports`.

import { useEffect, useRef, useState, type ClipboardEvent, type FormEvent } from 'react';
import type { GameState, PlayerId } from '../legacy-op/game/types';
import { supabase } from '../net/supabase';

interface BugReportProps {
  state: GameState;
  me: PlayerId;
  /** Description de la connexion (« solo », « salle ABC123 — hôte »…). */
  mode: string;
  onClose: () => void;
}

/** Largeur maximale de la capture envoyée (les grandes captures sont réduites). */
const MAX_WIDTH = 1600;

/** Image (vidéo ou fichier) → JPEG en data URL, réduite à MAX_WIDTH. */
function toJpeg(source: CanvasImageSource, width: number, height: number): string {
  const scale = Math.min(1, MAX_WIDTH / width);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  canvas.getContext('2d')?.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.75);
}

function fileToJpeg(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      resolve(toJpeg(img, img.naturalWidth, img.naturalHeight));
      URL.revokeObjectURL(url);
    };
    img.onerror = () => reject(new Error('Image illisible.'));
    img.src = url;
  });
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Contexte utile pour reproduire le bug : état de la partie sans le chat. */
function gameContext(state: GameState, me: PlayerId, mode: string) {
  const { chat: _chat, ...rest } = state as GameState & { chat?: unknown };
  return {
    mode,
    me,
    url: location.href,
    userAgent: navigator.userAgent,
    turn: state.turn,
    assisted: !!state.settings?.assisted,
    recentLog: state.log.slice(-30).map((l) => `${l.player ? state.players[l.player].name + ' ' : ''}${l.text}`),
    state: rest,
  };
}

export function BugReport({ state, me, mode, onClose }: BugReportProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [description, setDescription] = useState('');
  const [screenshot, setScreenshot] = useState<string | null>(null);
  const [hidden, setHidden] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  const close = () => dialog.current?.close();

  /** Capture de l'onglet : le navigateur demande quel écran partager, la fenêtre se cache le temps de la prise. */
  const capture = async () => {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: false,
        preferCurrentTab: true,
      } as DisplayMediaStreamOptions);
      setHidden(true);
      try {
        const video = document.createElement('video');
        video.srcObject = stream;
        video.muted = true;
        await video.play();
        await wait(500);
        setScreenshot(toJpeg(video, video.videoWidth, video.videoHeight));
      } finally {
        stream.getTracks().forEach((t) => t.stop());
        setHidden(false);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'NotAllowedError') return;
      setError('Capture impossible ici : colle une image (Ctrl+V) ou choisis un fichier.');
    }
  };

  const pickFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      setScreenshot(await fileToJpeg(file));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const onPaste = (e: ClipboardEvent) => {
    const file = [...e.clipboardData.items].find((i) => i.type.startsWith('image/'))?.getAsFile();
    if (file) {
      e.preventDefault();
      void pickFile(file);
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!supabase) return;
    setBusy(true);
    setError(null);
    const { error: err } = await supabase.from('bug_reports').insert({
      author: state.players[me].name.slice(0, 60),
      description: description.trim().slice(0, 4000),
      context: gameContext(state, me, mode),
      screenshot,
    });
    setBusy(false);
    if (err) setError(`Envoi impossible : ${err.message}`);
    else setSent(true);
  };

  return (
    <dialog
      ref={dialog}
      className={`account-dialog bug-dialog${hidden ? ' capturing' : ''}`}
      onClose={onClose}
      aria-label="Signaler un bug"
      onPaste={onPaste}
    >
      <form onSubmit={submit}>
        <header>
          <h2>🐞 Signaler un bug</h2>
          <button type="button" onClick={close} aria-label="Fermer">
            ✕
          </button>
        </header>

        {!supabase ? (
          <p className="account-error">Les rapports ne sont pas disponibles sur ce site (Supabase non configuré).</p>
        ) : sent ? (
          <>
            <p className="account-info">Merci ! Le rapport est envoyé, avec l'état de la partie pour le reproduire.</p>
            <button type="button" className="account-submit" onClick={close}>
              Fermer
            </button>
          </>
        ) : (
          <>
            <label>
              Que s'est-il passé ? Qu'attendais-tu ?
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                required
                maxLength={4000}
                rows={5}
                autoFocus
                placeholder="Ex. : l'effet de Kyo ne m'a pas proposé de défausser 2 cartes quand mon Personnage a été mis K.O."
              />
            </label>

            <div className="bug-shot">
              <span>Capture d'écran (facultative)</span>
              <div className="bug-shot-actions">
                <button type="button" onClick={capture}>
                  📷 Capturer l'écran
                </button>
                <label className="bug-file">
                  Choisir une image…
                  <input type="file" accept="image/*" onChange={(e) => void pickFile(e.target.files?.[0])} />
                </label>
                {screenshot && (
                  <button type="button" className="link" onClick={() => setScreenshot(null)}>
                    Retirer
                  </button>
                )}
              </div>
              <small>Ou colle une image avec Ctrl+V.</small>
              {screenshot && <img src={screenshot} alt="Capture jointe au rapport" />}
            </div>

            <p className="account-hint">L'état de la partie et les derniers messages du journal sont joints automatiquement.</p>
            {error && <p className="account-error">{error}</p>}
            <button type="submit" className="account-submit" disabled={busy || !description.trim()}>
              {busy ? 'Envoi…' : 'Envoyer le rapport'}
            </button>
          </>
        )}
      </form>
    </dialog>
  );
}
