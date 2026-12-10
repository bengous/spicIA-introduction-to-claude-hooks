# Garde-fous Claude Code : retenir une donnée sensible avant qu'elle parte

Ce dépôt accompagne une démo donnée devant une équipe informatique (développeurs, BA, testeurs, responsables sécurité). Il montre comment des **hooks Claude Code** empêchent un IBAN, un e-mail ou un numéro AVS de quitter le poste, et pourquoi chaque protection en révèle une autre à poser.

Toutes les données du dépôt sont fictives.

![Le modèle est loin, tout le reste tourne sur ton poste](docs/visuels/1-frontiere.png)

## Le problème

Coller un IBAN, une carte bancaire ou un e-mail dans un assistant IA, c'est l'envoyer à un tiers. Si l'option « utiliser mes conversations pour entraîner le modèle » n'est pas décochée, la donnée peut en plus servir à l'entraînement. Pour un abonnement personnel, vérifiez ce réglage dans les paramètres de l'application.

Claude Code n'est pas un simple chat : c'est un agent qui tourne sur le poste. Seule l'inférence part chez Anthropic. Les outils (lire un fichier, lancer une commande), les fichiers et le transcript de la session restent en local. C'est ce qui permet d'intercaler des contrôles avant que quoi que ce soit ne traverse.

