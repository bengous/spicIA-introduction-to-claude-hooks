/*
 * Hook UserPromptSubmit : une image collée dans un message ne part vers Claude qu'après la page de
 * masquage. Le hook ne reçoit que le texte ; il retrouve les images dans le dossier temporaire de
 * la session (<temp>\claude\<projet>\<session>\images), où l'app les range avant de l'appeler.
 *   aucune image nouvelle ──► le message part
 *   sinon ──► page locale, toutes les images nouvelles ensemble
 *       « Envoyer telle quelle » ──► le message part
 *       « Masquer et envoyer »  ──► le message est bloqué ; le presse-papiers reçoit le texte suivi
 *                                    du chemin de chaque image relue : Ctrl+V, Entrée
 *       annulée, sans réponse, ou garde en erreur ──► le message est bloqué
 * Un hook ne peut pas réécrire un message, seulement le bloquer : d'où le presse-papiers.
 * Une image déjà montrée dans la page n'y revient pas : <garde>\messages\<session>.txt les retient.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DecisionImage } from './contrat.ts';
import type { ImageLue } from './dimensions.ts';
import { lireImage } from './dimensions.ts';
import {
  champs,
  copier,
  DELAI_PAGE_S,
  DELAI_SERVEUR_MS,
  dossierDesRelues,
  dossierDuGarde,
  empreinteDe,
  ErreurDuGarde,
  ouvrirLaPage,
  raisonDe,
} from './poste.ts';
import { poserQuestion } from './question.ts';
import { construirePage } from './service.ts';

interface Sortie {
  readonly decision: 'block';
  readonly reason: string;
  readonly hookSpecificOutput: {
    readonly hookEventName: 'UserPromptSubmit';
    readonly suppressOriginalPrompt: true;
  };
}

interface ImageCollee {
  /** Nom, taille et date du fichier : ce qui la distingue d'une image déjà montrée. */
  readonly cle: string;
  readonly octets: Uint8Array;
  readonly lue: ImageLue;
}

const SESSION_VALIDE = /^[A-Za-z0-9-]+$/u;

const bloquer = (raison: string): Sortie => ({
  decision: 'block',
  reason: `[Garde des images] ${raison}`,
  hookSpecificOutput: { hookEventName: 'UserPromptSubmit', suppressOriginalPrompt: true },
});

const fichiersDeLaSession = (session: string): ReadonlyArray<string> => {
  const racine = path.join(process.env['CLAUDE_CODE_TMPDIR'] ?? os.tmpdir(), 'claude');
  if (!existsSync(racine)) {
    return [];
  }
  return readdirSync(racine).flatMap((projet) => {
    const dossier = path.join(racine, projet, session, 'images');
    return existsSync(dossier) ? readdirSync(dossier).map((nom) => path.join(dossier, nom)) : [];
  });
};

const cleDe = (fichier: string): string => {
  const etat = statSync(fichier);
  return `${path.basename(fichier)}\t${etat.size}\t${Math.round(etat.mtimeMs)}`;
};

const imagesNouvelles = (session: string, registre: string): ReadonlyArray<ImageCollee> => {
  const montrees = new Set(existsSync(registre) ? readFileSync(registre, 'utf8').split('\n') : []);
  return fichiersDeLaSession(session)
    .map((fichier) => ({ fichier, cle: cleDe(fichier) }))
    .filter(({ cle }) => !montrees.has(cle))
    .map(({ fichier, cle }) => {
      const octets = new Uint8Array(readFileSync(fichier));
      const lue = lireImage(octets);
      if (lue === null) {
        throw new ErreurDuGarde(
          "une image jointe n'est ni PNG, ni JPEG, ni GIF, ni WebP : le garde ne sait pas la montrer",
        );
      }
      return { cle, octets, lue };
    });
};

const aColler = (prompt: string, chemins: ReadonlyArray<string>): string =>
  [
    prompt.trimEnd(),
    '',
    chemins.length > 1
      ? 'Images jointes, relues et masquées par moi. Lis-les avec Read :'
      : 'Image jointe, relue et masquée par moi. Lis-la avec Read :',
    ...chemins,
  ]
    .join('\n')
    .trimStart();

const ranger = (
  decision: Extract<DecisionImage, { sorte: 'masquer' }>,
  images: ReadonlyArray<ImageCollee>,
): ReadonlyArray<string> => {
  const relues = dossierDesRelues();
  mkdirSync(relues, { recursive: true });
  return decision.images.map((masquee) => {
    const originale = images[masquee.id - 1];
    if (originale === undefined) {
      throw new ErreurDuGarde('décision « masquer » sur une image inconnue');
    }
    const chemin = path.join(relues, `${empreinteDe(originale.octets)}.png`);
    writeFileSync(chemin, masquee.png);
    return chemin;
  });
};

const traiter = async (recu: unknown): Promise<Sortie | null> => {
  const entree = champs(recu, 'entrée');
  const session = entree['session_id'];
  const prompt = entree['prompt'];
  if (typeof session !== 'string' || !SESSION_VALIDE.test(session) || typeof prompt !== 'string') {
    throw new ErreurDuGarde('entrée du hook : « session_id » ou « prompt » absent ou de forme inattendue');
  }
  const registre = path.join(dossierDuGarde(), 'messages', `${session}.txt`);
  const images = imagesNouvelles(session, registre);
  if (images.length === 0) {
    return null;
  }
  const decision = await poserQuestion(
    {
      images: images.map((image, rang) => ({
        image: { id: rang + 1, ...image.lue.taille },
        type: image.lue.type,
        octets: image.octets,
      })),
      page: await construirePage(),
      delaiPageS: DELAI_PAGE_S,
      delaiServeurMs: DELAI_SERVEUR_MS,
    },
    ouvrirLaPage,
  );
  if (decision.sorte === 'delai') {
    return bloquer("La page de masquage est restée sans réponse : rien n'est parti. Renvoie le message pour la rouvrir.");
  }
  mkdirSync(path.dirname(registre), { recursive: true });
  appendFileSync(registre, images.map((image) => `${image.cle}\n`).join(''));
  switch (decision.sorte) {
    case 'envoyer-telle-quelle': {
      return null;
    }
    case 'annuler': {
      return bloquer("Message annulé depuis la page : rien n'est parti.");
    }
    case 'masquer': {
      copier(aColler(prompt, ranger(decision, images)));
      return bloquer(
        "La version à envoyer est dans le presse-papiers : Ctrl+V puis Entrée, sans rejoindre l'image. L'original n'est pas parti.",
      );
    }
    default: {
      return decision;
    }
  }
};

if (import.meta.main) {
  let sortie: Sortie | null;
  try {
    sortie = await traiter(JSON.parse(await Bun.stdin.text()));
  } catch (error) {
    sortie = bloquer(`Le garde est en erreur, rien n'est parti : ${raisonDe(error)}.`);
  }
  if (sortie !== null) {
    process.stdout.write(JSON.stringify(sortie));
  }
}
