/* Ce que les deux hooks demandent au poste : dossier du garde, navigateur, presse-papiers, empreinte. */
import { appendFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export class ErreurDuGarde extends Error {
  override readonly name = 'ErreurDuGarde';
}

export const DELAI_PAGE_S = 300;
export const DELAI_SERVEUR_MS = 305_000;

const variable = (nom: string): string | undefined => {
  const valeur = process.env[nom];
  return valeur === undefined || valeur === '' ? undefined : valeur;
};

/** GARDE_IMAGES_DOSSIER, sinon ~/.claude/garde-images. */
export const dossierDuGarde = (): string =>
  variable('GARDE_IMAGES_DOSSIER') ?? path.join(os.homedir(), '.claude', 'garde-images');

export const dossierDesRelues = (): string => path.join(dossierDuGarde(), 'relues');

export const empreinteDe = (octets: Uint8Array): string =>
  new Bun.CryptoHasher('sha256').update(octets).digest('hex');

/** GARDE_IMAGES_SANS_NAVIGATEUR=<fichier> : l'adresse y est ajoutée au lieu d'ouvrir le navigateur (bancs). */
export const ouvrirLaPage = (url: string): void => {
  const fichier = variable('GARDE_IMAGES_SANS_NAVIGATEUR');
  if (fichier !== undefined) {
    appendFileSync(fichier, `${url}\n`);
    return;
  }
  const lancement = Bun.spawnSync(['cmd', '/c', 'start', '', url], {
    stdout: 'ignore',
    stderr: 'ignore',
  });
  if (lancement.exitCode !== 0) {
    throw new ErreurDuGarde(`ouverture de la page dans le navigateur : code ${lancement.exitCode}`);
  }
};

/** GARDE_IMAGES_SANS_PRESSE_PAPIERS=<fichier> : le texte y est écrit au lieu du presse-papiers (bancs). */
export const copier = (texte: string): void => {
  const fichier = variable('GARDE_IMAGES_SANS_PRESSE_PAPIERS');
  if (fichier !== undefined) {
    writeFileSync(fichier, texte);
    return;
  }
  /* Le texte passe par un fichier : l'entrée standard de PowerShell ne garde pas les accents. */
  const provisoire = path.join(os.tmpdir(), `garde-images-${process.pid}.txt`);
  writeFileSync(provisoire, texte);
  try {
    const copie = Bun.spawnSync(
      [
        'powershell',
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        'Set-Clipboard -Value ([IO.File]::ReadAllText($env:GARDE_IMAGES_A_COPIER))',
      ],
      {
        env: { ...process.env, GARDE_IMAGES_A_COPIER: provisoire },
        stdout: 'ignore',
        stderr: 'ignore',
      },
    );
    if (copie.exitCode !== 0) {
      throw new ErreurDuGarde(`copie dans le presse-papiers : code ${copie.exitCode}`);
    }
  } finally {
    rmSync(provisoire, { force: true });
  }
};

export const champs = (valeur: unknown, nom: string): Readonly<Record<string, unknown>> => {
  if (typeof valeur !== 'object' || valeur === null || Array.isArray(valeur)) {
    throw new ErreurDuGarde(`entrée du hook : « ${nom} » n'est pas un objet`);
  }
  return Object.fromEntries(Object.entries(valeur));
};

/* Seuls les messages du garde sont repris : une autre erreur peut citer un chemin ou un contenu. */
export const raisonDe = (erreur: unknown): string => {
  if (erreur instanceof ErreurDuGarde) {
    return erreur.message;
  }
  return erreur instanceof Error ? erreur.name : 'erreur sans message';
};
