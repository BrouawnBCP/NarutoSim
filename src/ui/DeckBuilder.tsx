// Éditeur de deck, organisé comme celui des simulateurs en ligne (Duelingbook) :
//
//   ┌──────────────┬──────────────────────────────────┬───────────────────┐
//   │ Aperçu de la │  DECK : Leader, DON!!, sleeves + │ Nom · Filtres     │
//   │ carte + texte│  une case par exemplaire (10 × 5)│ couleurs · Contre │
//   ├──────────────┤                                  │ ◀ 1 / 12 ▶        │
//   │ Deck, Gérer  ├──────────────────────────────────┤ résultats         │
//   │              │  total · stats · courbe · avis   │                   │
//   └──────────────┴──────────────────────────────────┴───────────────────┘
//
// Clic sur une carte de la recherche : l'ajouter (un Leader devient le Leader du deck).
// Clic (ou clic droit) sur une carte du deck : la retirer. Glisser-déposer possible aussi.

import { LangSwitch } from './LangSwitch';
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent, type ReactNode } from 'react';
import {
  cardImageUrl,
  discoverExtraArts,
  getCard,
  isArtUsable,
  getCardsWhere,
  getDonArt,
  preferredDonArt,
  setPreferredDonArt,
  type CardCategory,
  type CardData,
} from '../cards/cardData';
import { importCustomSleeve, isCustomSleeve, knownSleeve, preferredSleeve, setPreferredSleeve, sleeveBackground, sleeveName, SLEEVES } from './sleeves';
import { COLOR_LABELS } from './colorLabels';
import { DonArtPicker } from './DonArtPicker';
import { DeckTest } from './DeckTest';
import { DeckAnalysis } from './DeckAnalysis';
import { copyText } from './clipboard';
import { tr } from '../i18n';
import { deckShareUrl } from '../cards/deckLink';
import { HAND_SIZE } from '../cards/deckOdds';
import { useAsk } from './ConfirmDialog';
import { useLeaveGuard } from './pageHistory';
import { ContextMenu, type MenuItem, type MenuRequest } from './ContextMenu';
import { CardSheet } from './CardSheet';
import { isTouchDevice, startLongPress, usePhoneLayout } from './device';
import {
  compareCards,
  countCards,
  DECK_SIZE,
  deckToText,
  deckWarnings,
  fitsLeaderRules,
  FORMAT_LABELS,
  maxCopies,
  parseDeckList,
} from '../cards/deckList';
import { deckSize, emptyDeck, getDeckStore, newDeckId, type SavedDeck } from '../cards/deckStore';
import { CardPreview } from './CardPreview';
import egmanLogo from '../assets/egman-events.png';
import { cardIllegality, FORMAT_NAMES, preferredFormat, setPreferredFormat, type GameFormat } from '../cards/formats';

const COLORS = ['Red', 'Green', 'Blue', 'Purple', 'Black', 'Yellow'] as const;
const CATEGORY_LABELS: Record<CardCategory, string> = {
  leader: 'Leader',
  character: 'Personnage',
  event: 'Événement',
  stage: 'Terrain',
};
type Order = 'code' | 'name' | 'cost' | 'power';
const ORDER_LABELS: Record<Order, string> = { code: 'Code', name: 'Nom', cost: 'Coût', power: 'Puissance' };

/** Résultats par page de recherche (4 colonnes × 4 rangées). */
const PAGE_SIZE = 16;

/** Images déjà demandées au serveur (préchargement des pages voisines). */
const prefetched = new Set<string>();
function prefetchImage(url: string): void {
  if (prefetched.has(url)) return;
  prefetched.add(url);
  const img = new Image();
  img.decoding = 'async';
  img.src = url;
}
/** Glisser-déposer : type de donnée transportée. */
const DRAG_FROM_SEARCH = 'application/x-opsimu-search';
const DRAG_FROM_DECK = 'application/x-opsimu-deck';

interface Filters {
  name: string;
  text: string;
  subType: string;
  category: CardCategory | '';
  color: string;
  costMin: string;
  costMax: string;
  powerMin: string;
  powerMax: string;
  /** Valeurs de Contre cochées (vide = toutes). */
  counter: number[];
  set: string;
  order: Order;
  leaderColors: boolean;
}

const COUNTER_OPTIONS = [
  { value: 0, label: '0', title: 'Sans Contre' },
  { value: 1000, label: '+1000', title: 'Contre +1000' },
  { value: 2000, label: '+2000', title: 'Contre +2000' },
];

const NO_FILTERS: Filters = {
  name: '',
  text: '',
  subType: '',
  category: '',
  color: '',
  costMin: '',
  costMax: '',
  powerMin: '',
  powerMax: '',
  counter: [],
  set: '',
  order: 'code',
  leaderColors: true,
};

function setOf(id: string): string {
  return id.split('-')[0];
}

function inRange(value: number | undefined, min: string, max: string): boolean {
  if (min === '' && max === '') return true;
  if (value === undefined) return false;
  return (min === '' || value >= Number(min)) && (max === '' || value <= Number(max));
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Referme un menu ou un volet au clic en dehors de son conteneur, ou avec Échap. */
function useDismiss(open: boolean, setOpen: (open: boolean) => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('pointerdown', onPointer, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onPointer, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, setOpen]);
  return ref;
}

