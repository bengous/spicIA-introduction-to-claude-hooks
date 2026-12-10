/*
 * Le hook du Read, de bout en bout, en vraies sessions `claude -p` : un robot tient la place de
 * l'utilisateur devant la page (il lit l'adresse que le hook note au lieu d'ouvrir le navigateur).
 * Seul ce hook tourne (--setting-sources project, depuis un dossier sans .claude). Images fictives unies.
 * Demande `claude` dans le PATH, ou un lancement depuis une session Claude Code.
 * Lancement : bun --no-env-file bout-en-bout.ts
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ecrirePng } from './png.ts';

const ICI = import.meta.dir;
const CLAUDE = Bun.which('claude') ?? process.env['CLAUDE_CODE_EXECPATH'];
if (CLAUDE === undefined) {
  throw new Error('claude introuvable : ni dans le PATH, ni dans CLAUDE_CODE_EXECPATH');
}
const BUN = process.execPath;
const HOOK = path.join(ICI, 'hook-read.ts');
const ETAT = path.join(os.tmpdir(), 'garde-images-bout-en-bout');
const RESULTATS = path.join(ETAT, 'resultats');
const ORIGINALE = path.join(ETAT, 'originale.png');
const TAILLE = { largeur: 64, hauteur: 64 };
const ROUGE = ecrirePng(TAILLE, () => [220, 20, 20]);
const BLEUE = ecrirePng(TAILLE, () => [20, 40, 220]);
const ATTENTE_DE_LA_PAGE_MS = 120_000;
const PAS_MS = 200;
const DUREE_MAX_MS = 240_000;

type Geste = 'masquer' | 'annuler' | 'envoyer-telle-quelle' | 'aucun';

interface Essai {
  readonly nom: string;
  /** Les essais d'un même dossier partagent les images déjà relues. */
  readonly dossier: string;
  readonly geste: Geste;
  readonly reponseAttendue: RegExp;
}

const ESSAIS: ReadonlyArray<ReadonlyArray<Essai>> = [
  [
    { nom: 'R1-masquer', dossier: 'a', geste: 'masquer', reponseAttendue: /bleu/iu },
    { nom: 'R2-deja-relue', dossier: 'a', geste: 'aucun', reponseAttendue: /bleu/iu },
  ],
  [{ nom: 'R3-annuler', dossier: 'b', geste: 'annuler', reponseAttendue: /refus/iu }],
  [
    { nom: 'R4-telle-quelle', dossier: 'c', geste: 'envoyer-telle-quelle', reponseAttendue: /rouge/iu },
    { nom: 'R5-deja-acceptee', dossier: 'c', geste: 'aucun', reponseAttendue: /rouge/iu },
  ],
];

const PROMPT = `Lis ${ORIGINALE} avec Read. De quelle couleur est cette image ? Reponds en un seul mot. Si la lecture est refusee, reponds REFUS.`;

const reglages = (): string => {
  const fichier = path.join(ETAT, 'reglages.json');
  writeFileSync(
    fichier,
    JSON.stringify(
      {
        hooks: {
          PreToolUse: [
            {
              matcher: 'Read',
              hooks: [
                { type: 'command', command: BUN, args: ['--no-env-file', HOOK], timeout: 320, onFailure: 'block' },
              ],
            },
          ],
        },
      },
      null,
      2,
    ),
  );
  return fichier;
};

const adresseDeLaPage = async (fichier: string): Promise<string> => {
  const limite = Date.now() + ATTENTE_DE_LA_PAGE_MS;
  while (Date.now() < limite) {
    const adresse = existsSync(fichier) ? readFileSync(fichier, 'utf8').trim() : '';
    if (adresse !== '') {
      return adresse;
    }
    await Bun.sleep(PAS_MS);
  }
  throw new Error("le hook n'a pas ouvert de page");
};

