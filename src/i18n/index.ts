// Langue de l'interface (propre à chaque navigateur) et traduction de la page affichée.

import { toEnglish } from './translate';

export type Lang = 'fr' | 'en';

const KEY = 'opsimu.lang';
const ATTRIBUTES = ['title', 'placeholder', 'aria-label', 'alt'];
/** Contenus jamais traduits : saisies, texte écrit par un joueur, textes de cartes. */
const SKIP = 'script, style, textarea, [translate="no"]';

function initial(): Lang {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === 'fr' || saved === 'en') return saved;
  } catch {
    // Stockage bloqué : langue du navigateur.
  }
  return navigator.language.toLowerCase().startsWith('fr') ? 'fr' : 'en';
}

let lang: Lang = initial();
const listeners = new Set<() => void>();

export const getLang = () => lang;
export const subscribeLang = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
/** Pour les dates et les heures. */
export const locale = () => (lang === 'fr' ? 'fr-FR' : 'en-GB');
/** Pour les textes qui ne passent pas par la page (`window.confirm`, `window.prompt`). */
export const tr = (text: string) => (lang === 'fr' ? text : toEnglish(text));

/** Texte français d'origine et texte affiché à sa place. */
interface Memo {
  original: string;
  shown: string;
}

const texts = new WeakMap<Text, Memo>();
const attributes = new WeakMap<Element, Map<string, Memo>>();
let observer: MutationObserver | null = null;

const skipped = (el: Element | null) => !el || el.closest(SKIP) !== null;

/** Traduit une suite de nœuds texte voisins comme une seule phrase (React les découpe aux variables). */
function translateRun(run: Text[]) {
  const memos = run.map((node) => {
    let memo = texts.get(node);
    if (!memo || memo.shown !== node.data) texts.set(node, (memo = { original: node.data, shown: node.data }));
    return memo;
  });
  const joined = memos.map((m) => m.original).join('');
  // `data-en` : traduction imposée quand le même mot français a deux sens (« Annuler »).
  const forced = run[0].parentElement?.getAttribute('data-en');
  const translated = lang === 'fr' ? joined : (forced ?? toEnglish(joined));
  run.forEach((node, i) => {
    const next = translated === joined ? memos[i].original : i === 0 ? translated : '';
    memos[i].shown = next;
    if (node.data !== next) node.data = next;
  });
}

function translateChildren(el: Element) {
  if (skipped(el)) return;
  let run: Text[] = [];
  for (let node = el.firstChild; ; node = node.nextSibling) {
    if (node instanceof Text) run.push(node);
    else {
      if (run.length) translateRun(run);
      run = [];
      if (!node) break;
    }
  }
}

function translateAttribute(el: Element, name: string) {
  const value = el.getAttribute(name);
  if (value === null || el.closest('[translate="no"]')) return;
  let memos = attributes.get(el);
  if (!memos) attributes.set(el, (memos = new Map()));
  let memo = memos.get(name);
  if (!memo || memo.shown !== value) memos.set(name, (memo = { original: value, shown: value }));
  memo.shown = lang === 'fr' ? memo.original : toEnglish(memo.original);
  if (memo.shown !== value) el.setAttribute(name, memo.shown);
}

function translateTree(root: Element) {
  for (const el of [root, ...root.querySelectorAll('*')]) {
    for (const name of ATTRIBUTES) if (el.hasAttribute(name)) translateAttribute(el, name);
    translateChildren(el);
  }
}

function handle(records: MutationRecord[]) {
  const parents = new Set<Element>();
  for (const record of records) {
    const { target } = record;
    if (record.type === 'attributes') translateAttribute(target as Element, record.attributeName!);
    else if (record.type === 'characterData') {
      // Écrit par React : le contenu actuel est le nouveau texte d'origine, même s'il paraît inchangé.
      texts.delete(target as Text);
      if (target.parentElement) parents.add(target.parentElement);
    } else {
      parents.add(target as Element);
      record.addedNodes.forEach((node) => {
        if (node instanceof Element) translateTree(node);
        else if (node instanceof Text) texts.delete(node);
      });
    }
  }
  parents.forEach(translateChildren);
  // Les changements faits par la traduction elle-même ne sont pas à retraiter.
  observer?.takeRecords();
}

/** Applique la langue courante à la page, puis suit ses changements. À appeler une fois. */
export function startTranslation() {
  document.documentElement.lang = lang;
  if (observer) return;
  observer = new MutationObserver(handle);
  observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRIBUTES });
  translateTree(document.body);
  observer.takeRecords();
}

export function setLang(next: Lang) {
  if (next === lang) return;
  if (observer) handle(observer.takeRecords());
  lang = next;
  try {
    localStorage.setItem(KEY, next);
  } catch {
    // Stockage bloqué : le choix ne vaut que pour cette visite.
  }
  document.documentElement.lang = next;
  translateTree(document.body);
  observer?.takeRecords();
  listeners.forEach((listener) => listener());
}
