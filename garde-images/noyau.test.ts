import { describe, expect, test } from 'bun:test';
import { lireDecisionImage } from './contrat.ts';
import { lireImage } from './dimensions.ts';
import { dimensionsDuPng, ecrirePng } from './png.ts';
import { versImage, zoneEntre } from './zones.ts';

const GRIS = [128, 128, 128] as const;
const ATTENDUES = [
  { id: 1, largeur: 20, hauteur: 10 },
  { id: 2, largeur: 8, hauteur: 8 },
];
const png = (largeur: number, hauteur: number): string =>
  ecrirePng({ largeur, hauteur }, () => GRIS).toString('base64');

describe('zones', () => {
  test("un point de l'écran devient un pixel de l'image, à l'échelle du cadre", () => {
    const cadre = { gauche: 100, haut: 50, largeur: 320, hauteur: 200 };
    expect(versImage({ x: 260, y: 150 }, cadre, { largeur: 640, hauteur: 400 })).toEqual({
      x: 320,
      y: 200,
    });
  });

  test("un point hors du cadre est ramené au bord de l'image", () => {
    const cadre = { gauche: 100, haut: 50, largeur: 320, hauteur: 200 };
    const image = { largeur: 640, hauteur: 400 };
    expect(versImage({ x: 0, y: 0 }, cadre, image)).toEqual({ x: 0, y: 0 });
    expect(versImage({ x: 9999, y: 9999 }, cadre, image)).toEqual({ x: 640, y: 400 });
  });

  test('la zone couvre les pixels entamés, quel que soit le sens du tracé', () => {
    const attendue = { x: 10, y: 20, largeur: 31, hauteur: 21 };
    expect(zoneEntre({ x: 10.6, y: 20.2 }, { x: 40.1, y: 40.9 })).toEqual(attendue);
    expect(zoneEntre({ x: 40.1, y: 40.9 }, { x: 10.6, y: 20.2 })).toEqual(attendue);
  });

  test("un tracé trop petit n'est pas une zone", () => {
    expect(zoneEntre({ x: 10, y: 10 }, { x: 12, y: 80 })).toBeNull();
    expect(zoneEntre({ x: 10, y: 10 }, { x: 80, y: 12 })).toBeNull();
  });
});

describe('png', () => {
  test("les dimensions écrites se relisent dans l'en-tête", () => {
    const octets = ecrirePng({ largeur: 20, hauteur: 10 }, () => GRIS);
    expect(dimensionsDuPng(octets)).toEqual({ largeur: 20, hauteur: 10 });
  });

  test("ce qui n'est pas un PNG n'a pas de dimensions", () => {
    expect(dimensionsDuPng(new Uint8Array(64))).toBeNull();
    expect(dimensionsDuPng(new Uint8Array(4))).toBeNull();
  });
});

describe('dimensions', () => {
  test('un PNG', () => {
    expect(lireImage(ecrirePng({ largeur: 20, hauteur: 10 }, () => GRIS))).toEqual({
      type: 'image/png',
      taille: { largeur: 20, hauteur: 10 },
    });
  });

  test('un GIF', () => {
    const gif = Buffer.concat([Buffer.from('GIF89a', 'latin1'), Buffer.from([0x40, 0x01, 0xc8, 0x00])]);
    expect(lireImage(gif)).toEqual({ type: 'image/gif', taille: { largeur: 320, hauteur: 200 } });
  });

  test('un JPEG, dimensions lues après les segments qui précèdent le SOF', () => {
    const jpeg = Buffer.from([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc4, 0x00, 0x03, 0x00, 0xff, 0xc2,
      0x00, 0x11, 0x08, 0x01, 0x90, 0x02, 0x80, 0x03, 0x00, 0x00, 0x00, 0x00,
    ]);
    expect(lireImage(jpeg)).toEqual({ type: 'image/jpeg', taille: { largeur: 640, hauteur: 400 } });
  });

  test('un WebP étendu', () => {
    const webp = Buffer.alloc(30);
    webp.write('RIFF', 0, 'latin1');
    webp.write('WEBPVP8X', 8, 'latin1');
    webp.writeUIntLE(639, 24, 3);
    webp.writeUIntLE(399, 27, 3);
    expect(lireImage(webp)).toEqual({ type: 'image/webp', taille: { largeur: 640, hauteur: 400 } });
  });

  test.each([
    ['du texte', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')],
    ['un JPEG tronqué avant son SOF', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00])],
    ['un GIF sans surface', Buffer.concat([Buffer.from('GIF89a', 'latin1'), Buffer.alloc(4)])],
  ])("pas une image que le garde sait montrer : %s", (_nom, octets) => {
    expect(lireImage(octets)).toBeNull();
  });
});

describe('décision', () => {
  test('annuler et envoyer telle quelle se lisent sans image', () => {
    expect(lireDecisionImage({ sorte: 'annuler' }, ATTENDUES)).toEqual({ sorte: 'annuler' });
    expect(lireDecisionImage({ sorte: 'envoyer-telle-quelle' }, ATTENDUES)).toEqual({
      sorte: 'envoyer-telle-quelle',
    });
  });

  const premiere = (zones: unknown, contenu = png(20, 10), id: unknown = 1): object => ({
    id,
    zones,
    png: contenu,
  });
  const seconde = (zones: unknown, contenu = png(8, 8)): object => ({ id: 2, zones, png: contenu });
  const masquer = (...images: ReadonlyArray<object>): object => ({ sorte: 'masquer', images });

  test('toutes les images citées, une zone au moins dans le lot : acceptée', () => {
    const decision = lireDecisionImage(masquer(premiere(2), seconde(0)), ATTENDUES);
    expect(decision?.sorte === 'masquer' && decision.images.map((i) => [i.id, i.zones])).toEqual([
      [1, 2],
      [2, 0],
    ]);
  });

  test.each([
    ['sorte inconnue', { sorte: 'autre' }],
    ['aucune image', masquer()],
    ['une image montrée non citée', masquer(premiere(1))],
    ['image inconnue', masquer(premiere(1, png(20, 10), 9), seconde(0))],
    ['identifiant en texte', masquer(premiere(1, png(20, 10), '1'), seconde(0))],
    ['autres dimensions', masquer(premiere(1, png(8, 8)), seconde(0))],
    ['aucune zone dans le lot', masquer(premiere(0), seconde(0))],
    ['nombre de zones non entier', masquer(premiere(1.5), seconde(0))],
    ['nombre de zones négatif', masquer(premiere(-1), seconde(1))],
    ['pas un PNG', masquer(premiere(1, 'AAAA'), seconde(0))],
    ['pas du base64', masquer(premiere(1, '<svg>'), seconde(0))],
    ['image citée deux fois', masquer(premiere(1), premiere(1))],
    ['pas un objet', 'masquer'],
  ])('refusée : %s', (_nom, recu) => {
    expect(lireDecisionImage(recu, ATTENDUES)).toBeNull();
  });
});
