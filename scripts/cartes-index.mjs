// Écrit public/cartes/index.json : la liste des images de cartes du dossier, à déposer avec elles
// dans le stockage en ligne (voir VITE_CARTES_URL dans .env.example). Usage : npm run cartes:index
import { readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const dossier = fileURLToPath(new URL('../public/cartes/', import.meta.url));
let fichiers;
try {
  fichiers = readdirSync(dossier).filter((f) => /\.(png|jpe?g|webp)$/i.test(f)).sort();
} catch {
  console.error('Dossier public/cartes/ introuvable : y mettre les images (<code>.png, chakra.png, dos.png).');
  process.exit(1);
}
writeFileSync(new URL('index.json', `file:///${dossier.replace(/\\/g, '/')}`), JSON.stringify(fichiers, null, 2) + '\n');
console.log(`${fichiers.length} image(s) listée(s) dans public/cartes/index.json`);
