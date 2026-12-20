-- Comptes, parties classiques et classées (chantier D). Base Cloudflare D1 « narutosimu ».
-- Appliquer : npx wrangler d1 migrations apply narutosimu --remote (en ligne) ou --local (wrangler dev).

CREATE TABLE joueurs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pseudo TEXT NOT NULL,
  -- Pseudo en minuscules : unicité sans tenir compte de la casse.
  pseudo_cle TEXT NOT NULL UNIQUE,
  -- « pbkdf2$<itérations>$<sel base64>$<empreinte base64> » : jamais le mot de passe lui-même.
  mot_de_passe TEXT NOT NULL,
  cote INTEGER NOT NULL DEFAULT 1000,
  classees INTEGER NOT NULL DEFAULT 0,
  victoires INTEGER NOT NULL DEFAULT 0,
  defaites INTEGER NOT NULL DEFAULT 0,
  cree_le INTEGER NOT NULL
);

-- Sessions : empreinte SHA-256 du jeton du cookie (le jeton lui-même n'est jamais stocké).
CREATE TABLE sessions (
  jeton TEXT PRIMARY KEY,
  joueur INTEGER NOT NULL REFERENCES joueurs(id) ON DELETE CASCADE,
  expire_le INTEGER NOT NULL
);
CREATE INDEX sessions_joueur ON sessions(joueur);

-- Échecs de connexion récents (par pseudo et par adresse) : freine les essais de mots de passe.
CREATE TABLE echecs (
  cle TEXT NOT NULL,
  le INTEGER NOT NULL
);
CREATE INDEX echecs_cle ON echecs(cle, le);

-- Parties en ligne enregistrées. L'hôte PeerJS est toujours p1, l'invité p2.
-- statut : attente (invité pas encore là), en_cours, terminee, contestee (rapports contraires), abandonnee.
-- rapport_hote / rapport_invite : gagnant annoncé par chacun ('p1' ou 'p2').
CREATE TABLE parties (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mode TEXT NOT NULL CHECK (mode IN ('classique', 'classee')),
  salle TEXT NOT NULL,
  hote INTEGER NOT NULL REFERENCES joueurs(id),
  invite INTEGER REFERENCES joueurs(id),
  deck_hote TEXT,
  deck_invite TEXT,
  statut TEXT NOT NULL DEFAULT 'attente',
  rapport_hote TEXT,
  rapport_invite TEXT,
  premier_rapport_le INTEGER,
  gagnant TEXT,
  delta_hote INTEGER,
  delta_invite INTEGER,
  cree_le INTEGER NOT NULL,
  fini_le INTEGER
);
CREATE INDEX parties_salle ON parties(salle, cree_le);
CREATE INDEX parties_hote ON parties(hote, cree_le);
CREATE INDEX parties_invite ON parties(invite, cree_le);
CREATE INDEX parties_statut ON parties(statut, premier_rapport_le);

-- File d'attente (classée ou classique rapide). Un joueur y est une fois ; `vu_le` est rafraîchi par
-- chaque interrogation : une entrée muette depuis 20 s est retirée. `partie` : adversaire trouvé.
CREATE TABLE file (
  joueur INTEGER PRIMARY KEY REFERENCES joueurs(id) ON DELETE CASCADE,
  mode TEXT NOT NULL,
  cote INTEGER NOT NULL,
  deck TEXT,
  entre_le INTEGER NOT NULL,
  vu_le INTEGER NOT NULL,
  partie INTEGER
);