export function DeckBuilder({
  onBack,
  storage,
  example,
  nav,
}: {
  onBack: () => void;
  /** Menu du site, au-dessus de l'éditeur (absent pendant une visite guidée). */
  nav?: ReactNode;
  /** Où sont enregistrés les decks. */
  storage: string;
  /** Deck montré à la place des decks enregistrés (tutoriel). */
  example?: SavedDeck;
}) {
  const allCards = useMemo(() => getCardsWhere(() => true), []);
  const sets = useMemo(() => [...new Set(allCards.map((c) => setOf(c.id)))].sort(), [allCards]);

  const [saved, setSaved] = useState<SavedDeck[]>([]);
  const [deck, setDeck] = useState<SavedDeck>(() => example ?? emptyDeck());
  const [dirty, setDirty] = useState(false);
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  /** Format de tournoi : cartes proposées et vérification du deck. */
  const [format, setFormat] = useState<GameFormat>(preferredFormat);
  const [page, setPage] = useState(0);
  const [hovered, setHovered] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [testOpen, setTestOpen] = useState(false);
  const [dropTarget, setDropTarget] = useState<'deck' | 'search' | null>(null);
  /** Tri à la souris : carte survolée et côté où la carte glissée sera posée. */
  const [reorderHint, setReorderHint] = useState<{ code: string; after: boolean } | null>(null);
  const [sleevePickerOpen, setSleevePickerOpen] = useState(false);
  /** Illustration DON!! par défaut (préférence du navigateur, partagée avec la table). */
  const [donArtId, setDonArtId] = useState(preferredDonArt);
  const [donPickerOpen, setDonPickerOpen] = useState(false);
  /** Menu du clic droit (ajouter / retirer / illustration). */
  const [menu, setMenu] = useState<MenuRequest | null>(null);
  /** Écran tactile : carte montrée en grand après un appui long, à côté de ses options. */
  const [peek, setPeek] = useState<string | null>(null);
  const closeMenu = useCallback(() => {
    setMenu(null);
    setPeek(null);
  }, []);
  const phone = usePhoneLayout();
  const touch = isTouchDevice();
  const donArt = getDonArt(donArtId);
  /** Menu « Gérer » et volet « Filtres » : fermés au clic ailleurs ou avec Échap. */
  const [manageOpen, setManageOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const manageRef = useDismiss(manageOpen, setManageOpen);
  const filtersRef = useDismiss(filtersOpen, setFiltersOpen);

  useEffect(() => {
    if (example) return;
    getDeckStore()
      .list()
      .then((list) => {
        setSaved(list);
        if (list[0]) setDeck(list[0]);
      })
      .catch((err: unknown) => setNotice(errorText(err)));
  }, [example]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 3000);
    return () => clearTimeout(t);
  }, [notice]);

  const leaderData = getCard(deck.leader);
  const total = deckSize(deck);
  const warnings = deck.leader ? deckWarnings(deck.leader, deck.cards, format) : ['Choisis un Leader dans la recherche.'];
  const isSaved = saved.some((d) => d.id === deck.id);

  // ---------- Recherche ----------

  const results = useMemo(() => {
    const name = filters.name.trim().toLowerCase();
    const text = filters.text.trim().toLowerCase();
    const subType = filters.subType.trim().toLowerCase();
    const list = allCards.filter((c) => {
      if (name && !`${c.name} ${c.id}`.toLowerCase().includes(name)) return false;
      if (text && !c.text.toLowerCase().includes(text)) return false;
      if (subType && !c.subTypes.toLowerCase().includes(subType)) return false;
      if (filters.category && c.category !== filters.category) return false;
      if (filters.color && !c.colors.includes(filters.color)) return false;
      if (!inRange(c.cost, filters.costMin, filters.costMax)) return false;
      if (!inRange(c.power, filters.powerMin, filters.powerMax)) return false;
      if (filters.counter.length && !filters.counter.includes(c.counter ?? 0)) return false;
      if (filters.set && setOf(c.id) !== filters.set) return false;
      if (cardIllegality(c.id, format)) return false;
      // Couleurs du Leader : sans Leader, on ne propose que des Leaders ; une fois le Leader
      // choisi, seulement les cartes (hors Leaders) qui partagent une de ses couleurs.
      // Pour changer de Leader : le retirer (clic sur lui) ou décocher la case.
      if (filters.leaderColors) {
        if (!leaderData) return c.category === 'leader';
        if (c.category === 'leader') return false;
        if (!c.colors.some((col) => leaderData.colors.includes(col))) return false;
        // Règles écrites sur le Leader (« you can only include {Alabasta} type cards »…).
        if (!fitsLeaderRules(leaderData, c)) return false;
      }
      return true;
    });
    const by: Record<Order, (a: CardData, b: CardData) => number> = {
      code: (a, b) => a.id.localeCompare(b.id),
      name: (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
      cost: (a, b) => (a.cost ?? 99) - (b.cost ?? 99) || a.id.localeCompare(b.id),
      power: (a, b) => (b.power ?? -1) - (a.power ?? -1) || a.id.localeCompare(b.id),
    };
    return list.sort(by[filters.order]);
  }, [allCards, filters, leaderData, format]);

  // Nouveau Leader (ou plus de Leader) : la liste change complètement, revenir à la première page.
  useEffect(() => setPage(0), [deck.leader]);

  const pageCount = Math.max(1, Math.ceil(results.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount - 1);
  const pageCards = results.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);

  // Pages voisines préchargées en arrière-plan : changer de page affiche les cartes tout de suite.
  useEffect(() => {
    const timer = setTimeout(() => {
      const near = [
        ...results.slice((currentPage + 1) * PAGE_SIZE, (currentPage + 2) * PAGE_SIZE),
        ...(currentPage > 0 ? results.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE) : []),
      ];
      for (const c of near) prefetchImage(cardImageUrl(c));
    }, 300);
    return () => clearTimeout(timer);
  }, [results, currentPage]);

  const setFilter = <K extends keyof Filters>(key: K, value: Filters[K]) => {
    setFilters((f) => ({ ...f, [key]: value }));
    setPage(0);
  };

  // ---------- Modifications du deck ----------

  const update = (next: Partial<SavedDeck>) => {
    setDeck((d) => ({ ...d, ...next }));
    setDirty(true);
  };

  const add = (card: CardData) => {
    if (card.category === 'leader') {
      update({ leader: card.id });
      return;
    }
    const n = deck.cards[card.id] ?? 0;
    if (deckSize(deck) >= DECK_SIZE) {
      setNotice(`Le deck contient déjà ${DECK_SIZE} cartes : retires-en une avant d'en ajouter.`);
      return;
    }
    if (n >= maxCopies(card.id)) {
      setNotice(`Maximum ${maxCopies(card.id)} exemplaires de ${card.id}.`);
      return;
    }
    update({ cards: { ...deck.cards, [card.id]: n + 1 } });
  };

  const removeOne = (code: string) => {
    if (code === deck.leader) {
      update({ leader: '' });
      return;
    }
    const n = deck.cards[code] ?? 0;
    if (!n) return;
    const cards = { ...deck.cards };
    if (n === 1) delete cards[code];
    else cards[code] = n - 1;
    update({ cards });
  };

  /** Choisit l'illustration d'une carte du deck (la même pour tous ses exemplaires). */
  const setArt = (code: string, imageId: string) => {
    const arts = { ...(deck.arts ?? {}) };
    if (imageId === getCard(code)?.imageId) delete arts[code];
    else arts[code] = imageId;
    update({ arts });
  };

  /**
   * Clic droit sur une carte (deck, Leader ou recherche) : ajouter / retirer, et choix de
   * l'illustration. Le menu s'ouvre tout de suite, puis se complète si d'autres versions de la
   * carte (Winner, Tournament Pack…) sont trouvées chez Limitless.
   */
  const openCardMenu = (code: string, x: number, y: number) => {
    const menuReq = buildCardMenu(code, x, y);
    if (!menuReq) return;
    setMenu(menuReq);
    void discoverExtraArts(code).then(() => {
      // Menu toujours ouvert sur cette carte : on le reconstruit avec les versions vérifiées.
      setMenu((m) => (m && m.title === menuReq.title ? buildCardMenu(code, m.x, m.y) : m));
    });
  };

  /** Ouverture des options d'une carte : clic droit à la souris, appui long au doigt. */
  const cardGestures = (code: string) => ({
    onContextMenu: (e: { preventDefault: () => void; clientX: number; clientY: number }) => {
      e.preventDefault();
      if (!touch) openCardMenu(code, e.clientX, e.clientY);
    },
    onPointerDown: (e: Parameters<typeof startLongPress>[0]) =>
      startLongPress(e, (x, y) => {
        setPeek(code);
        openCardMenu(code, x, y);
      }),
  });

  const buildCardMenu =(code: string, x: number, y: number): MenuRequest | null => {
    const card = getCard(code);
    if (!card) return null;
    const isLeader = code === deck.leader;
    const count = deck.cards[code] ?? 0;
    const inDeck = isLeader || count > 0;
    const items: MenuItem[] = [];
    if (card.category === 'leader') {
      items.push(
        isLeader
          ? { label: 'Retirer le Leader', onSelect: () => removeOne(code) }
          : { label: 'Choisir comme Leader', onSelect: () => add(card) },
      );
    } else {
      if (count < maxCopies(code) && deckSize(deck) < DECK_SIZE) items.push({ label: count ? `Ajouter un exemplaire (${count} → ${count + 1})` : 'Ajouter au deck', onSelect: () => add(card) });
      if (count > 0) items.push({ label: `Retirer un exemplaire (${count} → ${count - 1})`, onSelect: () => removeOne(code) });
    }
    // Seules les illustrations dont l'image est confirmée sont proposées (pas d'image cassée).
    const usable = card.arts?.filter((a) => isArtUsable(card, a)) ?? [];
    if (usable.length > 1 && inDeck) {
      const current = deck.arts?.[code] ?? card.imageId;
      // Plusieurs illustrations peuvent porter le même nom (deux « Alternative ») : on les numérote.
      const seen = new Map<string, number>();
      usable.forEach((art, i) => {
        const n = (seen.get(art.label) ?? 0) + 1;
        seen.set(art.label, n);
        items.push({
          label: `${art.imageId === current ? '✓' : '○'} ${art.label}${n > 1 ? ` ${n}` : ''}`,
          separator: i === 0,
          onSelect: () => setArt(code, art.imageId),
        });
      });
    } else if (usable.length > 1) {
      items.push({ label: `${usable.length} illustrations : ajoute la carte pour choisir`, separator: true, onSelect: () => add(card) });
    }
    return { x, y, title: `${card.name} (${code})`, items };
  };

  const { ask, dialog: question } = useAsk();

  const confirmDiscard = async () =>
    !dirty ||
    (await ask({
      title: 'Modifications non enregistrées',
      message: 'Le deck en cours a des modifications non enregistrées. Les abandonner ?',
      confirmLabel: 'Les abandonner',
    })) !== null;
  // Menu du site et « Retour » du navigateur : même question que « Quitter ».
  useLeaveGuard(dirty && !example && !!nav, confirmDiscard);

  const open = async (id: string) => {
    if (!(await confirmDiscard())) return;
    setDeck(saved.find((d) => d.id === id) ?? emptyDeck());
    setDirty(false);
  };

  const persist = async (toSave: SavedDeck, message: string) => {
    try {
      const result = await getDeckStore().save(toSave);
      setDeck(result);
      setSaved(await getDeckStore().list());
      setDirty(false);
      setNotice(message);
    } catch (err) {
      setNotice(errorText(err));
    }
  };

  const save = () => persist({ ...deck, name: deck.name.trim() || leaderData?.name || 'Sans nom' }, 'Deck enregistré.');

  /** Enregistre une copie sous un autre nom (le deck d'origine ne change pas). */
  const saveAs = async () => {
    const answer = await ask({ title: 'Nom de la copie', input: `${deck.name} (${tr('copie')})`, confirmLabel: 'Enregistrer', danger: false });
    const name = answer?.trim();
    if (name) persist({ ...deck, id: newDeckId(), name }, `Copie « ${name} » enregistrée.`);
  };

  const rename = async () => {
    const name = (await ask({ title: 'Nouveau nom du deck', input: deck.name, confirmLabel: 'Renommer', danger: false }))?.trim();
    if (!name || name === deck.name) return;
    if (isSaved) persist({ ...deck, name }, 'Deck renommé.');
    else update({ name });
  };

  const newDeck = async () => {
    if (!(await confirmDiscard())) return;
    setDeck(emptyDeck());
    setDirty(false);
  };

  const clear = async () => {
    if (total === 0 && !deck.leader) return;
    const answer = await ask({ title: 'Vider le deck', message: 'Retirer toutes les cartes et le Leader de ce deck ?', confirmLabel: 'Vider' });
    if (answer !== null) update({ leader: '', cards: {}, arts: {} });
  };

  const remove = async () => {
    if (!isSaved) {
      setDeck(emptyDeck());
      setDirty(false);
      return;
    }
    const answer = await ask({ title: 'Supprimer le deck', message: `Supprimer définitivement le deck « ${deck.name} » ?`, confirmLabel: 'Supprimer' });
    if (answer === null) return;
    try {
      await getDeckStore().remove(deck.id);
      const list = await getDeckStore().list();
      setSaved(list);
      setDeck(list[0] ?? emptyDeck());
      setDirty(false);
      setNotice('Deck supprimé.');
    } catch (err) {
      setNotice(errorText(err));
    }
  };

  // ---------- Import / export ----------

  const exportText = deckToText(deck.leader, deck.cards);
  const fileName = `${deck.name.replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || 'deck'}.txt`;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(exportText);
      setNotice('Liste copiée dans le presse-papiers.');
    } catch {
      setNotice('Copie impossible : utilise « Télécharger ».');
    }
  };

  /** Lien public vers le deck tel qu'il est à l'écran, même non enregistré (cards/deckLink.ts). */
  const share = async () => {
    if (await copyText(deckShareUrl(deck))) {
      setNotice(
        isCustomSleeve(deck.sleeve)
          ? 'Lien copié (sans ton image de sleeves).'
          : 'Lien copié : il ouvre ce deck, même sans compte.',
      );
    }
  };

  const download = () => {
    const url = URL.createObjectURL(new Blob([exportText + '\n'], { type: 'text/plain;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
  };

  const importDeck = async (text: string, name: string) => {
    const parsed = parseDeckList(text);
    if (parsed.errors.length) return parsed.errors;
    if (!(await confirmDiscard())) return [];
    setDeck({ ...emptyDeck(name), leader: parsed.leader, cards: countCards(parsed.deck) });
    setDirty(true);
    setImportOpen(false);
    setNotice('Liste importée : pense à enregistrer le deck.');
    return [];
  };

  // ---------- Glisser-déposer ----------

  const onDragOver = (zone: 'deck' | 'search', accepted: string) => (e: DragEvent) => {
    if (!e.dataTransfer.types.includes(accepted)) return;
    e.preventDefault();
    if (dropTarget !== zone) setDropTarget(zone);
  };

  const onDropDeck = (e: DragEvent) => {
    e.preventDefault();
    setDropTarget(null);
    const card = getCard(e.dataTransfer.getData(DRAG_FROM_SEARCH));
    if (card) add(card);
  };

  const onDropSearch = (e: DragEvent) => {
    e.preventDefault();
    setDropTarget(null);
    const code = e.dataTransfer.getData(DRAG_FROM_DECK);
    if (code) removeOne(code);
  };

  // ---------- Affichage ----------

  // Ordre choisi à la souris (sinon tri automatique) ; les cartes ajoutées depuis vont à la fin.
  const autoCodes = Object.keys(deck.cards).sort(compareCards);
  const codes = deck.order?.length
    ? [...deck.order.filter((c) => deck.cards[c]), ...autoCodes.filter((c) => !deck.order!.includes(c))]
    : autoCodes;
  /** Déplace un code avant / après un autre dans l'ordre du deck. */
  const moveCode = (code: string, target: string, after: boolean) => {
    if (code === target || !deck.cards[code] || !deck.cards[target]) return;
    const list = codes.filter((c) => c !== code);
    list.splice(list.indexOf(target) + (after ? 1 : 0), 0, code);
    update({ order: list });
  };
  const reorderOver = (code: string) => (e: DragEvent) => {
    if (deck.locked || !e.dataTransfer.types.includes(DRAG_FROM_DECK)) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    const after = e.clientX > rect.left + rect.width / 2;
    if (reorderHint?.code !== code || reorderHint.after !== after) setReorderHint({ code, after });
  };
  const reorderDrop = (code: string) => (e: DragEvent) => {
    const moved = e.dataTransfer.getData(DRAG_FROM_DECK);
    if (deck.locked || !moved) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    moveCode(moved, code, e.clientX > rect.left + rect.width / 2);
    setReorderHint(null);
    setDropTarget(null);
  };
  /** Une case par exemplaire, comme des cartes posées sur la table. */
  // Téléphone : une seule vignette par carte, avec son nombre d'exemplaires (50 cases n'y tiennent pas).
  const copies = codes.flatMap((code) => Array.from({ length: phone ? 1 : deck.cards[code] }, (_, i) => ({ code, key: `${code}#${i}` })));
  const emptySlots = phone ? 0 : Math.max(0, DECK_SIZE - copies.length);

  const hover = (code: string | null) => () => setHovered(code);
  const previewId = hovered ?? (deck.leader || null);
  const sleeve = knownSleeve(deck.sleeve ?? preferredSleeve());
  const canReorder = !!deck.order?.length && !deck.locked;
  /** Filtres actifs rangés dans le volet « Filtres » (pour ne pas les oublier). */
  const hiddenFilters = [
    filters.category,
    filters.text,
    filters.subType,
    filters.set,
    filters.costMin || filters.costMax,
    filters.powerMin || filters.powerMax,
  ].filter(Boolean).length;
  /** Option du menu « Gérer » : ferme le menu puis agit. */
  const manage = (action: () => void) => () => {
    setManageOpen(false);
    action();
  };

  /** Contre, tri, format : sous la recherche sur PC, dans le volet « Filtres » sur téléphone. */
  const extraFilters = (
    <>
      <div className="ed-row ed-toggles" role="group" aria-label="Contre">
        <span className="ed-muted">Contre</span>
        {COUNTER_OPTIONS.map(({ value, label, title }) => {
          const on = filters.counter.includes(value);
          return (
            <button
              key={value}
              className={on ? 'on' : undefined}
              aria-pressed={on}
              title={title}
              onClick={() => setFilter('counter', on ? filters.counter.filter((v) => v !== value) : [...filters.counter, value])}
            >
              {label}
            </button>
          );
        })}
      </div>
      <div className="ed-row ed-even">
        <select value={filters.order} onChange={(e) => setFilter('order', e.target.value as Order)} aria-label="Ordre">
          {(Object.keys(ORDER_LABELS) as Order[]).map((o) => (
            <option key={o} value={o}>
              Tri : {ORDER_LABELS[o]}
            </option>
          ))}
        </select>
        <select
          value={format}
          onChange={(e) => {
            const f = e.target.value as GameFormat;
            setPreferredFormat(f);
            setFormat(f);
            setPage(0);
          }}
          aria-label="Format"
          title="Format : masque les cartes interdites ou hors rotation, et vérifie le deck"
        >
          {(Object.keys(FORMAT_NAMES) as GameFormat[]).map((f) => (
            <option key={f} value={f}>
              {FORMAT_NAMES[f]}
            </option>
          ))}
        </select>
      </div>
      <div className="ed-row">
        <label className="ed-grow ed-checkbox">
          <input
            type="checkbox"
            checked={filters.leaderColors}
            onChange={(e) => setFilter('leaderColors', e.target.checked)}
            title={leaderData ? 'Seulement les cartes des couleurs du Leader' : 'Seulement les Leaders, tant qu’aucun n’est choisi'}
          />
          Couleurs du Leader
        </label>
        <button
          className="ed-ghost"
          onClick={() => {
            setFilters({ ...NO_FILTERS, leaderColors: filters.leaderColors, order: filters.order });
            setPage(0);
          }}
        >
          Effacer
        </button>
      </div>
    </>
  );

  return (
    <div className={nav ? 'builder with-nav' : 'builder'}>
      {nav}
      {/* ----- Colonne gauche : aperçu et gestion du deck ----- */}
      <aside className="ed-block ed-side">
        <CardPreview cardId={previewId} imageId={previewId ? deck.arts?.[previewId] : undefined} />

        <select value={isSaved ? deck.id : ''} onChange={(e) => (e.target.value ? open(e.target.value) : newDeck())} aria-label="Decks enregistrés">
          <option value="">{isSaved ? '— Nouveau deck —' : `${deck.name} (non enregistré)`}</option>
          {saved.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name} — {deckSize(d)} cartes
            </option>
          ))}
        </select>
        {/* Téléphone : total et main test montent dans la barre, le deck garde toute la hauteur. */}
        {phone && (
          <>
            <strong className="ed-count">{total} / {DECK_SIZE} cartes</strong>
            <button
              className="ed-test"
              onClick={() => setTestOpen(true)}
              disabled={total < HAND_SIZE}
              title={total < HAND_SIZE ? `Ajoute au moins ${HAND_SIZE} cartes pour tester le deck` : 'Tirer des mains de départ et voir les probabilités'}
            >
              Main test
            </button>
          </>
        )}
        <div className="ed-row ed-even">
          <button className="ed-gold" onClick={save} disabled={!dirty && isSaved}>
            Enregistrer{dirty ? ' *' : ''}
          </button>
          <div className="ed-manage" ref={manageRef}>
            <button onClick={() => setManageOpen((o) => !o)} aria-expanded={manageOpen} aria-haspopup="menu">
              Gérer {manageOpen ? '▾' : '▴'}
            </button>
            {manageOpen && (
              <div className="ed-pop ed-menu" role="menu">
                <button role="menuitem" onClick={manage(newDeck)}>Nouveau deck</button>
                <button role="menuitem" onClick={manage(rename)}>Renommer</button>
                <button role="menuitem" onClick={manage(saveAs)}>Enregistrer sous…</button>
                <hr />
                <button role="menuitem" onClick={manage(() => setImportOpen(true))}>Importer une liste…</button>
                <button role="menuitem" onClick={manage(() => void copy())} disabled={!exportText}>Copier la liste</button>
                <button role="menuitem" onClick={manage(download)} disabled={!exportText}>Télécharger .txt</button>
                <button role="menuitem" onClick={manage(() => void share())} disabled={!deck.leader}>Copier le lien de partage</button>
                <hr />
                <button role="menuitem" className="ed-danger" onClick={manage(clear)}>Vider le deck</button>
                <button role="menuitem" className="ed-danger" onClick={manage(() => void remove())}>Supprimer le deck</button>
              </div>
            )}
          </div>
        </div>
        <div className="ed-row ed-even">
          <button onClick={() => setImportOpen(true)}>Importer</button>
          <button onClick={copy} disabled={!exportText}>Copier</button>
          <button className="ed-ghost" onClick={onBack}>Quitter</button>
        </div>
        <div className="ed-foot">
          <p className="ed-storage">Decks enregistrés {storage}.</p>
          {!nav && <LangSwitch />}
        </div>
        {notice && (
          <p className="ed-notice" role="status">
            {notice}
          </p>
        )}
      </aside>

      {/* ----- Centre : deck, puis analyse ----- */}
      <main className="ed-center">
        <section
          className={`ed-block ed-deck${dropTarget === 'deck' ? ' drop-over' : ''}`}
          aria-label={`Deck : ${deck.name}`}
          onDragOver={onDragOver('deck', DRAG_FROM_SEARCH)}
          onDragLeave={() => setDropTarget(null)}
          onDrop={onDropDeck}
        >
          <header className="ed-deck-head">
            <h2>{deck.name}</h2>
            {dirty && <em>modifié</em>}
            <span className="ed-tools">
              <button
                className="ed-gold"
                onClick={() => setTestOpen(true)}
                disabled={total < HAND_SIZE}
                title={total < HAND_SIZE ? `Ajoute au moins ${HAND_SIZE} cartes pour tester le deck` : 'Tirer des mains de départ et voir les probabilités'}
              >
                Main test
              </button>
              <button
                onClick={() => void share()}
                disabled={!deck.leader}
                title={deck.leader ? 'Copier un lien public vers ce deck' : 'Choisis un Leader pour partager le deck'}
              >
                🔗 Partager
              </button>
              <button className="ed-ghost" onClick={() => update({ order: undefined })} disabled={!canReorder} title="Revenir au tri automatique (type, coût, code)">
                Tri auto
              </button>
              <button
                className={deck.locked ? 'on' : undefined}
                onClick={() => update({ locked: !deck.locked })}
                aria-pressed={!!deck.locked}
                title={deck.locked ? 'Ordre verrouillé — clic : déverrouiller' : 'Ordre libre (glisser les cartes) — clic : verrouiller'}
              >
                {deck.locked ? '🔒 Verrouillé' : '🔓 Ordre libre'}
              </button>
            </span>
          </header>
          <div className="ed-deck-body">
            {/* Le Leader a sa propre colonne, avec l'illustration DON!! et les sleeves. */}
            <div className="ed-leader-col">
              {leaderData ? (
                <button
                  className="ed-card ed-leader"
                  draggable={!touch}
                  onDragStart={(e) => e.dataTransfer.setData(DRAG_FROM_DECK, leaderData.id)}
                  onClick={() => removeOne(leaderData.id)}
                  {...cardGestures(leaderData.id)}
                  onMouseEnter={hover(leaderData.id)}
                  onMouseLeave={hover(null)}
                  title={`Leader : ${leaderData.name} (${leaderData.id}) — clic : retirer`}
                >
                  <img src={cardImageUrl(leaderData, deck.arts?.[leaderData.id])} alt={`Leader : ${leaderData.name} (${leaderData.id})`} draggable={false} />
                </button>
              ) : (
                <span className="ed-card ed-leader empty" title="Clique sur un Leader dans la recherche">
                  ?
                </span>
              )}
              <p>
                {leaderData ? (
                  <>
                    <strong>{leaderData.name}</strong>
                    {leaderData.colors.map((c) => COLOR_LABELS[c] ?? c).join(' / ')} · Vie {leaderData.life ?? '?'}
                  </>
                ) : (
                  'Choisis un Leader dans la recherche.'
                )}
              </p>

              {/* Illustration DON!! par défaut : reprise automatiquement à la table. */}
              {donArt && (
                <>
                  <button className="ed-card ed-small" onClick={() => setDonPickerOpen(true)} title={`DON!! : ${donArt.name} — clic : changer d'illustration`}>
                    <img src={donArt.imageUrl} alt={`DON!! ${donArt.name}`} loading="lazy" draggable={false} />
                  </button>
                  {/* Téléphone : toucher l'image suffit, la place va aux deux vignettes. */}
                  {!phone && (
                    <p>
                      {donArt.name}
                      <button onClick={() => setDonPickerOpen(true)} aria-label="Changer l'image DON!!">
                        Changer
                      </button>
                    </p>
                  )}
                </>
              )}

              {/* Sleeves : dos des cartes de ce deck, vus aussi par l'adversaire. */}
              <button
                className="ed-card ed-small ed-sleeve"
                style={{ background: sleeveBackground(sleeve) }}
                onClick={() => setSleevePickerOpen(true)}
                title="Sleeves (dos des cartes) — clic : changer"
                aria-label="Changer les sleeves"
              />
              {!phone && (
                <p>
                  {sleeveName(sleeve)}
                  <button onClick={() => setSleevePickerOpen(true)} aria-label="Changer les sleeves">
                    Changer
                  </button>
                </p>
              )}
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
                {copies.map(({ code, key }, i) => {
                  const c = getCard(code);
                  // Repère d'insertion : avant le premier exemplaire, ou après le dernier.
                  const first = i === 0 || copies[i - 1].code !== code;
                  const last = i === copies.length - 1 || copies[i + 1].code !== code;
                  const hint = reorderHint?.code === code ? (reorderHint.after ? (last ? ' reorder-after' : '') : first ? ' reorder-before' : '') : '';
                  return (
                    <button
                      key={key}
                      className={`ed-card ed-slot${deck.locked ? '' : ' movable'}${hint}`}
                      draggable={!touch}
                      onDragStart={(e) => e.dataTransfer.setData(DRAG_FROM_DECK, code)}
                      onDragEnd={() => setReorderHint(null)}
                      onDragOver={reorderOver(code)}
                      onDragLeave={() => setReorderHint(null)}
                      onDrop={reorderDrop(code)}
                      onClick={() => removeOne(code)}
                      {...cardGestures(code)}
                      onMouseEnter={hover(code)}
                      onMouseLeave={hover(null)}
                      title={`${c?.name ?? code} (${code}) — clic : retirer${deck.locked ? '' : ' · glisser : déplacer'}`}
                    >
                      {c && <img src={cardImageUrl(c, deck.arts?.[code])} alt={`${c.name} (${code})`} loading="lazy" draggable={false} />}
                      {phone && <span className="ed-badge">×{deck.cards[code]}</span>}
                    </button>
                  );
                })}
                {Array.from({ length: emptySlots }, (_, i) => (
                  <span key={`empty-${i}`} className="ed-card ed-slot empty" aria-hidden="true" />
                ))}
              </div>
            </div>
          </div>
        </section>

        <DeckAnalysis cards={deck.cards} warnings={warnings} />
      </main>

      {/* ----- Colonne droite : recherche ----- */}
      <aside
        className={`ed-block ed-search${dropTarget === 'search' ? ' drop-over' : ''}`}
        aria-label="Recherche de cartes"
        onDragOver={onDragOver('search', DRAG_FROM_DECK)}
        onDragLeave={() => setDropTarget(null)}
        onDrop={onDropSearch}
      >
        <div className="ed-row" ref={filtersRef}>
          <input
            className="ed-grow"
            value={filters.name}
            onChange={(e) => setFilter('name', e.target.value)}
            placeholder={phone ? 'Nom ou code' : 'Nom ou code : Luffy, OP05-119…'}
            aria-label="Nom ou code de carte"
          />
          <button className={hiddenFilters ? 'on' : undefined} onClick={() => setFiltersOpen((o) => !o)} aria-expanded={filtersOpen}>
            Filtres{hiddenFilters ? ` (${hiddenFilters})` : ''} {filtersOpen ? '▴' : '▾'}
          </button>
          {filtersOpen && (
            <div className="ed-pop ed-filters">
              <div className="ed-row ed-toggles ed-categories" role="group" aria-label="Catégorie">
                {(Object.keys(CATEGORY_LABELS) as CardCategory[]).map((cat) => (
                  <button
                    key={cat}
                    className={filters.category === cat ? 'on' : undefined}
                    aria-pressed={filters.category === cat}
                    onClick={() => setFilter('category', filters.category === cat ? '' : cat)}
                  >
                    {CATEGORY_LABELS[cat]}
                  </button>
                ))}
              </div>
              <label>
                Texte
                <input value={filters.text} onChange={(e) => setFilter('text', e.target.value)} placeholder="Rush, Blocker, K.O.…" />
              </label>
              <label>
                Type
                <input value={filters.subType} onChange={(e) => setFilter('subType', e.target.value)} placeholder="Straw Hat Crew…" />
              </label>
              <label>
                Coût
                <span className="ed-row">
                  <input type="number" min={0} max={10} placeholder="min" value={filters.costMin} onChange={(e) => setFilter('costMin', e.target.value)} aria-label="Coût minimum" />
                  –
                  <input type="number" min={0} max={10} placeholder="max" value={filters.costMax} onChange={(e) => setFilter('costMax', e.target.value)} aria-label="Coût maximum" />
                </span>
              </label>
              <label>
                Puiss.
                <span className="ed-row">
                  <input type="number" min={0} step={1000} placeholder="min" value={filters.powerMin} onChange={(e) => setFilter('powerMin', e.target.value)} aria-label="Puissance minimum" />
                  –
                  <input type="number" min={0} step={1000} placeholder="max" value={filters.powerMax} onChange={(e) => setFilter('powerMax', e.target.value)} aria-label="Puissance maximum" />
                </span>
              </label>
              <label>
                Ext.
                <select value={filters.set} onChange={(e) => setFilter('set', e.target.value)}>
                  <option value="">Toutes</option>
                  {sets.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </label>
              {phone && extraFilters}
              <button className="ed-gold" onClick={() => setFiltersOpen(false)}>
                Voir les {results.length} résultat(s)
              </button>
            </div>
          )}
        </div>

        <div className="ed-colors" role="group" aria-label="Couleur">
          {COLORS.map((col) => (
            <button
              key={col}
              className={`color-${col.toLowerCase()}${filters.color === col ? ' on' : ''}`}
              aria-pressed={filters.color === col}
              aria-label={COLOR_LABELS[col]}
              title={COLOR_LABELS[col]}
              onClick={() => setFilter('color', filters.color === col ? '' : col)}
            />
          ))}
        </div>
        {!phone && extraFilters}

        <div className="ed-pager">
          <button onClick={() => setPage(currentPage - 1)} disabled={currentPage === 0} aria-label="Page précédente">
            ◀
          </button>
          <span>
            {results.length} carte(s) · page {currentPage + 1} / {pageCount}
          </span>
          <button onClick={() => setPage(currentPage + 1)} disabled={currentPage >= pageCount - 1} aria-label="Page suivante">
            ▶
          </button>
        </div>

        <div className="ed-results">
          {pageCards.map((c) => {
            const n = c.id === deck.leader ? 1 : deck.cards[c.id] ?? 0;
            return (
              <button
                key={c.id}
                className="ed-card ed-result"
                draggable={!touch}
                onDragStart={(e) => e.dataTransfer.setData(DRAG_FROM_SEARCH, c.id)}
                onClick={() => add(c)}
                {...cardGestures(c.id)}
                onMouseEnter={hover(c.id)}
                onMouseLeave={hover(null)}
                title={`${c.name} (${c.id}) — clic : ajouter · clic droit : retirer, illustrations`}
              >
                {/* Nom affiché le temps que l'image arrive (serveur d'images lent). */}
                <span className="ed-placeholder" aria-hidden="true">
                  {c.name}
                  <small>{c.id}</small>
                </span>
                <img src={cardImageUrl(c)} alt={`${c.name} (${c.id})`} decoding="async" draggable={false} />
                {n > 0 && <span className="ed-badge">{c.id === deck.leader ? 'L' : `×${n}`}</span>}
              </button>
            );
          })}
        </div>
        <p className="ed-help">Clic : ajouter · clic droit : retirer, illustrations · glisser vers le deck</p>
      </aside>

      {importOpen && <ImportDialog onImport={importDeck} onClose={() => setImportOpen(false)} />}
      {question}
      {testOpen && <DeckTest codes={codes} cards={deck.cards} arts={deck.arts} leader={deck.leader} onClose={() => setTestOpen(false)} />}
      {sleevePickerOpen && (
        <SleevePicker
          current={sleeve}
          onPick={(id) => {
            setPreferredSleeve(id);
            update({ sleeve: id });
          }}
          onError={setNotice}
          onClose={() => setSleevePickerOpen(false)}
        />
      )}
      {touch
        ? (menu || peek) && <CardSheet cardId={peek} imageId={peek ? deck.arts?.[peek] : undefined} menu={menu} onClose={closeMenu} />
        : menu && <ContextMenu menu={menu} onClose={closeMenu} />}
      {donPickerOpen && (
        <DonArtPicker
          current={donArtId ?? undefined}
          onPick={(id) => {
            setPreferredDonArt(id);
            setDonArtId(id);
            setNotice('Illustration DON!! enregistrée : elle sera utilisée à la table.');
          }}
          onClose={() => setDonPickerOpen(false)}
        />
      )}
    </div>
  );
}

