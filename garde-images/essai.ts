/*
 * Sert la page de masquage sur deux images fictives, pour la voir et la manipuler.
 * Lancement : bun --no-env-file essai.ts [port]
 * Chaque chargement de la page ouvre une nouvelle question ; ?delai=<secondes> raccourcit le délai.
 * Pour les bancs manuels : GET /derniere rend la dernière décision (nombres seuls), GET /relue/<id>
 * l'image masquée reçue.
 */
import type { DecisionImage, ImageARelire, VueImage } from './contrat.ts';
import { lireDecisionImage } from './contrat.ts';
import type { Couleur } from './png.ts';
import { ecrirePng } from './png.ts';
import { construirePage, reponse, vientDeLaPage } from './service.ts';
import type { Zone } from './zones.ts';

const PORT_PAR_DEFAUT = 4517;
const DELAI_S = 300;
const CORPS_MAX = 64 * 1024 * 1024;

const FOND: Couleur = [236, 234, 228];
const BANDEAU: Couleur = [38, 70, 120];
const SECRET: Couleur = [255, 0, 255];
const VOISIN: Couleur = [40, 160, 90];

interface Fictive {
  readonly image: ImageARelire;
  readonly octets: Buffer;
}

const dans = (x: number, y: number, zone: Zone): boolean =>
  x >= zone.x && x < zone.x + zone.largeur && y >= zone.y && y < zone.y + zone.hauteur;

/** Le secret est un aplat magenta, absent partout ailleurs : c'est ce qu'un essai doit masquer. */
const fictive = (image: ImageARelire, secret: Zone, voisin: Zone): Fictive => ({
  image,
  octets: ecrirePng(image, (x, y) => {
    if (dans(x, y, secret)) {
      return SECRET;
    }
    if (dans(x, y, voisin)) {
      return VOISIN;
    }
    return y < image.hauteur / 8 ? BANDEAU : FOND;
  }),
});

const FICTIVES: ReadonlyArray<Fictive> = [
  fictive(
    { id: 1, largeur: 640, hauteur: 400 },
    { x: 200, y: 120, largeur: 160, hauteur: 80 },
    { x: 40, y: 260, largeur: 80, hauteur: 80 },
  ),
  fictive(
    { id: 2, largeur: 320, hauteur: 200 },
    { x: 60, y: 80, largeur: 100, hauteur: 40 },
    { x: 220, y: 120, largeur: 60, hauteur: 60 },
  ),
];
const IMAGES = FICTIVES.map((f) => f.image);

const resumeDe = (decision: DecisionImage | null): object =>
  decision === null
    ? { sorte: null }
    : {
        sorte: decision.sorte,
        images:
          decision.sorte === 'masquer'
            ? decision.images.map((i) => ({ id: i.id, zones: i.zones, octets: i.png.length }))
            : [],
      };

const page = await construirePage();
const port = Number(process.argv[2] ?? PORT_PAR_DEFAUT);
let decidee = false;
let derniere: DecisionImage | null = null;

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
  const decision = lireDecisionImage(recu, IMAGES);
  if (decidee) {
    return reponse(409);
  }
  if (decision === null) {
    return reponse(400);
  }
  decidee = true;
  derniere = decision;
  return reponse(204);
};

const delaiDemande = (url: URL): number => {
  const demande = Number(url.searchParams.get('delai'));
  return Number.isFinite(demande) && demande > 0 ? demande : DELAI_S;
};

const serveur = Bun.serve({
  hostname: '127.0.0.1',
  port,
  maxRequestBodySize: CORPS_MAX,
  fetch: async (requete: Request): Promise<Response> => {
    const url = new URL(requete.url);
    const hote = requete.headers.get('host');
    if (hote !== `127.0.0.1:${port}` && hote !== `localhost:${port}`) {
      return reponse(403);
    }
    if (requete.method === 'POST' && url.pathname === '/decision') {
      return await decider(requete, hote);
    }
    if (requete.method !== 'GET') {
      return reponse(404);
    }
    if (url.pathname === '/') {
      decidee = false;
      derniere = null;
      return reponse(200, page, 'text/html');
    }
    if (url.pathname === '/vue') {
      const vue: VueImage = { mode: 'image', images: IMAGES, delaiS: delaiDemande(url) };
      return reponse(200, JSON.stringify(vue), 'application/json');
    }
    if (url.pathname === '/derniere') {
      return reponse(200, JSON.stringify(resumeDe(derniere)), 'application/json');
    }
    const [, dossier, nom] = url.pathname.split('/');
    const id = Number(nom);
    if (dossier === 'image') {
      const trouvee = FICTIVES.find((f) => f.image.id === id);
      return trouvee === undefined ? reponse(404) : reponse(200, trouvee.octets, 'image/png');
    }
    if (dossier === 'relue' && derniere?.sorte === 'masquer') {
      const relue = derniere.images.find((i) => i.id === id);
      return relue === undefined ? reponse(404) : reponse(200, relue.png, 'image/png');
    }
    return reponse(404);
  },
});

console.log(`Page de masquage : http://127.0.0.1:${serveur.port}/`);
