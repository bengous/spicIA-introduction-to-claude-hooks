/* Le hook du message, lancé pour de bon : un robot tient la place de l'utilisateur devant la page. */
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ecrirePng } from './png.ts';

const HOOK = path.join(import.meta.dir, 'hook-message.ts');
const SESSION = 'essai-0000';
const TAILLE = { largeur: 32, hauteur: 16 };
const ROUGE = ecrirePng(TAILLE, () => [220, 20, 20]);
const BLEUE = ecrirePng(TAILLE, () => [20, 40, 220]);
const DUREE_MAX_MS = 30_000;
const PAS_MS = 50;

type Geste = 'masquer' | 'annuler' | 'envoyer-telle-quelle';

interface Lieux {
  readonly temp: string;
  readonly garde: string;
  readonly adresse: string;
  readonly pressePapiers: string;
}

const racines: Array<string> = [];
let lieux: Lieux;

beforeEach(() => {
  const racine = mkdtempSync(path.join(os.tmpdir(), 'garde-images-essai-'));
  racines.push(racine);
  lieux = {
    temp: path.join(racine, 'temp'),
    garde: path.join(racine, 'garde'),
    adresse: path.join(racine, 'adresse.txt'),
    pressePapiers: path.join(racine, 'presse-papiers.txt'),
  };
});

afterAll(() => {
  for (const racine of racines) {
    rmSync(racine, { recursive: true, force: true });
  }
});

const coller = (nom: string, octets: Uint8Array): void => {
  const dossier = path.join(lieux.temp, 'claude', 'projet', SESSION, 'images');
  mkdirSync(dossier, { recursive: true });
  writeFileSync(path.join(dossier, nom), octets);
};

const repondre = async (geste: Geste): Promise<void> => {
  const lireAdresse = (): string =>
    existsSync(lieux.adresse) ? readFileSync(lieux.adresse, 'utf8').trim() : '';
  while (!lireAdresse().endsWith('/')) {
    await Bun.sleep(PAS_MS);
  }
  const adresse = lireAdresse();
  const decision =
    geste === 'masquer'
      ? { sorte: geste, images: [{ id: 1, zones: 1, png: BLEUE.toString('base64') }] }
      : { sorte: geste };
  const reponse = await fetch(`${adresse}decision`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: new URL(adresse).origin },
    body: JSON.stringify(decision),
  });
  expect(reponse.status).toBe(204);
};

/** Ce que le hook écrit sur sa sortie ; une chaîne vide : le message part. */
const envoyer = async (prompt: string, geste?: Geste): Promise<string> => {
  rmSync(lieux.adresse, { force: true });
  const hook = Bun.spawn([process.execPath, '--no-env-file', HOOK], {
    stdin: 'pipe',
    stdout: 'pipe',
    stderr: 'pipe',
    env: {
      ...process.env,
      CLAUDE_CODE_TMPDIR: lieux.temp,
      GARDE_IMAGES_DOSSIER: lieux.garde,
      GARDE_IMAGES_SANS_NAVIGATEUR: lieux.adresse,
      GARDE_IMAGES_SANS_PRESSE_PAPIERS: lieux.pressePapiers,
    },
  });
  hook.stdin.write(JSON.stringify({ session_id: SESSION, hook_event_name: 'UserPromptSubmit', prompt }));
  await hook.stdin.end();
  const [sortie] = await Promise.all([
    new Response(hook.stdout).text(),
    geste === undefined ? Promise.resolve() : repondre(geste),
  ]);
  expect(await hook.exited).toBe(0);
  return sortie;
};

const raisonDuBlocage = (sortie: string): string => {
  const lue: unknown = JSON.parse(sortie);
  if (typeof lue !== 'object' || lue === null || !('decision' in lue) || !('reason' in lue)) {
    throw new TypeError('la sortie du hook ne bloque pas le message');
  }
  expect(lue.decision).toBe('block');
  return String(lue.reason);
};

describe('hook du message', () => {
  test('sans image collée, le message part sans page', async () => {
    expect(await envoyer('bonjour')).toBe('');
    expect(existsSync(lieux.adresse)).toBe(false);
  }, DUREE_MAX_MS);

  test("masquer : le message est bloqué, le presse-papiers cite l'image relue", async () => {
    coller('1.png', ROUGE);
    expect(raisonDuBlocage(await envoyer('Que vois-tu ?', 'masquer'))).toContain('presse-papiers');
    const lignes = readFileSync(lieux.pressePapiers, 'utf8').split('\n');
    const relue = lignes.at(-1) ?? '';
    expect(lignes[0]).toBe('Que vois-tu ?');
    expect(lignes[2]).toContain('Read');
    expect(path.dirname(relue)).toBe(path.join(lieux.garde, 'relues'));
    expect(readFileSync(relue).equals(BLEUE)).toBe(true);
  }, DUREE_MAX_MS);

  test('le message collé ensuite part sans rouvrir la page', async () => {
    coller('1.png', ROUGE);
    await envoyer('Que vois-tu ?', 'masquer');
    expect(await envoyer(readFileSync(lieux.pressePapiers, 'utf8'))).toBe('');
    expect(existsSync(lieux.adresse)).toBe(false);
  }, DUREE_MAX_MS);

  test('une seconde image collée rouvre la page pour elle seule', async () => {
    coller('1.png', ROUGE);
    await envoyer('première', 'envoyer-telle-quelle');
    coller('2.png', ROUGE);
    expect(raisonDuBlocage(await envoyer('seconde', 'masquer'))).toContain('presse-papiers');
  }, DUREE_MAX_MS);

  test('envoyer telle quelle : le message part', async () => {
    coller('1.png', ROUGE);
    expect(await envoyer('Que vois-tu ?', 'envoyer-telle-quelle')).toBe('');
    expect(existsSync(lieux.pressePapiers)).toBe(false);
  }, DUREE_MAX_MS);

  test('annuler : le message est bloqué, le suivant part', async () => {
    coller('1.png', ROUGE);
    expect(raisonDuBlocage(await envoyer('Que vois-tu ?', 'annuler'))).toContain('annulé');
    expect(await envoyer('sans image')).toBe('');
  }, DUREE_MAX_MS);

  test("un fichier joint qui n'est pas une image connue bloque le message", async () => {
    coller('1.png', new TextEncoder().encode('<svg></svg>'));
    expect(raisonDuBlocage(await envoyer('Que vois-tu ?'))).toContain('en erreur');
    expect(existsSync(lieux.adresse)).toBe(false);
  }, DUREE_MAX_MS);
});