/** Fenêtre d'import : coller une liste ou ouvrir un fichier .txt. */
function ImportDialog({
  onImport,
  onClose,
}: {
  onImport: (text: string, name: string) => Promise<string[]>;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState('');
  const [name, setName] = useState('Deck importé');
  const [nameEdited, setNameEdited] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  /** Lecture en direct : format reconnu, Leader et nombre de cartes. */
  const preview = text.trim() ? parseDeckList(text) : null;

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  // Le lien One Piece Top Decks donne le nom du deck : on le reprend, sauf si le joueur en a tapé un.
  useEffect(() => {
    if (preview?.name && !nameEdited) setName(preview.name);
  }, [preview?.name, nameEdited]);

  const readFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setText(await file.text());
    setName(file.name.replace(/\.[^.]+$/, ''));
    setErrors([]);
  };

  return (
    <dialog ref={dialog} className="import-dialog" onClose={onClose} aria-label="Importer une liste">
      <h2>Importer une liste de deck</h2>
      <div className="builder-meta import-help">
        Colle l'export d'un site de decks, tel quel :
        <ul>
          <li>
            <strong>Limitless TCG</strong> : « Copy as Text » ou « Copy to Sim »
          </li>
          <li>
            <strong>One Piece Top Decks</strong> : le lien du deck, ou « Copy to Clipboard » (Tabletop Simulator)
          </li>
          <li>
            <strong>Egman Events</strong>, <strong>OPTCGSim</strong> : export texte (<code>4 OP01-016 Nami</code>,{' '}
            <code>4xOP01-016</code>)
          </li>
        </ul>
      </div>
      <label className="builder-meta">
        Nom du deck
        <input
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setNameEdited(true);
          }}
          maxLength={40}
        />
      </label>
      <textarea
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setErrors([]);
        }}
        rows={12}
        spellCheck={false}
        placeholder={'1xOP01-001\n4xOP01-016\n…'}
        autoFocus
      />
      <label className="import-file">
        Ou ouvrir un fichier .txt
        <input type="file" accept=".txt,text/plain,.json" onChange={readFile} />
      </label>
      {preview && preview.errors.length === 0 && (
        <p className="import-detected">
          ✓ Format reconnu : {preview.format ? FORMAT_LABELS[preview.format] : 'liste texte'} — Leader{' '}
          {getCard(preview.leader)?.name ?? '?'} + {preview.deck.length} cartes
        </p>
      )}
      {/* Erreurs affichées en direct pendant la saisie (et après un import refusé). */}
      {(errors.length ? errors : preview?.errors ?? []).length > 0 && (
        <ul className="deck-report">
          {(errors.length ? errors : preview?.errors ?? []).map((err) => (
            <li key={err} className="error">
              {err}
            </li>
          ))}
        </ul>
      )}
      <div className="deck-buttons">
        <button onClick={() => dialog.current?.close()}>Annuler</button>
        <button className="builder-save" disabled={!text.trim()} onClick={async () => setErrors(await onImport(text, name.trim() || 'Deck importé'))}>
          Importer
        </button>
      </div>
    </dialog>
  );
}

