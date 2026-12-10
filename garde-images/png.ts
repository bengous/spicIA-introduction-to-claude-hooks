/* PNG sans dépendance : écrire une image d'essai, lire les dimensions d'un PNG reçu. */
import { deflateSync } from 'node:zlib';
import type { Taille } from './zones.ts';

export type Couleur = readonly [rouge: number, vert: number, bleu: number];

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const RGB_8_BITS = [8, 2, 0, 0, 0];
const DEBUT_IHDR = 12;
const DEBUT_LARGEUR = 16;
const DEBUT_HAUTEUR = 20;
const FIN_DES_DIMENSIONS = 24;

const bloc = (type: string, donnees: Buffer): Buffer => {
  const corps = Buffer.concat([Buffer.from(type, 'latin1'), donnees]);
  const longueur = Buffer.alloc(4);
  longueur.writeUInt32BE(donnees.length);
  const controle = Buffer.alloc(4);
  controle.writeUInt32BE(Bun.hash.crc32(corps));
  return Buffer.concat([longueur, corps, controle]);
};

export const ecrirePng = (taille: Taille, pixel: (x: number, y: number) => Couleur): Buffer => {
  const entete = Buffer.alloc(8);
  entete.writeUInt32BE(taille.largeur, 0);
  entete.writeUInt32BE(taille.hauteur, 4);
  const octetsParLigne = 1 + taille.largeur * 3;
  const pixels = Buffer.alloc(octetsParLigne * taille.hauteur);
  for (let y = 0; y < taille.hauteur; y += 1) {
    for (let x = 0; x < taille.largeur; x += 1) {
      pixels.set(pixel(x, y), y * octetsParLigne + 1 + x * 3);
    }
  }
  return Buffer.concat([
    SIGNATURE,
    bloc('IHDR', Buffer.concat([entete, Buffer.from(RGB_8_BITS)])),
    bloc('IDAT', deflateSync(pixels)),
    bloc('IEND', Buffer.alloc(0)),
  ]);
};

/** Les dimensions annoncées par l'en-tête d'un PNG ; null si ce n'en est pas un. */
export const dimensionsDuPng = (octets: Uint8Array): Taille | null => {
  const tampon = Buffer.from(octets.buffer, octets.byteOffset, octets.byteLength);
  if (
    tampon.length < FIN_DES_DIMENSIONS ||
    !tampon.subarray(0, SIGNATURE.length).equals(SIGNATURE) ||
    tampon.toString('latin1', DEBUT_IHDR, DEBUT_LARGEUR) !== 'IHDR'
  ) {
    return null;
  }
  return {
    largeur: tampon.readUInt32BE(DEBUT_LARGEUR),
    hauteur: tampon.readUInt32BE(DEBUT_HAUTEUR),
  };
};