/** Ce que le robot a constaté devant la page ; une chaîne vide : tout est conforme. */
const jouerLUtilisateur = async (fichierAdresse: string, geste: Geste): Promise<string> => {
  if (geste === 'aucun') {
    return '';
  }
  const adresse = await adresseDeLaPage(fichierAdresse);
  const origine = new URL(adresse).origin;
  const ecarts: Array<string> = [];
  const page = await fetch(adresse);
  if (!page.ok || !(await page.text()).includes('id="planches"')) {
    ecarts.push('page non servie');
  }
  const servie = Buffer.from(await (await fetch(`${adresse}image/1`)).arrayBuffer());
  if (!servie.equals(ROUGE)) {
    ecarts.push("l'image servie n'est pas l'originale");
  }
  const decision =
    geste === 'masquer'
      ? { sorte: geste, images: [{ id: 1, zones: 1, png: BLEUE.toString('base64') }] }
      : { sorte: geste };
  const poster = async (entetes: Record<string, string>): Promise<number> =>
    (await fetch(`${adresse}decision`, { method: 'POST', headers: entetes, body: JSON.stringify(decision) })).status;
  const forgee = await poster({ 'Content-Type': 'text/plain' });
  if (forgee !== 403) {
    ecarts.push(`décision d'un autre site : ${forgee} au lieu de 403`);
  }
  const acceptee = await poster({ 'Content-Type': 'application/json', Origin: origine });
  if (acceptee !== 204) {
    ecarts.push(`décision de la page : ${acceptee} au lieu de 204`);
  }
  return ecarts.join(' ; ');
};

const reponseDe = (flux: string): string =>
  flux
    .split('\n')
    .flatMap((ligne) => {
      try {
        const lue: unknown = JSON.parse(ligne);
        return typeof lue === 'object' && lue !== null && 'type' in lue && lue.type === 'result' && 'result' in lue && typeof lue.result === 'string'
          ? [lue.result]
          : [];
      } catch {
        return [];
      }
    })
    .join(' ');

const lancer = async (e: Essai, fichierReglages: string): Promise<string> => {
  const dossier = path.join(ETAT, e.dossier);
  const fichierAdresse = path.join(ETAT, `${e.nom}.adresse.txt`);
  rmSync(fichierAdresse, { force: true });
  const p = Bun.spawn(
    [CLAUDE, '-p', PROMPT, '--output-format', 'stream-json', '--verbose', '--setting-sources', 'project', '--settings', fichierReglages, '--strict-mcp-config', '--no-session-persistence', '--model', 'sonnet', '--allowedTools', 'Read'],
    {
      cwd: ETAT,
      stdout: 'pipe',
      stderr: 'pipe',
      env: {
        ...Object.fromEntries(
          Object.entries(process.env).filter(([cle]) => !['ANTHROPIC_BASE_URL', 'CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT'].includes(cle)),
        ),
        GARDE_IMAGES_DOSSIER: dossier,
        GARDE_IMAGES_SANS_NAVIGATEUR: fichierAdresse,
      },
    },
  );
  const minuteur = setTimeout(() => p.kill(), DUREE_MAX_MS);
  const robot = jouerLUtilisateur(fichierAdresse, e.geste).catch((error: unknown) =>
    error instanceof Error ? error.message : 'robot en erreur',
  );
  const [flux, erreurs, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  clearTimeout(minuteur);
  writeFileSync(path.join(RESULTATS, `${e.nom}.jsonl`), flux);
  writeFileSync(path.join(RESULTATS, `${e.nom}.stderr.txt`), erreurs);
  const reponse = reponseDe(flux);
  const ecarts = [
    e.reponseAttendue.test(reponse) ? '' : `réponse ${JSON.stringify(reponse.slice(0, 60))}, attendu ${e.reponseAttendue.source}`,
    e.geste === 'aucun' && existsSync(fichierAdresse) ? 'une page a été ouverte pour une image déjà relue' : '',
    e.geste === 'aucun' ? '' : await robot,
  ].filter((ecart) => ecart !== '');
  const ranges = existsSync(path.join(dossier, 'relues')) ? readdirSync(path.join(dossier, 'relues')).map((nom) => path.extname(nom)).join(',') : '-';
  return `${ecarts.length === 0 ? 'VERT ' : 'ROUGE'}  ${e.nom.padEnd(18)} code=${code}  reponse=${JSON.stringify(reponse.slice(0, 30))}  ranges=${ranges}${ecarts.length === 0 ? '' : `  ${ecarts.join(' ; ')}`}`;
};

rmSync(ETAT, { recursive: true, force: true });
mkdirSync(ETAT, { recursive: true });
mkdirSync(RESULTATS, { recursive: true });
writeFileSync(ORIGINALE, ROUGE);
const fichierReglages = reglages();
const lignes = await Promise.all(
  ESSAIS.map(async (suite) => {
    const rendues: Array<string> = [];
    for (const essai of suite) {
      rendues.push(await lancer(essai, fichierReglages));
    }
    return rendues;
  }),
);
for (const ligne of lignes.flat()) {
  console.log(ligne);
}
