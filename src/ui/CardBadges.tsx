// Badges sur les cartes en jeu : mots-clés actifs ([Double Attack], [Blocker], [Rush], [Banish])
// et types d'effets de la carte ([When Attacking], [Activate: Main], [On K.O.], [Counter] / [Trigger]
// ne concernent pas une carte en jeu). Un mot-clé conditionnel (DON!!, effet passif) n'apparaît
// que lorsqu'il est actif.

import { getCard } from '../cards/cardData';
import type { CardInstance, CardStatus, GameState } from '../legacy-op/game/types';
import { hasKeyword, hasTiming, type Keyword } from '../legacy-op/rules/cardRules';
import { passiveImmune, type ImmunityKind } from '../legacy-op/rules/passives';

const S = { fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

/** Épée verticale, pointe en haut, décalée de dx. */
function Sword({ dx = 0 }: { dx?: number }) {
  return (
    <g transform={`translate(${dx} 0)`}>
      <path {...S} d="M12 2.5 L13.6 5 V15 H10.4 V5 Z" />
      <path {...S} d="M8 15.5 H16" />
      <path {...S} d="M12 16 V20" />
      <circle cx="12" cy="21" r="1" fill="currentColor" />
    </g>
  );
}

/** Tête de mort simplifiée. */
const ICONS_KO = (
  <>
    <path {...S} d="M5 11 C5 6.5 8 3.5 12 3.5 C16 3.5 19 6.5 19 11 C19 13.5 17.5 15 16 15.5 V19 H8 V15.5 C6.5 15 5 13.5 5 11 Z" />
    <circle cx="9.3" cy="10.5" r="1.7" fill="currentColor" />
    <circle cx="14.7" cy="10.5" r="1.7" fill="currentColor" />
    <path {...S} d="M10.5 19 V16.5 M13.5 19 V16.5" />
  </>
);

const ICONS: Record<string, JSX.Element> = {
  // Deux épées collées.
  'Double Attack': (
    <>
      <Sword dx={-3.5} />
      <Sword dx={3.5} />
    </>
  ),
  // Bouclier.
  Blocker: <path {...S} d="M12 2.5 L20 5.5 V11 C20 16 16.5 19.5 12 21.5 C7.5 19.5 4 16 4 11 V5.5 Z" />,
  // Éclair.
  Rush: <path {...S} fill="currentColor" d="M13.5 2 L5 13.5 H11 L10 22 L19 10 H13 Z" />,
  // Éclair évidé : [Rush] limité aux Personnages.
  'Rush: Character': <path {...S} d="M13.5 2 L5 13.5 H11 L10 22 L19 10 H13 Z" />,
  // Cible barrée : la carte touchée part en défausse sans Trigger.
  Banish: (
    <>
      <circle {...S} cx="12" cy="12" r="8.5" />
      <path {...S} d="M6 18 L18 6" />
    </>
  ),
  // Bouclier barré : l'attaque ne peut pas être bloquée.
  Unblockable: (
    <>
      <path {...S} d="M12 2.5 L20 5.5 V11 C20 16 16.5 19.5 12 21.5 C7.5 19.5 4 16 4 11 V5.5 Z" />
      <path {...S} strokeWidth={2.6} d="M3 21 L21 3" />
    </>
  ),
  // Une épée : effet « quand il attaque ».
  'When Attacking': <Sword />,
  // Main / doigt qui active : flèche dans un cercle.
  'Activate: Main': (
    <>
      <circle {...S} cx="12" cy="12" r="8.5" />
      <path fill="currentColor" d="M10 8 L16.5 12 L10 16 Z" />
    </>
  ),
  // Tête de mort simplifiée : effet « quand il est mis K.O. ».
  'On K.O.': (
    <>
      <path {...S} d="M5 11 C5 6.5 8 3.5 12 3.5 C16 3.5 19 6.5 19 11 C19 13.5 17.5 15 16 15.5 V19 H8 V15.5 C6.5 15 5 13.5 5 11 Z" />
      <circle cx="9.3" cy="10.5" r="1.7" fill="currentColor" />
      <circle cx="14.7" cy="10.5" r="1.7" fill="currentColor" />
      <path {...S} d="M10.5 19 V16.5 M13.5 19 V16.5" />
    </>
  ),
};

/** Croix rouge posée sur une icône : « ne peut pas … ». */
const CROSS = <path stroke="#ff4d4d" strokeWidth={3} strokeLinecap="round" d="M4 4 L20 20 M20 4 L4 20" />;

/** Statuts manuels (clic droit) : icône barrée d'une croix rouge. */
const STATUS_ICONS: Record<Exclude<CardStatus, 'unblockable'>, { icon: JSX.Element; label: string }> = {
  noAttack: { icon: <><Sword />{CROSS}</>, label: 'Statut : ne peut pas attaquer' },
  noBlock: {
    icon: (
      <>
        <path {...S} d="M12 2.5 L20 5.5 V11 C20 16 16.5 19.5 12 21.5 C7.5 19.5 4 16 4 11 V5.5 Z" />
        {CROSS}
      </>
    ),
    label: 'Statut : ne peut pas bloquer',
  },
  noKO: { icon: <>{ICONS_KO}{CROSS}</>, label: 'Statut : ne peut pas être K.O.' },
  noKOBattle: { icon: <>{ICONS_KO}{CROSS}</>, label: 'Statut : ne peut pas être K.O. en combat' },
  noKOEffect: { icon: <>{ICONS_KO}{CROSS}</>, label: 'Statut : ne peut pas être K.O. par un effet adverse' },
  noRefresh: {
    icon: (
      <>
        <path {...S} d="M19 12 A7 7 0 1 1 16.5 6.6" />
        <path fill="currentColor" d="M15 3 L20.5 6 L15.5 9.5 Z" />
        {CROSS}
      </>
    ),
    label: 'Statut : ne se redresse pas au prochain tour',
  },
  // Carte couchée (épuisée) barrée.
  attackTax: { icon: <><Sword />{CROSS}</>, label: 'Statut : doit défausser 2 cartes pour attaquer' },
  noRest: {
    icon: (
      <>
        <rect {...S} x="3" y="7" width="18" height="11" rx="1.5" />
        {CROSS}
      </>
    ),
    label: 'Statut : ne peut pas s’épuiser',
  },
  // Éclair barré : effets annulés.
  negated: {
    icon: (
      <>
        <path {...S} d="M13 2.5 L5.5 13 H11 L10 21.5 L18.5 10.5 H13 Z" />
        {CROSS}
      </>
    ),
    label: 'Statut : effets annulés',
  },
  // Épée et carte debout : peut attaquer les Personnages actifs.
  attackActive: {
    icon: (
      <>
        <Sword />
        <rect {...S} x="15" y="12" width="7" height="10" rx="1" />
      </>
    ),
    label: 'Statut : peut attaquer les Personnages actifs',
  },
};

/** Immunités passives (texte de la carte ou aura de son camp), affichées comme les statuts. */
const IMMUNITY_BADGES: { kind: ImmunityKind; status: Exclude<CardStatus, 'unblockable'>; label: string; icon?: JSX.Element }[] = [
  { kind: 'koBattle', status: 'noKOBattle', label: 'Effet permanent : ne peut pas être K.O. en combat (selon l’attaquant, voir la carte)' },
  { kind: 'removeEffect', status: 'noKOEffect', label: 'Effet permanent : ne peut pas quitter le terrain par un effet adverse', icon: <>{ICONS_KO}<path {...S} d="M2 21 H22" />{CROSS}</> },
  { kind: 'koEffect', status: 'noKOEffect', label: 'Effet permanent : ne peut pas être K.O. par un effet (voir la carte)' },
  { kind: 'restEffect', status: 'noRest', label: 'Effet permanent : ne peut pas être épuisé par un effet adverse' },
];

const LABELS: Record<string, string> = {
  'Double Attack': 'Double Attack : inflige 2 dégâts',
  Blocker: 'Blocker : peut devenir la cible d’une attaque',
  Rush: 'Rush : peut attaquer le tour où il est joué',
  'Rush: Character': 'Rush: Character : peut attaquer les Personnages le tour où il est joué',
  Banish: 'Banish : la Vie touchée part en défausse, sans Trigger',
  Unblockable: 'Imblocable : l’adversaire ne peut pas activer [Blocker] contre ses attaques',
  'When Attacking': 'Effet quand il attaque',
  'Activate: Main': 'Effet à activer pendant la phase principale',
  'On K.O.': 'Effet quand il est mis K.O.',
};

const KEYWORDS: readonly Keyword[] = ['Double Attack', 'Unblockable', 'Blocker', 'Rush', 'Rush: Character', 'Banish'];
const TIMINGS = ['When Attacking', 'Activate: Main', 'On K.O.'] as const;

export function CardBadges({ state, card }: { state: GameState; card: CardInstance }) {
  const data = getCard(card.cardId);
  if (!data) return null;
  const keywords = KEYWORDS.filter((k) => hasKeyword(state, card, k));
  const effects = TIMINGS.filter((t) => hasTiming(data, t));
  const statuses = (card.statuses ?? []).filter((s): s is Exclude<CardStatus, 'unblockable'> => s !== 'unblockable');
  // Immunités passives actives, vues comme un effet adverse ; « retrait » couvre déjà le K.O. par effet.
  const by = card.owner === 'p1' ? 'p2' : 'p1';
  const immunities = IMMUNITY_BADGES.filter((b) => !statuses.includes(b.status) && passiveImmune(state, card, b.kind, { by, display: true }));
  const shown = immunities.filter((b, _, all) => !(b.kind === 'koEffect' && all.some((o) => o.kind === 'removeEffect')));
  const gained = [...new Set(card.gainedAttributes?.map((a) => a.attribute))];
  if (keywords.length + effects.length + statuses.length + shown.length + gained.length === 0) return null;
  return (
    <span className="card-badges">
      {gained.map((a) => (
        <span key={a} className="card-badge attribute" title={`Attribut gagné : ${a}`}>
          {a === 'Slash' ? (
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <Sword />
            </svg>
          ) : (
            <b translate="no">{a.charAt(0)}</b>
          )}
        </span>
      ))}
      {shown.map((b) => (
        <span key={b.kind} className="card-badge status" title={b.label}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            {b.icon ?? STATUS_ICONS[b.status].icon}
          </svg>
        </span>
      ))}
      {statuses.map((s) => (
        <span key={s} className="card-badge status" title={STATUS_ICONS[s].label}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            {STATUS_ICONS[s].icon}
          </svg>
        </span>
      ))}
      {keywords.map((k) => (
        <span key={k} className={`card-badge kw-${k.replace(/\W+/g, '-').toLowerCase()}`} title={LABELS[k]}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            {ICONS[k]}
          </svg>
        </span>
      ))}
      {effects.map((t) => (
        <span key={t} className="card-badge effect" title={LABELS[t]}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            {ICONS[t]}
          </svg>
        </span>
      ))}
    </span>
  );
}
