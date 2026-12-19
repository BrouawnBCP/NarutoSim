// Bandeau sous le deck (éditeur et deck partagé) : total, types, statistiques, courbe de coût et
// vérifications.

import { getCard, type CardData } from '../cards/cardData';
import { DECK_SIZE } from '../cards/deckList';
import { hasTiming, keywordsOf } from '../legacy-op/rules/cardRules';

export function DeckAnalysis({ cards, warnings }: { /** Exemplaires par code (hors Leader). */ cards: Record<string, number>; warnings: string[] }) {
  const codes = Object.keys(cards);
  const total = codes.reduce((s, code) => s + cards[code], 0);
  /** Nombre d'exemplaires du deck qui vérifient une condition. */
  const countWhere = (test: (c: CardData) => boolean) =>
    codes.reduce((s, code) => {
      const c = getCard(code);
      return c && test(c) ? s + cards[code] : s;
    }, 0);
  const sum = (value: (c: CardData) => number) =>
    codes.reduce((s, code) => {
      const c = getCard(code);
      return c ? s + value(c) * cards[code] : s;
    }, 0);
  const characters = countWhere((c) => c.category === 'character');
  // Statistiques détaillées : contres, Triggers, mots-clés, Événements [Counter], moyennes.
  const details = [
    { label: '+1000', title: 'Cartes avec Contre +1000', value: countWhere((c) => c.counter === 1000), tone: 'counter' },
    { label: '+2000', title: 'Cartes avec Contre +2000', value: countWhere((c) => c.counter === 2000), tone: 'counter' },
    { label: 'Contre', title: 'Somme des Contres des cartes du deck (Événements [Counter] non comptés)', value: `${Math.round(sum((c) => c.counter ?? 0) / 1000)}k`, tone: 'counter' },
    { label: 'Év. Ctr', title: 'Événements [Counter]', value: countWhere((c) => c.category === 'event' && hasTiming(c, 'Counter')), tone: 'event' },
    { label: 'Trigger', title: 'Cartes avec [Trigger]', value: countWhere((c) => hasTiming(c, 'Trigger')), tone: 'trigger' },
    { label: 'Blocker', title: 'Personnages [Blocker] (y compris sous condition)', value: countWhere((c) => keywordsOf(c).includes('Blocker')), tone: 'kw' },
    { label: 'Rush', title: 'Personnages [Rush] (y compris sous condition)', value: countWhere((c) => keywordsOf(c).includes('Rush')), tone: 'kw' },
    { label: 'D. Atk', title: '[Double Attack]', value: countWhere((c) => keywordsOf(c).includes('Double Attack')), tone: 'kw' },
    { label: 'Banish', title: '[Banish]', value: countWhere((c) => keywordsOf(c).includes('Banish')), tone: 'kw' },
    { label: 'On Play', title: 'Cartes avec effet [On Play]', value: countWhere((c) => hasTiming(c, 'On Play')), tone: 'effect' },
    { label: 'Coût moy.', title: 'Coût moyen (hors Leader)', value: total ? (sum((c) => c.cost ?? 0) / total).toFixed(1) : '–', tone: 'avg' },
    {
      label: 'Puis. moy.',
      title: 'Puissance moyenne des Personnages',
      value: characters ? `${(sum((c) => (c.category === 'character' ? c.power ?? 0 : 0)) / characters / 1000).toFixed(1)}k` : '–',
      tone: 'avg',
    },
  ];
  const curve = Array.from({ length: 11 }, (_, cost) =>
    countWhere((c) => (cost === 10 ? (c.cost ?? -1) >= 10 : c.cost === cost)),
  );
  const curveMax = Math.max(1, ...curve);

  return (
    <section className="ed-block ed-analysis" aria-label="Composition du deck et vérifications">
      <div className={`ed-total${total === DECK_SIZE ? ' ok' : ''}`} title="Cartes dans le deck (hors Leader)">
        <b>{total}</b>
        <small>/ {DECK_SIZE} cartes</small>
      </div>
      <div className="ed-types">
        <span className="type-character">
          <b>{characters}</b>Personnages
        </span>
        <span className="type-event">
          <b>{countWhere((c) => c.category === 'event')}</b>Événements
        </span>
        <span className="type-stage">
          <b>{countWhere((c) => c.category === 'stage')}</b>Terrains
        </span>
      </div>
      <div className="ed-stats">
        {details.map((d) => (
          <span key={d.label} className={`tone-${d.tone}`} title={d.title}>
            <b>{d.value}</b>
            <small>{d.label}</small>
          </span>
        ))}
      </div>
      <div className="ed-curve" aria-label="Courbe de coût">
        {curve.map((n, cost) => (
          <div key={cost} title={`Coût ${cost === 10 ? '10+' : cost} : ${n} carte(s)`}>
            <span>{n || ''}</span>
            <i style={{ height: `${(n / curveMax) * 60}%` }} />
            <span>{cost === 10 ? '10+' : cost}</span>
          </div>
        ))}
      </div>
      {warnings.length > 0 ? (
        <ul className="ed-check">
          {warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      ) : (
        <p className="ed-check ok">✓ Deck valide, prêt à jouer</p>
      )}
    </section>
  );
}
