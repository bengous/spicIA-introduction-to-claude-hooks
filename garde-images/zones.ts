/* Géométrie des zones masquées : pure, en pixels de l'image. */

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Taille {
  readonly largeur: number;
  readonly hauteur: number;
}

export interface Cadre extends Taille {
  readonly gauche: number;
  readonly haut: number;
}

export interface Zone extends Taille {
  readonly x: number;
  readonly y: number;
}

/** En deçà, un tracé est un clic involontaire. */
export const COTE_MIN = 4;

const borner = (valeur: number, max: number): number => Math.min(Math.max(valeur, 0), max);

/** Un point de l'écran, rapporté aux pixels de l'image affichée dans ce cadre, sans en sortir. */
export const versImage = (ecran: Point, cadre: Cadre, image: Taille): Point => ({
  x: borner(((ecran.x - cadre.gauche) * image.largeur) / cadre.largeur, image.largeur),
  y: borner(((ecran.y - cadre.haut) * image.hauteur) / cadre.hauteur, image.hauteur),
});

/** Le rectangle de pixels entiers qui couvre tout ce qui est entre deux points ; null s'il est trop petit. */
export const zoneEntre = (a: Point, b: Point): Zone | null => {
  const x = Math.floor(Math.min(a.x, b.x));
  const y = Math.floor(Math.min(a.y, b.y));
  const largeur = Math.ceil(Math.max(a.x, b.x)) - x;
  const hauteur = Math.ceil(Math.max(a.y, b.y)) - y;
  return largeur < COTE_MIN || hauteur < COTE_MIN ? null : { x, y, largeur, hauteur };
};
