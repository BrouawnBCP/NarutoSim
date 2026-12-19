import { cardImageUrl, getCard } from '../cards/cardData';

const CATEGORY_LABELS = {
  leader: 'Leader',
  character: 'Personnage',
  event: 'Événement',
  stage: 'Terrain',
} as const;

/** Grand aperçu de la carte survolée, avec ses caractéristiques et son texte. */
export function CardPreview({ cardId, imageId }: { cardId: string | null; /** Illustration à montrer, si autre que la base. */ imageId?: string }) {
  const card = cardId ? getCard(cardId) : undefined;
  if (!card) {
    return (
      <aside className="preview empty" aria-live="polite">
        Survole une carte pour la voir en grand.
      </aside>
    );
  }

  const stats = [
    card.cost !== undefined && `Coût ${card.cost}`,
    card.life !== undefined && `Vie ${card.life}`,
    card.power !== undefined && `Puissance ${card.power}`,
    card.counter !== undefined && `Contre +${card.counter}`,
  ].filter(Boolean);

  return (
    <aside className="preview" aria-live="polite">
      <img src={cardImageUrl(card, imageId)} alt={card.name} />
      <h3>{card.name}</h3>
      <p className="meta">
        {card.id} · {CATEGORY_LABELS[card.category]} · {card.colors.join('/')}
      </p>
      {stats.length > 0 && <p className="meta">{stats.join(' · ')}</p>}
      {card.subTypes && <p className="meta">{card.subTypes}</p>}
      {card.text && <div className="text" translate="no">{formatEffectText(card.text)}</div>}
    </aside>
  );
}

/**
 * Découpe le texte en capacités : une ligne par capacité, coupée avant un mot-clé entre crochets
 * placé en début de capacité (début de texte, après une fin de phrase « . » ou un texte de rappel
 * « ) »). Les crochets collés (« [DON!! x1] [When Attacking] ») restent ensemble, et ceux au milieu
 * d'une phrase (« gains [Rush] », « a card with a [Trigger] ») ne coupent pas.
 */
const ABILITY_KEYWORD =
  "On Play|When Attacking|Activate: ?Main|Main|Trigger|Counter|On K\\.O\\.|End of Your Turn|On Your Opponent's Attack|" +
  "Your Turn|Opponent's Turn|Once Per Turn|DON!! ?[x×] ?\\d+|On Block|Start of Your Turn|End of Your Opponent's Turn|" +
  'Rush(?::? Character)?|Blocker|Double Attack|Banish|Unblockable';
// Début de capacité : après une fin de phrase, un texte de rappel, ou un mot-clé seul
// (« [Rush] [Once Per Turn] … », mais pas « gains [Rush] »).
const ABILITY_START = new RegExp(
  `(?<=[.)]|^|(?<!gains )\\[(?:Rush|Blocker|Double Attack|Banish|Unblockable)\\])\\s*(?=\\[(?:${ABILITY_KEYWORD})\\])`,
  'gim',
);
const KEYWORD_TAG = new RegExp(`^\\[(?:${ABILITY_KEYWORD})\\]$`, 'i');

function splitAbilities(text: string): string[] {
  const cleaned = text.replace(/\s*This card has been officially errata'd\.?/gi, '');
  return cleaned
    .replace(ABILITY_START, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
}

function formatEffectText(text: string) {
  return splitAbilities(text).map((line, i) => (
    <p key={i} className="ability">
      {line.split(/(\[[^\]]+\])/).map((part, j) =>
        KEYWORD_TAG.test(part) ? <span key={j} className="kw">{part}</span> : part,
      )}
    </p>
  ));
}
