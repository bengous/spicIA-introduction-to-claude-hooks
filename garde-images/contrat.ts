/* Ce que le serveur montre à la page (la vue) et ce qu'il accepte d'elle (la décision). */
import { dimensionsDuPng } from './png.ts';
import type { Taille } from './zones.ts';

export interface ImageARelire extends Taille {
  readonly id: number;
}

export interface VueImage {
  readonly mode: 'image';
  readonly images: ReadonlyArray<ImageARelire>;
  readonly delaiS: number;
}

export interface ImageMasquee {
  readonly id: number;
  readonly zones: number;
  readonly png: Uint8Array;
}

export type DecisionImage =
  | { readonly sorte: 'annuler' }
  | { readonly sorte: 'envoyer-telle-quelle' }
  | { readonly sorte: 'masquer'; readonly images: ReadonlyArray<ImageMasquee> };

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/u;

const champ = (objet: unknown, nom: string): unknown =>
  typeof objet === 'object' && objet !== null
    ? new Map<string, unknown>(Object.entries(objet)).get(nom)
    : undefined;

const lireImageMasquee = (
  recue: unknown,
  attendues: ReadonlyArray<ImageARelire>,
): ImageMasquee | null => {
  const id = champ(recue, 'id');
  const zones = champ(recue, 'zones');
  const png = champ(recue, 'png');
  const attendue = attendues.find((image) => image.id === id);
  if (
    attendue === undefined ||
    typeof zones !== 'number' ||
    !Number.isSafeInteger(zones) ||
    zones < 0 ||
    typeof png !== 'string' ||
    !BASE64.test(png)
  ) {
    return null;
  }
  const octets = new Uint8Array(Buffer.from(png, 'base64'));
  const dimensions = dimensionsDuPng(octets);
  return dimensions?.largeur === attendue.largeur && dimensions.hauteur === attendue.hauteur
    ? { id: attendue.id, zones, png: octets }
    : null;
};

/**
 * La décision reçue, ou null si elle ne tient pas face aux images montrées. « masquer » cite chaque
 * image montrée une seule fois, en PNG aux dimensions de l'originale, avec une zone au moins dans le
 * lot : une image oubliée par la page ne part jamais dans sa version d'origine.
 */
export const lireDecisionImage = (
  recu: unknown,
  attendues: ReadonlyArray<ImageARelire>,
): DecisionImage | null => {
  const sorte = champ(recu, 'sorte');
  if (sorte === 'annuler' || sorte === 'envoyer-telle-quelle') {
    return { sorte };
  }
  const recues = champ(recu, 'images');
  if (sorte !== 'masquer' || !Array.isArray(recues) || recues.length !== attendues.length) {
    return null;
  }
  const images: Array<ImageMasquee> = [];
  for (const recue of recues) {
    const image = lireImageMasquee(recue, attendues);
    if (image === null || images.some((deja) => deja.id === image.id)) {
      return null;
    }
    images.push(image);
  }
  return images.some((image) => image.zones > 0) ? { sorte: 'masquer', images } : null;
};
