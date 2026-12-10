/* Le type et les dimensions d'une image, lus dans ses premiers octets, sans la décoder. */
import { dimensionsDuPng } from './png.ts';
import type { Taille } from './zones.ts';

export type TypeDImage = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp';

export interface ImageLue {
  readonly type: TypeDImage;
  readonly taille: Taille;
}

const MARQUEUR = 0xff;
const DEBUT_JPEG = 0xd8;
const PREMIER_SOF = 0xc0;
const DERNIER_SOF = 0xcf;
/** DHT, JPG et DAC partagent la plage des SOF sans décrire l'image. */
const FAUX_SOF: ReadonlySet<number> = new Set([0xc4, 0xc8, 0xcc]);
const PREMIER_SANS_LONGUEUR = 0xd0;
const DERNIER_SANS_LONGUEUR = 0xd9;
const QUATORZE_BITS = 0x3fff;
const SIGNATURE_VP8L = 0x2f;

const texte = (octets: Buffer, debut: number, fin: number): string =>
  octets.toString('latin1', debut, fin);

const gif = (octets: Buffer): Taille | null =>
  octets.length >= 10 && /^GIF8[79]a$/u.test(texte(octets, 0, 6))
    ? { largeur: octets.readUInt16LE(6), hauteur: octets.readUInt16LE(8) }
    : null;

const jpeg = (octets: Buffer): Taille | null => {
  if (octets.length < 4 || octets[0] !== MARQUEUR || octets[1] !== DEBUT_JPEG) {
    return null;
  }
  let position = 2;
  while (position + 9 <= octets.length) {
    if (octets[position] !== MARQUEUR) {
      return null;
    }
    const marqueur = octets[position + 1] ?? 0;
    if (marqueur === MARQUEUR) {
      position += 1;
    } else if (marqueur >= PREMIER_SANS_LONGUEUR && marqueur <= DERNIER_SANS_LONGUEUR) {
      position += 2;
    } else if (marqueur >= PREMIER_SOF && marqueur <= DERNIER_SOF && !FAUX_SOF.has(marqueur)) {
      return { largeur: octets.readUInt16BE(position + 7), hauteur: octets.readUInt16BE(position + 5) };
    } else {
      position += 2 + octets.readUInt16BE(position + 2);
    }
  }
  return null;
};

const webp = (octets: Buffer): Taille | null => {
  if (octets.length < 30 || texte(octets, 0, 4) !== 'RIFF' || texte(octets, 8, 12) !== 'WEBP') {
    return null;
  }
  switch (texte(octets, 12, 16)) {
    case 'VP8 ': {
      return {
        largeur: octets.readUInt16LE(26) & QUATORZE_BITS,
        hauteur: octets.readUInt16LE(28) & QUATORZE_BITS,
      };
    }
    case 'VP8L': {
      if (octets[20] !== SIGNATURE_VP8L) {
        return null;
      }
      const bits = octets.readUInt32LE(21);
      return {
        largeur: (bits & QUATORZE_BITS) + 1,
        hauteur: ((bits >>> 14) & QUATORZE_BITS) + 1,
      };
    }
    case 'VP8X': {
      return { largeur: octets.readUIntLE(24, 3) + 1, hauteur: octets.readUIntLE(27, 3) + 1 };
    }
    default: {
      return null;
    }
  }
};

const LECTEURS: ReadonlyArray<readonly [TypeDImage, (octets: Buffer) => Taille | null]> = [
  ['image/png', dimensionsDuPng],
  ['image/jpeg', jpeg],
  ['image/gif', gif],
  ['image/webp', webp],
];

/** null : ni PNG, ni JPEG, ni GIF, ni WebP, ou une image sans surface. */
export const lireImage = (octets: Uint8Array): ImageLue | null => {
  const tampon = Buffer.from(octets.buffer, octets.byteOffset, octets.byteLength);
  for (const [type, lire] of LECTEURS) {
    const taille = lire(tampon);
    if (taille !== null) {
      return taille.largeur > 0 && taille.hauteur > 0 ? { type, taille } : null;
    }
  }
  return null;
};
