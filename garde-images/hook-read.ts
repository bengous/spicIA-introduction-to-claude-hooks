/*
 * Hook PreToolUse du Read : une image ne part vers Claude qu'après la page de masquage.
 *   pas une image (png, jpg, jpeg, gif, webp), absente, ou suivie par git ──► le Read passe
 *   déjà relue (même contenu) ──► version masquée, ou originale si « telle quelle », sans page
 *   sinon ──► page locale
 *       « Masquer et envoyer »  ──► le Read est réécrit vers la version masquée
 *       « Envoyer telle quelle » ──► le Read passe
 *       annulée, sans réponse, ou garde en erreur ──► le Read est refusé
 * Les images relues sont rangées sous GARDE_IMAGES_DOSSIER (sinon ~/.claude/garde-images), nommées
 * par l'empreinte de l'originale. GARDE_IMAGES_SANS_NAVIGATEUR=<fichier> : l'adresse de la page est
 * ajoutée à ce fichier au lieu d'ouvrir le navigateur (bancs).
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { lireImage } from './dimensions.ts';
import {
  champs,
  DELAI_PAGE_S,
  DELAI_SERVEUR_MS,
  dossierDesRelues,
  empreinteDe,
  ErreurDuGarde,
  ouvrirLaPage,
  raisonDe,
} from './poste.ts';
import type { Reponse } from './question.ts';
import { poserQuestion } from './question.ts';
import { construirePage } from './service.ts';

interface Sortie {
  readonly hookSpecificOutput: {
    readonly hookEventName: 'PreToolUse';
    readonly permissionDecision: 'allow' | 'deny';
    readonly permissionDecisionReason?: string;
    readonly updatedInput?: Readonly<Record<string, unknown>>;
    readonly additionalContext?: string;
  };
}

const EXTENSION_D_IMAGE = /\.(?:png|jpe?g|gif|webp)$/iu;
const NON_IGNORE = 1;
const VARIABLES_DE_GIT: ReadonlySet<string> = new Set([
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_PREFIX',
]);

const refuser = (raison: string): Sortie => ({
  hookSpecificOutput: {
    hookEventName: 'PreToolUse',
    permissionDecision: 'deny',
    permissionDecisionReason: `[Garde des images] ${raison}`,
  },
});

const reecrire = (entree: Readonly<Record<string, unknown>>, relue: string, note: string): Sortie => ({
  hookSpecificOutput: {
    hookEventName: 'PreToolUse',
    permissionDecision: 'allow',
    updatedInput: { ...entree, file_path: relue },
    additionalContext: `[Garde des images] ${note} Ne cherche pas à voir ce qui est sous les aplats noirs.`,
  },
});

/** Vrai pour un fichier d'un dépôt git que git n'ignore pas : du code du poste, pas une donnée. */
const suiviParGit = (chemin: string): boolean => {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([nom]) => !VARIABLES_DE_GIT.has(nom)),
  );
  const git = Bun.spawnSync(['git', '-C', path.dirname(chemin), 'check-ignore', '-q', '--', chemin], {
    env,
    stdout: 'ignore',
    stderr: 'ignore',
  });
  return git.exitCode === NON_IGNORE;
};

const selonLaDecision = (
  decision: Reponse,
  entreeOutil: Readonly<Record<string, unknown>>,
  relue: string,
  intacte: string,
): Sortie | null => {
  switch (decision.sorte) {
    case 'masquer': {
      const [masquee] = decision.images;
      if (masquee === undefined) {
        throw new ErreurDuGarde('décision « masquer » sans image');
      }
      writeFileSync(relue, masquee.png);
      return reecrire(
        entreeOutil,
        relue,
        `L'utilisateur a relu cette image et y a masqué ${masquee.zones} zone(s) en aplat noir : tu reçois la version masquée.`,
      );
    }
    case 'envoyer-telle-quelle': {
      writeFileSync(intacte, '');
      return null;
    }
    case 'annuler': {
      return refuser("L'utilisateur a refusé que tu voies cette image. Ne la redemande pas : demande-lui ce qui t'est utile.");
    }
    case 'delai': {
      return refuser("La page de masquage est restée sans réponse : l'image n'est pas partie. Dis-le à l'utilisateur avant de la redemander.");
    }
    default: {
      return decision;
    }
  }
};

const traiter = async (recu: unknown): Promise<Sortie | null> => {
  const entree = champs(recu, 'entrée');
  const entreeOutil = champs(entree['tool_input'], 'tool_input');
  const demande = entreeOutil['file_path'];
  const cwd = entree['cwd'];
  if (typeof demande !== 'string' || typeof cwd !== 'string') {
    throw new ErreurDuGarde('entrée du hook : « file_path » ou « cwd » absent ou non textuel');
  }
  const chemin = path.resolve(cwd, demande);
  const relues = dossierDesRelues();
  const dejaRangee = path.dirname(chemin).toLowerCase() === relues.toLowerCase();
  if (
    !EXTENSION_D_IMAGE.test(chemin) ||
    dejaRangee ||
    !existsSync(chemin) ||
    !statSync(chemin).isFile() ||
    suiviParGit(chemin)
  ) {
    return null;
  }
  const octets = new Uint8Array(readFileSync(chemin));
  const lue = lireImage(octets);
  if (lue === null) {
    return refuser("Ce fichier porte une extension d'image mais n'en est pas une que le garde sait montrer (PNG, JPEG, GIF, WebP).");
  }
  const empreinte = empreinteDe(octets);
  const relue = path.join(relues, `${empreinte}.png`);
  const intacte = path.join(relues, `${empreinte}.telle-quelle`);
  if (existsSync(relue)) {
    return reecrire(entreeOutil, relue, "L'utilisateur a déjà relu cette image : tu reçois sa version masquée.");
  }
  if (existsSync(intacte)) {
    return null;
  }
  mkdirSync(relues, { recursive: true });
  const decision = await poserQuestion(
    {
      images: [{ image: { id: 1, ...lue.taille }, type: lue.type, octets }],
      page: await construirePage(),
      delaiPageS: DELAI_PAGE_S,
      delaiServeurMs: DELAI_SERVEUR_MS,
    },
    ouvrirLaPage,
  );
  return selonLaDecision(decision, entreeOutil, relue, intacte);
};

if (import.meta.main) {
  let sortie: Sortie | null;
  try {
    sortie = await traiter(JSON.parse(await Bun.stdin.text()));
  } catch (error) {
    sortie = refuser(`Le garde est en erreur, l'image n'est pas partie : ${raisonDe(error)}.`);
  }
  if (sortie !== null) {
    process.stdout.write(JSON.stringify(sortie));
  }
}
