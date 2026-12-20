import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

// Images de cartes locales (public/cartes/, jamais commitées : voir .gitignore). Le module virtuel
// « virtual:cartes-locales » liste les fichiers présents au démarrage, pour que l'interface ne
// demande que les images qui existent (pas de requêtes 404). Ajouter ou retirer une image en
// développement recharge la page.
const DOSSIER_CARTES = fileURLToPath(new URL('./public/cartes', import.meta.url));
const ID_VIRTUEL = 'virtual:cartes-locales';
const ID_RESOLU = '\0' + ID_VIRTUEL;

function cartesLocales(): Plugin {
  const lister = () => {
    try {
      return readdirSync(DOSSIER_CARTES).filter((f) => /\.(png|jpe?g|webp)$/i.test(f));
    } catch {
      return [];
    }
  };
  return {
    name: 'cartes-locales',
    resolveId: (id) => (id === ID_VIRTUEL ? ID_RESOLU : undefined),
    load: (id) => (id === ID_RESOLU ? `export default ${JSON.stringify(lister())};` : undefined),
    configureServer(server) {
      server.watcher.add(DOSSIER_CARTES);
      const changement = (fichier: string) => {
        if (!resolve(fichier).startsWith(DOSSIER_CARTES)) return;
        const mod = server.moduleGraph.getModuleById(ID_RESOLU);
        if (mod) server.moduleGraph.invalidateModule(mod);
        server.ws.send({ type: 'full-reload' });
      };
      server.watcher.on('add', changement);
      server.watcher.on('unlink', changement);
    },
  };
}

export default defineConfig({
  plugins: [react(), cartesLocales()],
  // Chemins depuis la racine : les pages ont leur propre adresse (voir ui/pageHistory.ts).
  base: '/',
  // API des comptes (chantier D) : en développement, servie par « npx wrangler dev --port 8787 ».
  // L'en-tête Origin (celui de Vite) est retiré : le Worker n'accepte que sa propre origine.
  server: {
    proxy: {
      '/api': { target: 'http://localhost:8787', configure: (proxy) => proxy.on('proxyReq', (req) => req.removeHeader('origin')) },
    },
  },
});
