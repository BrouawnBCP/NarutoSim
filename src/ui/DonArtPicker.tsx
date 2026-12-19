import { useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_DON_ART, getDonArts, importCustomDonArt, isCustomDonArt, savedCustomDonArt } from '../cards/cardData';

interface DonArtPickerProps {
  current: string | undefined;
  onPick: (artId: string) => void;
  onClose: () => void;
}

/** Fenêtre de choix de l'illustration des DON!!, avec recherche par nom ou extension. */
export function DonArtPicker({ current, onPick, onClose }: DonArtPickerProps) {
  const [query, setQuery] = useState('');
  const [custom, setCustom] = useState(() => (isCustomDonArt(current) ? current : savedCustomDonArt()));
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const selected = current ?? DEFAULT_DON_ART;

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  const arts = useMemo(() => {
    const q = query.trim().toLowerCase();
    const all = getDonArts();
    return q ? all.filter((a) => `${a.name} ${a.set}`.toLowerCase().includes(q)) : all;
  }, [query]);

  return (
    <dialog
      ref={dialog}
      className="don-picker"
      aria-label="Illustration des DON!!"
      onClose={onClose}
      onClick={(e) => {
        // Clic sur le fond (hors du contenu) : fermer.
        if (e.target === dialog.current) dialog.current.close();
      }}
    >
      <div className="don-picker-body">
        <header className="don-picker-head">
          <h2>Illustration des DON!!</h2>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Rechercher (Shanks, Gold, OP14…)"
            aria-label="Rechercher une illustration"
            autoFocus
          />
          <button onClick={() => dialog.current?.close()} aria-label="Fermer">
            ✕
          </button>
        </header>
        <p className="don-picker-count">
          {arts.length} illustration(s) — visible aussi par l'adversaire.{' '}
          <label className="link don-picker-upload">
            📁 Importer ma propre image
            <input
              type="file"
              accept="image/*"
              hidden
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file) return;
                try {
                  const art = await importCustomDonArt(file);
                  setCustom(art);
                  onPick(art);
                  dialog.current?.close();
                } catch (err) {
                  setError(err instanceof Error ? err.message : String(err));
                }
              }}
            />
          </label>
          {error && <span className="don-picker-error"> — {error}</span>}
        </p>
        <div className="don-picker-grid">
          {custom && (
            <button
              className={custom === selected ? 'selected' : undefined}
              aria-pressed={custom === selected}
              title="Image importée"
              onClick={() => {
                onPick(custom);
                dialog.current?.close();
              }}
            >
              <img src={custom} alt="" draggable={false} />
              <span>Image perso</span>
            </button>
          )}
          {arts.map((art) => (
            <button
              key={art.id}
              className={art.id === selected ? 'selected' : undefined}
              aria-pressed={art.id === selected}
              title={`${art.name} — ${art.set}`}
              onClick={() => {
                onPick(art.id);
                dialog.current?.close();
              }}
            >
              <img src={art.imageUrl} alt="" loading="lazy" draggable={false} />
              <span>{art.name}</span>
            </button>
          ))}
        </div>
      </div>
    </dialog>
  );
}
