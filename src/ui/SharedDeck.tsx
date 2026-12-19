// Deck ouvert par un lien partagé (?deck=<code>) : visible sans compte, à copier ou à enregistrer
// dans ses propres decks (voir cards/deckLink.ts). Même disposition que l'éditeur, sans la
// recherche (classes de builder.css).

import { LangSwitch } from './LangSwitch';
import { useMemo, useState } from 'react';
import { cardImageUrl, getCard, getDonArt, preferredDonArt } from '../cards/cardData';
import { decodeDeck } from '../cards/deckLink';
import { compareCards, DECK_SIZE, deckToText, deckWarnings } from '../cards/deckList';
import { getDeckStore, newDeckId } from '../cards/deckStore';
import egmanLogo from '../assets/egman-events.png';
import { CardPreview } from './CardPreview';
import { CardSheet } from './CardSheet';
import { copyText } from './clipboard';
import { DeckAnalysis } from './DeckAnalysis';
import { startLongPress, usePhoneLayout } from './device';
import { COLOR_LABELS } from './colorLabels';
import { preferredSleeve, sleeveBackground, sleeveName } from './sleeves';

export function SharedDeck({
  code,
  storage,
  onBack,
  onEdit,
}: {
  code: string;
  /** Où sera enregistrée la copie. */
  storage: string;
  onBack: () => void;
  /** Ouvre l'éditeur, une fois la copie enregistrée. */
  onEdit: () => void;
}) {
  const read = useMemo(() => {
    try {
      return { ...decodeDeck(code), error: null };
    } catch (err) {
      return { deck: null, unknown: [], error: err instanceof Error ? err.message : String(err) };
    }
  }, [code]);
  const [hovered, setHovered] = useState<string | null>(null);
  /** Écran tactile : carte regardée après un appui long. */
  const [peek, setPeek] = useState<string | null>(null);
  const phone = usePhoneLayout();
  const [notice, setNotice] = useState<string | null>(null);
  const [state, setState] = useState<'new' | 'saving' | 'saved'>('new');
  const { deck, unknown } = read;

  if (!deck) {
    return (
      <div className="app replays-page">
        <header className="topbar">
          <h1>Deck partagé</h1>
          <div className="net">
            <LangSwitch />
            <button onClick={onBack}>← Accueil</button>
          </div>
        </header>
        <p className="error">{read.error}</p>
      </div>
    );
  }

  const codes = deck.order ?? Object.keys(deck.cards).sort(compareCards);
  /** Une case par exemplaire, comme dans l'éditeur. */
  const copies = codes.flatMap((id) => Array.from({ length: deck.cards[id] }, (_, i) => ({ id, key: `${id}#${i}` })));
  const emptySlots = Math.max(0, DECK_SIZE - copies.length);
  const leader = getCard(deck.leader);
  const donArt = getDonArt(preferredDonArt());
  const sleeve = deck.sleeve ?? preferredSleeve();
  const previewId = hovered ?? (deck.leader || null);

  const save = async () => {
    setState('saving');
    setNotice(null);
    try {
      await getDeckStore().save({ ...deck, id: newDeckId(), updatedAt: Date.now() });
      setState('saved');
      setNotice(`Deck enregistré ${storage}.`);
    } catch (err) {
      setState('new');
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const copy = async () => {
    if (await copyText(deckToText(deck.leader, deck.cards), 'Copie cette liste :')) setNotice('Liste copiée dans le presse-papiers.');
  };

  const card = (id: string, className: string, count?: number) => {
    const data = getCard(id);
    return (
      <span
        className={`ed-card ${className}`}
        onMouseEnter={() => setHovered(id)}
        onMouseLeave={() => setHovered(null)}
        onPointerDown={(e) => startLongPress(e, () => setPeek(id))}
        title={`${data?.name ?? id} (${id})`}
      >
        {data && <img src={cardImageUrl(data, deck.arts?.[id])} alt={`${data.name} (${id})`} draggable={false} />}
        {count !== undefined && <span className="ed-badge">×{count}</span>}
      </span>
    );
  };

  return (
    <div className="builder ed-shared">
      <aside className="ed-block ed-side">
        <CardPreview cardId={previewId} imageId={previewId ? deck.arts?.[previewId] : undefined} />
        {/* Sur téléphone, l'en-tête du deck est masqué : son nom et son total passent dans la barre. */}
        {phone && (
          <>
            <strong className="ed-name" translate="no">
              {deck.name}
            </strong>
            <span className="ed-count">{copies.length}/{DECK_SIZE}</span>
          </>
        )}
        {state === 'saved' ? (
          <button className="ed-gold" onClick={onEdit}>
            Ouvrir dans l'éditeur
          </button>
        ) : (
          <button className="ed-gold" onClick={() => void save()} disabled={state === 'saving'}>
            {state === 'saving' ? 'Enregistrement…' : 'Enregistrer dans mes decks'}
          </button>
        )}
        <div className="ed-row ed-even">
          <button onClick={() => void copy()}>Copier la liste</button>
          <button className="ed-ghost" onClick={onBack}>
            Quitter
          </button>
        </div>
        <p className="ed-storage">La copie sera enregistrée {storage}.</p>
        {notice && (
          <p className="ed-notice" role="status">
            {notice}
          </p>
        )}
        {unknown.length > 0 && <p className="ed-notice">Cartes non reconnues, absentes de ce deck : {unknown.join(', ')}.</p>}
      </aside>

      <main className="ed-center">
        <section className="ed-block ed-deck" aria-label={`Deck : ${deck.name}`}>
          <header className="ed-deck-head">
            <h2>{deck.name}</h2>
            <em>deck partagé</em>
          </header>
          <div className="ed-deck-body">
            <div className="ed-leader-col">
              {leader ? card(leader.id, 'ed-leader') : <span className="ed-card ed-leader empty">?</span>}
              <p>
                {leader ? (
                  <>
                    <strong>{leader.name}</strong>
                    {leader.colors.map((c) => COLOR_LABELS[c] ?? c).join(' / ')} · Vie {leader.life ?? '?'}
                  </>
                ) : (
                  'Sans Leader'
                )}
              </p>
              {donArt && (
                <>
                  <span className="ed-card ed-small">
                    <img src={donArt.imageUrl} alt={`DON!! ${donArt.name}`} draggable={false} />
                  </span>
                  <p>{donArt.name}</p>
                </>
              )}
              <span className="ed-card ed-small ed-sleeve" style={{ background: sleeveBackground(sleeve) }} />
              <p>{sleeveName(sleeve)}</p>
              <a
                className="ed-egman"
                href="https://deckbuilder.egmanevents.com/optcg/tournaments"
                target="_blank"
                rel="noopener noreferrer"
                title="Résultats et listes des tournois One Piece (Egman Events)"
              >
                <img src={egmanLogo} alt="Egman Events — tournois" />
              </a>
            </div>
            <div className="ed-grid-box">
              <div className="ed-grid">
                {/* Téléphone : une vignette par carte avec son nombre d'exemplaires. */}
                {(phone ? codes.map((id) => ({ id, key: id })) : copies).map(({ id, key }) => (
                  <span key={key} style={{ display: 'contents' }}>
                    {card(id, 'ed-slot', phone ? deck.cards[id] : undefined)}
                  </span>
                ))}
                {Array.from({ length: phone ? 0 : emptySlots }, (_, i) => (
                  <span key={`empty-${i}`} className="ed-card ed-slot empty" aria-hidden="true" />
                ))}
              </div>
            </div>
          </div>
        </section>

        <DeckAnalysis cards={deck.cards} warnings={deckWarnings(deck.leader, deck.cards)} />
      </main>

      {peek && <CardSheet cardId={peek} imageId={deck.arts?.[peek]} menu={null} onClose={() => setPeek(null)} />}
    </div>
  );
}
