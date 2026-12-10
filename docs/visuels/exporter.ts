/*
 * Rend chaque visuel HTML de ce dossier en PNG, à côté de sa source.
 *   bun docs/visuels/exporter.ts
 * Navigateur : Edge par défaut sous Windows, ou le chemin de la variable NAVIGATEUR (Chrome, Chromium).
 * Taille : la balise <meta name="taille" content="1200x720"> de chaque page, rendue en densité 2.
 */
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';

const EDGE_WINDOWS = String.raw`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`;
const navigateur = process.env['NAVIGATEUR'] ?? EDGE_WINDOWS;
if (!existsSync(navigateur)) {
  throw new Error(`Navigateur introuvable : ${navigateur}. Donnez le chemin de Chrome ou Edge dans NAVIGATEUR.`);
}

const dossier = import.meta.dir;
const pages = readdirSync(dossier).filter((nom) => nom.endsWith('.html'));

for (const page of pages) {
  const source = path.join(dossier, page);
  const taille = /<meta name="taille" content="(\d+)x(\d+)">/.exec(await Bun.file(source).text());
  if (taille === null) {
    throw new Error(`${page} : balise <meta name="taille" content="LxH"> absente`);
  }
  const [, largeur, hauteur] = taille;
  const sortie = source.replace(/\.html$/, '.png');
  const rendu = Bun.spawnSync([
    navigateur,
    '--headless=new',
    `--user-data-dir=${path.join(tmpdir(), 'visuels-navigateur')}`,
    '--disable-gpu',
    '--hide-scrollbars',
    '--force-device-scale-factor=2',
    `--window-size=${largeur},${hauteur}`,
    '--virtual-time-budget=6000',
    `--screenshot=${sortie}`,
    pathToFileURL(source).href,
  ]);
  if (!existsSync(sortie) || rendu.exitCode !== 0) {
    throw new Error(`${page} : rendu échoué (code ${rendu.exitCode})\n${rendu.stderr.toString()}`);
  }
  console.log(`${page} -> ${path.basename(sortie)}`);
}
