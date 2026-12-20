// Verrou de domaine : une copie du site mise en ligne ailleurs refuse de démarrer.
// C'est un frein contre la recopie telle quelle, pas une protection absolue (le code reste public).
// En cas de nouvelle adresse (nom de domaine personnel…), l'ajouter ici avant de la mettre en ligne.

export const OFFICIAL_URL = 'https://narutosimu.opsimu.workers.dev';

const ALLOWED = [
  /^localhost$/,
  /^127\.0\.0\.1$/,
  // Adresse officielle et aperçus Cloudflare (« <version>-narutosimu.opsimu.workers.dev »).
  /^([a-z0-9-]+-)?narutosimu\.opsimu\.workers\.dev$/,
];

export function isAllowedHost(hostname: string): boolean {
  return ALLOWED.some((re) => re.test(hostname));
}
