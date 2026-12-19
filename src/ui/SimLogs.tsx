// « Mes replays » : parties jouées sur OPTCGSim, depuis un fichier .log ou depuis leur dossier.

import { useEffect, useState } from 'react';
import { getCard } from '../cards/cardData';
import { logTime, peekOptcgSimLog } from '../legacy-op/game/optcgsim';
import { locale } from '../i18n';
import { canPickFolder, forgetFolder, logFiles, MAC_SUPPORT_PATH, onMac, pickFolder, savedFolder, SIM_LOG_PATH, type FolderHandle } from '../net/simLogFolder';
import { copyText } from './clipboard';
import { LeaderIcon } from './DeckSelect';

type Found = { file: File } & NonNullable<ReturnType<typeof peekOptcgSimLog>>;

/** Au-delà, les plus anciennes ne sont pas lues (le simulateur n'en garde qu'une centaine). */
const MAX_GAMES = 500;

interface Listing {
  /** Parties lisibles, de la plus récente à la plus ancienne. */
  games: Found[];
  /** Fichiers qui ne sont pas des journaux lisibles (ancienne version, partie jamais commencée…). */
  skipped: number;
}

async function peekAll(files: File[]): Promise<Listing> {
  const games: Found[] = [];
  let skipped = 0;
  for (const file of [...files].sort((a, b) => logTime(b) - logTime(a)).slice(0, MAX_GAMES)) {
    const peek = peekOptcgSimLog(await file.text(), file.name);
    if (peek) games.push({ file, ...peek });
    else skipped++;
  }
  return { games, skipped };
}

/** Plusieurs fichiers choisis à la main : gardés le temps de la visite, pour y revenir après un replay. */
let selection: File[] = [];

export function SimLogs({ onOpen }: { onOpen: (file: File) => void }) {
  const [folder, setFolder] = useState<FolderHandle | null>(null);
  /** null = dossier pas encore lu (pas d'accès, ou lecture en cours). */
  const [listing, setListing] = useState<Listing | null>(null);
  const games = listing?.games;
  const [reading, setReading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const read = async (dir: FolderHandle) => {
    setReading(true);
    setError(null);
    try {
      setListing(await peekAll(await logFiles(dir)));
    } catch {
      setListing(null);
      setError('Dossier illisible : choisis-le de nouveau.');
    } finally {
      setReading(false);
    }
  };

  // Dossier déjà choisi : lu tout de suite si le navigateur nous en laisse encore l'accès.
  useEffect(() => {
    if (selection.length) {
      void peekAll(selection).then(setListing);
      return;
    }
    if (!canPickFolder()) return;
    void savedFolder().then(async (saved) => {
      if (!saved) return;
      setFolder(saved);
      if ((await saved.queryPermission({ mode: 'read' })) === 'granted') await read(saved);
    });
  }, []);

  /** Un seul fichier : lu tout de suite. Plusieurs : listés. */
  const pickFiles = async (files: File[]) => {
    if (files.length === 1) onOpen(files[0]);
    if (files.length < 2) return;
    selection = files;
    setError(null);
    setListing(await peekAll(selection));
  };

  const copyMacPath = async () => {
    if (await copyText(MAC_SUPPORT_PATH)) setMessage('Chemin copié.');
  };

  const choose = async () => {
    setError(null);
    // Copié avant d'ouvrir la fenêtre : il suffit de le coller dans sa barre d'adresse.
    // Sans attendre la copie : la fenêtre doit s'ouvrir dans la foulée du clic.
    void copyText(SIM_LOG_PATH).then((copied) => {
      if (copied) setMessage('Chemin copié : colle-le dans la barre d’adresse de la fenêtre, puis valide le dossier.');
    });
    try {
      const picked = await pickFolder();
      if (!picked) return;
      setMessage(null);
      selection = [];
      setFolder(picked);
      await read(picked);
    } catch {
      setError('Le navigateur a refusé ce dossier.');
    }
  };

  /** Le navigateur redemande l'accord après une fermeture : il faut un clic. */
  const allow = async () => {
    if (folder && (await folder.requestPermission({ mode: 'read' })) === 'granted') await read(folder);
  };

  return (
    <section className="sim-logs">
      <div className="replay-filters">
        <label className="replay-import" title="Revoir une partie jouée sur OPTCGSim (fichier .log, dossier CombatLogs du simulateur)">
          <span>📥 Importer un journal OPTCGSim</span>
          <input
            type="file"
            accept=".log,.txt"
            multiple
            onChange={(e) => {
              const files = [...(e.target.files ?? [])];
              e.target.value = '';
              void pickFiles(files);
            }}
          />
        </label>
        {canPickFolder() && (
          <>
            {folder && !games && !reading && <button onClick={() => void allow()}>Afficher mes parties OPTCGSim</button>}
            {games && folder && <button onClick={() => void read(folder)}>Actualiser</button>}
            <button onClick={() => void choose()} title={SIM_LOG_PATH}>
              {folder ? 'Changer de dossier' : '📂 Lier le dossier OPTCGSim'}
            </button>
            {folder && (
              <button
                className="link"
                onClick={() => {
                  void forgetFolder();
                  setFolder(null);
                  setListing(null);
                }}
              >
                Oublier le dossier
              </button>
            )}
          </>
        )}
      </div>
      {onMac() && (
        <p className="status sim-log-help">
          <span>Sur Mac : dans la fenêtre d’import, appuie sur ⌘ + Maj + G et colle ce chemin, ouvre CombatLogs puis AutoSaved, et choisis tes parties (plusieurs à la fois si tu veux).</span>{' '}
          <code translate="no">{MAC_SUPPORT_PATH}</code>{' '}
          <button className="link" onClick={() => void copyMacPath()}>
            Copier le chemin
          </button>
        </p>
      )}
      {message && <p className="status">{message}</p>}
      {error && <p className="error">{error}</p>}
      {reading && <p className="status">Chargement…</p>}
      {games && !reading && games.length === 0 && <p className="status">Aucun journal de combat trouvé.</p>}
      {listing && !reading && (listing.games.length > 1 || listing.skipped > 0) && (
        <p className="status">
          <span>{listing.games.length} partie(s), de la plus récente à la plus ancienne.</span>
          {listing.skipped > 0 && (
            <>
              {' '}
              <span>{listing.skipped} fichier(s) non affiché(s) : journal incomplet ou d’une version antérieure à 1.38b.</span>
            </>
          )}
        </p>
      )}
      {games && !reading && games.length > 0 && (
        <ul className="replay-list sim-log-list">
          {games.map((g, i) => (
            <li key={`${g.file.name}-${i}`} className="sim-log">
              <span className="replay-date">{new Date(g.date ?? g.file.lastModified).toLocaleString(locale(), { dateStyle: 'short', timeStyle: 'short' })}</span>
              {(['p1', 'p2'] as const).map((p) => (
                <span key={p} className="replay-side">
                  <LeaderIcon leader={g[`${p}_leader`]} size={32} />
                  <span>
                    <strong translate="no">
                      {g.winner === p ? '🏆 ' : ''}
                      {g[`${p}_name`]}
                    </strong>
                    <small>{getCard(g[`${p}_leader`])?.name ?? ''}</small>
                  </span>
                </span>
              ))}
              <button className="replay-watch" onClick={() => onOpen(g.file)}>
                ▶ Revoir
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
