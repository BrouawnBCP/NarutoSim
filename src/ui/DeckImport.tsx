import { useEffect, useState } from 'react';
import { deckToText, demoDeckList, parseDeckList, type ParsedDeck } from '../cards/deckList';
import { deckSize, getDeckStore, type SavedDeck } from '../cards/deckStore';

interface DeckImportProps {
  /** `arts` : illustrations choisies dans l'éditeur (deck enregistré uniquement). */
  onLoad: (deck: ParsedDeck, arts?: Record<string, string>) => void;
}

/**
 * Choix du deck à la table : un de ses decks enregistrés, ou une liste collée.
 * La liste est vérifiée avant chargement.
 */
export function DeckImport({ onLoad }: DeckImportProps) {
  const [text, setText] = useState('');
  const [saved, setSaved] = useState<SavedDeck[]>([]);
  /** Illustrations du deck enregistré choisi (une liste collée garde les illustrations de base). */
  const [arts, setArts] = useState<Record<string, string> | undefined>();
  const parsed = text.trim() ? parseDeckList(text) : null;

  useEffect(() => {
    getDeckStore()
      .list()
      .then(setSaved)
      .catch(() => setSaved([]));
  }, []);

  return (
    <section className="deck-import">
      {saved.length > 0 && (
        <label>
          Mes decks
          <select
            defaultValue=""
            onChange={(e) => {
              const d = saved.find((s) => s.id === e.target.value);
              if (!d) return;
              setText(deckToText(d.leader, d.cards));
              setArts(d.arts);
            }}
          >
            <option value="" disabled>
              Choisir un deck enregistré…
            </option>
            {saved.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name} — {deckSize(d)} cartes
              </option>
            ))}
          </select>
        </label>
      )}
      <label htmlFor="decklist">Liste de deck (une carte par ligne, ex. 4xOP01-016)</label>
      <textarea
        id="decklist"
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={8}
        spellCheck={false}
        placeholder={'1xOP01-001\n4xOP01-016\n4xOP01-025\n…'}
      />
      {parsed && (
        <ul className="deck-report">
          {parsed.errors.map((e) => (
            <li key={e} className="error">
              {e}
            </li>
          ))}
          {parsed.warnings.map((w) => (
            <li key={w} className="warning">
              {w}
            </li>
          ))}
          {parsed.errors.length === 0 && parsed.warnings.length === 0 && (
            <li className="ok">Deck valide : Leader {parsed.leader} + {parsed.deck.length} cartes.</li>
          )}
        </ul>
      )}
      <div className="deck-buttons">
        <button
          onClick={() => {
            setText(demoDeckList());
            setArts(undefined);
          }}
        >Exemple (ST01)</button>
        <button disabled={!parsed || parsed.errors.length > 0} onClick={() => parsed && onLoad(parsed, arts)}>
          Charger ce deck
        </button>
      </div>
    </section>
  );
}