/** Choix des sleeves : dos prédéfinis (images déposées) ou image personnelle. */
function SleevePicker({
  current,
  onPick,
  onError,
  onClose,
}: {
  current: string;
  onPick: (id: string) => void;
  onError: (message: string) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const pick = (id: string) => {
    onPick(id);
    dialog.current?.close();
  };
  const importFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      pick(await importCustomSleeve(file));
    } catch (err) {
      onError(errorText(err));
    }
  };
  return (
    <dialog ref={dialog} className="import-dialog sleeve-dialog" onClose={onClose} aria-label="Choisir les sleeves">
      <header>
        <h2>Sleeves (dos des cartes)</h2>
        <button type="button" onClick={() => dialog.current?.close()} aria-label="Fermer">
          ✕
        </button>
      </header>
      <p className="account-hint">Ton adversaire voit ces sleeves sur ta main, ton deck et tes Vies.</p>
      <div className="sleeve-grid">
        {SLEEVES.map((s) => (
          <button key={s.id} className={`sleeve-choice${s.id === current ? ' selected' : ''}`} onClick={() => pick(s.id)} title={s.name}>
            <span className="sleeve-swatch" style={{ background: s.background }} />
            <small>{s.name}</small>
          </button>
        ))}
        {isCustomSleeve(current) && (
          <button className="sleeve-choice selected" onClick={() => pick(current)} title="Image personnelle">
            <span className="sleeve-swatch" style={{ background: sleeveBackground(current) }} />
            <small>Image perso</small>
          </button>
        )}
        <button className="sleeve-choice" onClick={() => fileRef.current?.click()} title="Importer une image (recadrée au format carte)">
          <span className="sleeve-swatch sleeve-import">＋</span>
          <small>Importer…</small>
        </button>
      </div>
      <input ref={fileRef} type="file" accept="image/*" hidden onChange={importFile} />
    </dialog>
  );
}
