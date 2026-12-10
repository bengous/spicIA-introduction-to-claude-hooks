/* Ce que partagent le serveur d'une question et le serveur d'essai : la page construite et les règles HTTP. */
import path from 'node:path';

const ICI = import.meta.dir;

export const ENTETES = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Content-Security-Policy':
    "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
} as const;

export const reponse = (
  statut: number,
  corps: BodyInit | null = null,
  type = 'text/plain',
): Response =>
  new Response(corps, {
    status: statut,
    headers: {
      ...ENTETES,
      'Content-Type': type.startsWith('image/') ? type : `${type}; charset=utf-8`,
    },
  });

/* Une page d'un autre site peut poster vers 127.0.0.1 sans contrôle préalable du navigateur, tant que le corps n'est pas annoncé en JSON. */
export const vientDeLaPage = (requete: Request, hote: string): boolean =>
  requete.headers.get('origin') === `http://${hote}` &&
  requete.headers.get('content-type') === 'application/json' &&
  (requete.headers.get('sec-fetch-site') ?? 'same-origin') === 'same-origin';

/** Le document HTML complet, script compris. */
export const construirePage = async (): Promise<string> => {
  const construction = await Bun.build({
    entrypoints: [path.join(ICI, 'page.ts')],
    target: 'browser',
    format: 'esm',
  });
  const [script] = construction.outputs;
  if (!construction.success || script === undefined) {
    throw new Error(`page.ts ne se construit pas : ${construction.logs.join(' ; ')}`);
  }
  const code = await script.text();
  if (/<\/script/iu.test(code)) {
    throw new Error('page.ts : le code construit fermerait sa balise script');
  }
  const gabarit = await Bun.file(path.join(ICI, 'page.html')).text();
  return gabarit.replace('<script>', '<script type="module">').replace('/*SCRIPT*/', () => code);
};