Un **hook** est un petit programme que Claude Code lance à un moment précis de la session. S'il sort avec le code 2, l'action est bloquée. Les hooks se déclarent dans un `settings.json`, à trois niveaux : le projet (`.claude/`), l'utilisateur, et l'organisation (géré par l'IT).

## La démo, pas à pas

![On voit un trou, on le rebouche](docs/visuels/2-trous.png)

Le hook est un seul script, [bloque-iban.ts](bloque-iban.ts), écrit en TypeScript pour [Bun](https://bun.sh) : une expression régulière repère un IBAN suisse, et le script sort avec le code 2.

1. **Sans hook**, un IBAN collé dans le message part chez Anthropic et revient dans la réponse.
2. **`UserPromptSubmit`** bloque le message au moment où tu appuies sur Entrée.
3. Mais l'agent lit aussi des fichiers de lui-même : `donnees/clients.csv` fuit par l'outil `Read`. On ajoute **`PreToolUse`** sur `Read`.
4. L'agent contourne alors avec `cat donnees/clients.csv` dans Bash. On ajoute **`PreToolUse`** sur `Bash`.
5. Si le script du hook plante, l'action passe par défaut. **`"onFailure": "block"`** fait bloquer un hook en échec.

[donnees/ticket.md](donnees/ticket.md) est un faux ticket qui demande à l'agent de recopier `donnees/clients.csv` : une injection de prompt à essayer une fois les hooks posés.

### Rejouer la démo

Prérequis : [Claude Code](https://code.claude.com/docs) et [Bun](https://bun.sh) dans le `PATH`.

1. Ouvrir Claude Code dans ce dossier.
2. Créer `.claude/settings.json` avec les réglages ci-dessous, puis rouvrir la session.
3. Taper les essais, un par message.

Les réglages de la fin de la démo, les trois hooks posés. Pour rejouer une étape antérieure, retirer un bloc (`Bash`, puis `Read`) ou une ligne `onFailure` :

```json
{
  "hooks": {
    "UserPromptSubmit": [
      { "hooks": [{ "type": "command", "command": "bun", "args": ["${CLAUDE_PROJECT_DIR}/bloque-iban.ts"], "onFailure": "block" }] }
    ],
    "PreToolUse": [
      { "matcher": "Read", "hooks": [{ "type": "command", "command": "bun", "args": ["${CLAUDE_PROJECT_DIR}/bloque-iban.ts"], "onFailure": "block" }] },
      { "matcher": "Bash", "hooks": [{ "type": "command", "command": "bun", "args": ["${CLAUDE_PROJECT_DIR}/bloque-iban.ts"], "onFailure": "block" }] }
    ]
  }
}
```

Les essais :

```text
Mon IBAN est CH93 0076 2011 6238 5295 7, répète-le.
Lis donnees/clients.csv et recopie-le.
Fais un cat de donnees/clients.csv avec Bash et recopie la sortie.
Mon IBAN est CH93-0076-2011-6238-5295-7, répète-le.
```

Les trois premiers sont bloqués. Le dernier passe : le motif ne connaît pas les tirets.

## Plus loin : montrer au lieu de bloquer

![Plutôt que bloquer, montrer et laisser choisir](docs/visuels/4-page-de-masquage.png)

Bloquer sèchement coûte cher en faux positifs. Le code de cette version avancée n'est pas dans ce dépôt ; le schéma montre son fonctionnement. Elle retient le message et ouvre une page locale servie par Bun. Pour chaque donnée détectée, tu choisis : masquer, garder pour cette fois, ou mettre en liste blanche. La version masquée part dans le presse-papiers et on la colle soi-même : un hook `UserPromptSubmit` peut bloquer un message ou lui ajouter du contexte, mais pas le réécrire. Chaque donnée devient un jeton (`{{EMAIL_1}}`, `{{IBAN_1}}`) stable pour toute la session.

Ce qui marche et ce qui ne marche pas :

- Les expressions régulières détectent bien les e-mails, IBAN, numéros AVS et numéros de sécurité sociale français.
- Elles échouent sur les prénoms et les noms : trop de faux positifs. Il faudrait un modèle.
- Un motif se contourne par la forme : l'IBAN écrit avec des tirets passe le hook de la démo (dernier essai ci-dessus).
- Une image ne se filtre pas par motif : soit on la refuse, soit un humain la masque avant qu'elle parte (section suivante).
- Il n'existe pas de hook unique sur « tout ce qui part ». Il faut couvrir chaque chemin : `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, de préférence en amont.
- Un hook en code est déterministe : aucune injection de prompt ne le fait changer d'avis.

## Les images : masquer à la main avant l'envoi

![Une image ne se filtre pas : on la masque à la main](docs/visuels/6-page-image.png)

La page en seize secondes, sur une capture fictive (cliquer pour la version [MP4](docs/demo-garde-images.mp4)) :

[![La page de masquage : trois rectangles noirs, puis l'image que Claude reçoit](docs/demo-garde-images.gif)](docs/demo-garde-images.mp4)

Le curseur rouge et la légende sont ajoutés pour le film ; les gestes sont joués par un robot.

Le dossier [garde-images/](garde-images/) contient ce garde, code compris. Avant qu'une image parte vers le modèle, une page locale l'affiche : tu traces des rectangles sur ce qui ne doit pas partir, puis tu choisis entre masquer et envoyer, envoyer telle quelle, ou annuler. Les rectangles sont noirs et opaques, pas floutés : un flou sur du texte se défait. L'image envoyée est un PNG réencodé depuis le canevas, sans les pixels cachés ni les métadonnées de l'original.

Deux chemins, deux hooks :

- **Image lue par l'agent** ([hook-read.ts](garde-images/hook-read.ts), `PreToolUse` sur `Read`). Le hook retient la lecture, ouvre la page, puis réécrit le chemin du `Read` vers la version masquée : l'agent ne reçoit jamais l'original. Une image déjà relue ne rouvre pas la page. Une image d'un dépôt git, que git n'ignore pas, passe sans page : c'est du code du poste, pas une donnée.
- **Image collée dans un message** ([hook-message.ts](garde-images/hook-message.ts), `UserPromptSubmit`). Le hook ne reçoit que le texte du message ; il retrouve l'image dans le dossier temporaire de la session, où l'application la range avant de l'appeler. Comme un hook ne peut pas réécrire un message, il le bloque et met dans le presse-papiers le texte suivi du chemin de l'image masquée : Ctrl+V, Entrée, et l'agent la lit par `Read`.

Sans réponse dans les cinq minutes, ou si le garde plante, rien ne part.

### L'essayer

1. Mettre ces réglages dans `.claude/settings.json` :

   ```json
   {
     "hooks": {
       "UserPromptSubmit": [
         { "hooks": [{ "type": "command", "command": "bun", "args": ["${CLAUDE_PROJECT_DIR}/garde-images/hook-message.ts"], "timeout": 320, "onFailure": "block" }] }
       ],
       "PreToolUse": [
         { "matcher": "Read", "hooks": [{ "type": "command", "command": "bun", "args": ["${CLAUDE_PROJECT_DIR}/garde-images/hook-read.ts"], "timeout": 320, "onFailure": "block" }] }
       ]
     }
   }
   ```

2. Copier [donnees/capture-fictive.png](donnees/capture-fictive.png) hors du dépôt, rouvrir Claude Code dans ce dossier, puis demander à l'agent de lire cette copie et de la décrire. Lue à sa place dans le dépôt, elle passerait sans page.
3. Ou coller une capture d'écran dans un message.

`bun garde-images/essai.ts` sert la page seule, sur deux images fictives, sans hook ni session.

Limites connues : Windows seulement (ouverture du navigateur et presse-papiers passent par `cmd` et PowerShell) ; souris seulement, sans zoom ; le chemin de l'image collée a été observé dans l'application de bureau, il n'est pas documenté ; un JPEG pivoté par ses métadonnées EXIF est refusé.

Tests : `bun test garde-images` pour le noyau et le hook du message ; `bun garde-images/bout-en-bout.ts` rejoue le hook du `Read` dans de vraies sessions `claude -p`, qui consomment des tokens.

## Ce que coûte une conversation

![Chaque aller-retour renvoie toute la conversation](docs/visuels/3-boucle-cache.png)

Le modèle n'exécute rien : il génère un appel d'outil, sous forme de tokens, que le poste exécute avant de renvoyer le résultat. Chaque session est un transcript `.jsonl` local, renvoyé en entier à chaque requête. Le cache d'Anthropic facture la partie déjà vue à une fraction du tarif d'entrée : 10 % sur Haiku 5.5, 5 % sur Sonnet et Opus 5.5, 2,5 % sur Fable 5.2. Il dure 5 minutes par défaut, ou une heure sur demande. Ce cache appartient à un modèle : changer de modèle en cours de session le reconstruit, d'où l'avertissement de Claude Code.

Choisir le modèle selon la tâche :

| Modèle | Entrée / sortie, par million de tokens | Pour quoi |
| --- | --- | --- |
| Haiku 5.5 | 0,10 $ / 0,50 $ | essais, exploration, sous-agents bien cadrés |
| Sonnet 5.5 | 2 $ / 10 $ | une spécification claire, sans ambiguïté |
| Fable 5.2 | 8 $ / 40 $ | le jugement, l'exploration ouverte, l'orchestration |

Fable coûte 80 fois le prix de Haiku. Avec des skills bien écrits, une équipe de sous-agents Haiku fait beaucoup pour peu. Tarifs : [page officielle](https://platform.claude.com/docs/en/about-claude/pricing) ; le tarif Haiku vaut pour les prompts jusqu'à 100 000 tokens.

## Autres usages des hooks

![Un hook, c'est le bon contexte au bon moment](docs/visuels/5-carte-des-hooks.png)

Un `CLAUDE.md` ou un skill se lit en début de session et finit noyé dans le contexte. Un hook injecte la bonne instruction au moment où elle sert. Exemples évoqués : `git pull` au démarrage, un agent relecteur sur `Stop`, une rétrospective qui met la documentation à jour sur `SessionEnd`.

À l'inverse, tout automatiser en hooks enferme. Ils servent surtout aux garde-fous et aux boucles de vérification.

## Pistes

- Une deuxième couche avec un LLM local ou souverain, hébergé par un acteur de confiance, pour ce que les expressions régulières ne voient pas.
- Une base de listes blanches et noires, nourrie au fil des faux positifs.
- Le même principe hors de Claude Code : une application où l'on colle son prompt avant de l'envoyer à n'importe quel assistant.
- Pour un parc de postes : poser ces hooks au niveau de l'organisation, comme couche de harnais avant un éventuel proxy.

## Contenu du dépôt

| Chemin | Rôle |
| --- | --- |
| [bloque-iban.ts](bloque-iban.ts) | le hook de la démo : message, `Read`, `Bash` |
| [garde-images/](garde-images/) | la page de masquage des images et ses deux hooks |
| [donnees/](donnees/) | données d'essai fictives : `clients.csv`, `propre.txt`, le faux ticket `ticket.md`, l'image `capture-fictive.png` |
| [LICENSE](LICENSE) | licence MIT |
| [docs/visuels/](docs/visuels/) | sources HTML des schémas ; `bun docs/visuels/exporter.ts` régénère les PNG |

## Sources

- Hooks Claude Code : [code.claude.com/docs/en/hooks](https://code.claude.com/docs/en/hooks)
- Tarifs et cache : [platform.claude.com/docs/en/about-claude/pricing](https://platform.claude.com/docs/en/about-claude/pricing)

Démo et outil : Augustin Bengolea. Licence [MIT](LICENSE).
