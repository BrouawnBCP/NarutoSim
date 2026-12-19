import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { CUSTOM_MAT_ID, PLAYMATS, customBackground, saveCustomImage, shrinkImage } from './playmats';

interface PlaymatPickerProps {
  /** Tapis choisi : identifiant d'un tapis prédéfini, ou « custom ». */
  current: string;
  /** Image importée enregistrée (data URL), s'il y en a une. */
  customImage: string | null;
  onPick: (id: string, customImage?: string) => void;
  onClose: () => void;
}

/** Fenêtre de choix du tapis de jeu : tapis One Piece prédéfinis ou image importée. */
export function PlaymatPicker({ current, customImage, onPick, onClose }: PlaymatPickerProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  const pick = (id: string, image?: string) => {
    onPick(id, image);
    dialog.current?.close();
  };

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    setBusy(true);
    try {
      const dataUrl = await shrinkImage(file);
      if (!saveCustomImage(dataUrl)) {
        setError("Image trop lourde pour être gardée dans ce navigateur : elle ne vaudra que pour cette session.");
      }
      pick(CUSTOM_MAT_ID, dataUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Image impossible à importer.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={dialog}
      className="don-picker mat-picker"
      aria-label="Tapis de jeu"
      onClose={onClose}
      onClick={(e) => {
        if (e.target === dialog.current) dialog.current.close();
      }}
    >
      <div className="don-picker-body">
        <header className="don-picker-head">
          <h2>Tapis de jeu</h2>
          <button onClick={() => dialog.current?.close()} aria-label="Fermer">
            ✕
          </button>
        </header>
        <p className="don-picker-count">
          Le fond de ta moitié de table. Un tapis prédéfini est vu aussi par ton adversaire ; une image importée reste
          visible pour toi seulement.
        </p>
        <div className="mat-picker-grid">
          {PLAYMATS.map((mat) => (
            <button
              key={mat.id}
              className={mat.id === current ? 'selected' : undefined}
              aria-pressed={mat.id === current}
              onClick={() => pick(mat.id)}
            >
              <span className={`mat-swatch${mat.id === 'default' ? ' default' : ''}`} style={mat.id === 'default' ? undefined : { background: mat.background }} />
              <span>{mat.name}</span>
            </button>
          ))}
          {customImage && (
            <button
              className={current === CUSTOM_MAT_ID ? 'selected' : undefined}
              aria-pressed={current === CUSTOM_MAT_ID}
              onClick={() => pick(CUSTOM_MAT_ID, customImage)}
            >
              <span className="mat-swatch" style={{ background: customBackground(customImage) }} />
              <span>Mon image</span>
            </button>
          )}
          <button className="mat-upload" onClick={() => fileInput.current?.click()} disabled={busy}>
            <span className="mat-swatch upload">{busy ? '…' : '＋'}</span>
            <span>{customImage ? 'Changer mon image…' : 'Importer une image…'}</span>
          </button>
        </div>
        {error && <p className="error">{error}</p>}
        <input ref={fileInput} type="file" accept="image/*" hidden onChange={onFile} />
      </div>
    </dialog>
  );
}
