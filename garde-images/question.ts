/*
 * Serveur local d'une seule question : il sert la page et les images, attend une décision, puis
 * s'arrête. 127.0.0.1, port du système, chemin secret, durée bornée ; la première décision valable
 * gagne.
 */
import type { DecisionImage, ImageARelire, VueImage } from './contrat.ts';
import { lireDecisionImage } from './contrat.ts';
import type { TypeDImage } from './dimensions.ts';
import { reponse, vientDeLaPage } from './service.ts';

export interface ImageServie {
  readonly image: ImageARelire;
  readonly type: TypeDImage;
  readonly octets: Uint8Array;
}

export interface Question {
  readonly images: ReadonlyArray<ImageServie>;
  /** Document HTML complet, script compris. */
  readonly page: string;
  readonly delaiPageS: number;
  /** Plus long que le délai de la page : elle annonce elle-même son expiration. */
  readonly delaiServeurMs: number;
}

export type Reponse = DecisionImage | { readonly sorte: 'delai' };

const OCTETS_DU_SECRET = 32;
const HEXA = 16;
const CORPS_MAX = 64 * 1024 * 1024;
const ARRET_DOUX_MS = 500;
/** Le temps de répondre 409 à un second clic parti en même temps que le premier. */
const SURSIS_MS = 200;

const secretAleatoire = (): string =>
  [...crypto.getRandomValues(new Uint8Array(OCTETS_DU_SECRET))]
    .map((octet) => octet.toString(HEXA).padStart(2, '0'))
    .join('');

export const poserQuestion = async (
  question: Question,
  ouvrir: (url: string) => void,
): Promise<Reponse> => {
  const secret = secretAleatoire();
  const attendues = question.images.map((servie) => servie.image);
  const vue: VueImage = { mode: 'image', images: attendues, delaiS: question.delaiPageS };
  const attente = Promise.withResolvers<Reponse>();
  let decidee = false;

  const decider = async (requete: Request, hote: string): Promise<Response> => {
    if (!vientDeLaPage(requete, hote)) {
      return reponse(403);
    }
    if (decidee) {
      return reponse(409);
    }
    let recu: unknown;
    try {
      recu = await requete.json();
    } catch {
      return reponse(400);
    }
    const decision = lireDecisionImage(recu, attendues);
    if (decidee) {
      return reponse(409);
    }
    if (decision === null) {
      return reponse(400);
    }
    decidee = true;
    attente.resolve(decision);
    return reponse(204);
  };

  const serveur = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    maxRequestBodySize: CORPS_MAX,
    fetch: async (requete: Request): Promise<Response> => {
      const url = new URL(requete.url);
      const hote = `127.0.0.1:${serveur.port}`;
      if (requete.headers.get('host') !== hote) {
        return reponse(403);
      }
      if (requete.method === 'POST' && url.pathname === `/${secret}/decision`) {
        return await decider(requete, hote);
      }
      if (requete.method !== 'GET') {
        return reponse(404);
      }
      if (url.pathname === `/${secret}/`) {
        return reponse(200, question.page, 'text/html');
      }
      if (url.pathname === `/${secret}/vue`) {
        return reponse(200, JSON.stringify(vue), 'application/json');
      }
      const servie = question.images.find(
        (image) => url.pathname === `/${secret}/image/${image.image.id}`,
      );
      return servie === undefined ? reponse(404) : reponse(200, servie.octets, servie.type);
    },
  });

  const minuteur = setTimeout(() => {
    decidee = true;
    attente.resolve({ sorte: 'delai' });
  }, question.delaiServeurMs);
  try {
    ouvrir(`http://127.0.0.1:${serveur.port}/${secret}/`);
    return await attente.promise;
  } finally {
    clearTimeout(minuteur);
    await Bun.sleep(SURSIS_MS);
    await Promise.race([serveur.stop(), Bun.sleep(ARRET_DOUX_MS)]);
    await serveur.stop(true);
  }
};
