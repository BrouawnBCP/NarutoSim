// Dossier des journaux d'OPTCGSim sur l'ordinateur du joueur. Un site ne peut pas fouiller le disque :
// le joueur désigne le dossier une fois (Chrome, Edge, Opera), le navigateur nous en laisse un accès en
// lecture, gardé dans IndexedDB. Les fichiers sont lus sur place et ne sont envoyés nulle part.

import { logTime } from '../legacy-op/game/optcgsim';

/** Emplacement habituel sous Windows, à coller dans la fenêtre de choix du dossier. */
export const SIM_LOG_PATH = '%USERPROFILE%\\AppData\\LocalLow\\Batsu\\OPTCGSim';

type Permission = 'granted' | 'denied' | 'prompt';

interface FileHandle {
  kind: 'file';
  name: string;
  getFile(): Promise<File>;
}

export interface FolderHandle {
  kind: 'directory';
  name: string;
  values(): AsyncIterable<FileHandle | FolderHandle>;
  queryPermission(options: { mode: 'read' }): Promise<Permission>;
  requestPermission(options: { mode: 'read' }): Promise<Permission>;
}

type Picker = (options: { id: string; mode: 'read' }) => Promise<FolderHandle>;

const picker = (): Picker | undefined => (window as unknown as { showDirectoryPicker?: Picker }).showDirectoryPicker;

/** Mac (un iPad se présente aussi comme un Mac, mais il a un écran tactile). */
export const onMac = (): boolean => /^Mac/.test(navigator.platform) && navigator.maxTouchPoints < 2;

/** Dossier d'OPTCGSim sur Mac (⌘ + Maj + G dans la fenêtre de choix des fichiers). */
export const MAC_SUPPORT_PATH = '~/Library/Application Support/com.Batsu.OPTCGSim/';

/**
 * Lier un dossier n'est proposé que sous Windows : sur Mac et Linux, les navigateurs interdisent cet
 * accès aux dossiers système où le simulateur écrit (~/Library, ~/.config). Le choix de fichiers marche.
 */
export const canPickFolder = (): boolean => /^Win/.test(navigator.platform) && typeof picker() === 'function';

const STORE = 'handles';
const KEY = 'optcgsim-logs';

async function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('opsimu', 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const request = run(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function savedFolder(): Promise<FolderHandle | null> {
  try {
    return ((await withStore('readonly', (s) => s.get(KEY))) as FolderHandle | undefined) ?? null;
  } catch {
    return null; // Navigation privée : rien n'est gardé.
  }
}

export async function forgetFolder(): Promise<void> {
  await withStore('readwrite', (s) => s.delete(KEY)).catch(() => undefined);
}

/** Ouvre la fenêtre de choix ; null si le joueur l'a fermée. */
export async function pickFolder(): Promise<FolderHandle | null> {
  const show = picker();
  if (!show) return null;
  let folder: FolderHandle;
  try {
    folder = await show({ id: 'optcgsim', mode: 'read' });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return null;
    throw err;
  }
  await withStore('readwrite', (s) => s.put(folder, KEY)).catch(() => undefined);
  return folder;
}

/**
 * Fichiers .log du dossier et de ses sous-dossiers. Choisir le dossier
 * « OPTCGSim » suffit : « CombatLogs / AutoSaved » est trouvé tout seul.
 */
export async function logFiles(folder: FolderHandle): Promise<File[]> {
  const found: File[] = [];
  let visited = 0;
  const walk = async (dir: FolderHandle, depth: number): Promise<void> => {
    for await (const entry of dir.values()) {
      // Garde-fou : un dossier trop large (tout le disque, les images des cartes) n'est pas parcouru en entier.
      if (++visited > 20000) return;
      if (entry.kind === 'directory') {
        if (depth < 3) await walk(entry, depth + 1);
      } else if (/\.log$/i.test(entry.name) && !/^Player(-prev)?\.log$/i.test(entry.name)) {
        found.push(await entry.getFile());
      }
    }
  };
  await walk(folder, 0);
  return found.sort((a, b) => logTime(b) - logTime(a));
}
