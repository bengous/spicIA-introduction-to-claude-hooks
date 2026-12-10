/* La page de masquage : montre chaque image, laisse tracer des aplats noirs, annonce la décision. */
import type { ImageARelire, VueImage } from './contrat.ts';
import type { Point, Zone } from './zones.ts';
import { versImage, zoneEntre } from './zones.ts';

interface Planche {
  readonly image: ImageARelire;
  readonly source: ImageBitmap;
  readonly toile: HTMLCanvasElement;
  readonly trait: CanvasRenderingContext2D;
  readonly cadre: HTMLElement;
  readonly zones: Array<Zone>;
}

interface Trace {
  readonly planche: Planche;
  readonly pointeur: number;
  readonly depart: Point;
}

/** « envoi » : la décision est partie, plus rien ne se trace ni ne se retire tant que le garde n'a pas répondu. */
type Etat = 'edition' | 'envoi' | 'finie';

type Annonce = 'acceptee' | 'refusee' | 'close';

const SECONDE_MS = 1000;
const PAS_DU_COMPTE_MS = 250;
const PRESSE_S = 30;
const MINUTE_S = 60;
const ACCEPTEE = 204;
const DEJA_DECIDEE = 409;
const EPAISSEUR_DU_BROUILLON = 2;
const BOUTONS = ['valider', 'tel-quel', 'annuler', 'defaire', 'effacer'] as const;

const parId = (id: string): HTMLElement => {
  const element = document.getElementById(id);
  if (element === null) {
    throw new Error(`page : élément #${id} absent`);
  }
  return element;
};

const boutonParId = (id: string): HTMLButtonElement => {
  const element = parId(id);
  if (!(element instanceof HTMLButtonElement)) {
    throw new TypeError(`page : #${id} n'est pas un bouton`);
  }
  return element;
};

const accorder = (nombre: number, mot: string): string => `${nombre} ${mot}${nombre > 1 ? 's' : ''}`;

const messageDe = (erreur: unknown): string =>
  erreur instanceof Error ? erreur.message : 'erreur sans message';

const dessiner = (planche: Planche, brouillon: Zone | null): void => {
  const { trait, toile } = planche;
  trait.clearRect(0, 0, toile.width, toile.height);
  trait.drawImage(planche.source, 0, 0);
  trait.fillStyle = '#000000';
  for (const zone of planche.zones) {
    trait.fillRect(zone.x, zone.y, zone.largeur, zone.hauteur);
  }
  if (brouillon !== null) {
    const echelle = toile.width / toile.getBoundingClientRect().width;
    trait.fillStyle = 'rgba(0, 0, 0, 0.6)';
    trait.fillRect(brouillon.x, brouillon.y, brouillon.largeur, brouillon.hauteur);
    trait.lineWidth = EPAISSEUR_DU_BROUILLON * echelle;
    trait.strokeStyle = '#ff7a1a';
    trait.strokeRect(brouillon.x, brouillon.y, brouillon.largeur, brouillon.hauteur);
  }
};

const pointDe = (planche: Planche, evenement: PointerEvent): Point => {
  const cadre = planche.toile.getBoundingClientRect();
  return versImage(
    { x: evenement.clientX, y: evenement.clientY },
    { gauche: cadre.left, haut: cadre.top, largeur: cadre.width, hauteur: cadre.height },
    { largeur: planche.toile.width, hauteur: planche.toile.height },
  );
};

const charger = async (image: ImageARelire, rang: number, total: number): Promise<Planche> => {
  const reponse = await fetch(`image/${image.id}`);
  if (!reponse.ok) {
    throw new Error(`image ${rang + 1} : le garde a répondu ${reponse.status}`);
  }
  const source = await createImageBitmap(await reponse.blob());
  if (source.width !== image.largeur || source.height !== image.hauteur) {
    throw new Error(
      `image ${rang + 1} : le navigateur la lit en ${source.width} × ${source.height} px, le garde l'annonce en ${image.largeur} × ${image.hauteur} px`,
    );
  }
  const toile = document.createElement('canvas');
  toile.width = source.width;
  toile.height = source.height;
  toile.dataset['image'] = String(image.id);
  toile.setAttribute('role', 'img');
  toile.setAttribute(
    'aria-label',
    `Image ${rang + 1} sur ${total} : trace un rectangle à la souris sur ce qui doit être masqué`,
  );
  const trait = toile.getContext('2d');
  if (trait === null) {
    throw new Error(`image ${rang + 1} : ce navigateur ne sait pas la dessiner sur un canvas`);
  }
  const legende = document.createElement('figcaption');
  legende.textContent = `Image ${rang + 1} sur ${total} · ${source.width} × ${source.height} px`;
  const cadre = document.createElement('figure');
  cadre.append(legende, toile);
  return { image, source, toile, trait, cadre, zones: [] };
};

const enBase64 = async (blob: Blob): Promise<string> => {
  const octets = new Uint8Array(await blob.arrayBuffer());
  let binaire = '';
  for (const octet of octets) {
    binaire += String.fromCodePoint(octet);
  }
  return btoa(binaire);
};

const exporter = async (planche: Planche): Promise<string> => {
  dessiner(planche, null);
  const blob = await new Promise<Blob | null>((rendre) => {
    planche.toile.toBlob(rendre, 'image/png');
  });
  if (blob === null) {
    throw new Error(
      `l'image ${planche.toile.width} × ${planche.toile.height} px n'a pas pu être encodée par ce navigateur`,
    );
  }
  return await enBase64(blob);
};

const ouvrir = (vue: VueImage, planches: ReadonlyArray<Planche>, debut: number): void => {
  const ajouts: Array<Planche> = [];
  const lImage = planches.length > 1 ? 'les images' : "l'image";
  const ceQuiAttend = planches.length > 1 ? 'ces images' : 'cette image';
  let trace: Trace | null = null;
  let etat: Etat = 'edition';

  const montrer = (): void => {
    const zones = ajouts.length;
    const intactes = planches.filter((planche) => planche.zones.length === 0).length;
    parId('compte').textContent =
      zones === 0
        ? 'Aucune zone masquée'
        : `${accorder(zones, 'zone')} ${zones > 1 ? 'masquées' : 'masquée'}${intactes > 0 ? ` · ${accorder(intactes, 'image')} sans retouche` : ''}`;
    const enEdition = etat === 'edition';
    boutonParId('defaire').disabled = !enEdition || zones === 0;
    boutonParId('effacer').disabled = !enEdition || zones === 0;
    boutonParId('valider').disabled = !enEdition || zones === 0;
    boutonParId('tel-quel').disabled = !enEdition;
    boutonParId('annuler').disabled = !enEdition;
    boutonParId('valider').textContent =
      zones === 0 ? 'Masquer et envoyer' : `Masquer ${accorder(zones, 'zone')} et envoyer`;
  };

  const finir = (titre: string, texte: string): void => {
    if (etat === 'finie') {
      return;
    }
    etat = 'finie';
    parId('travail').hidden = true;
    parId('pied').hidden = true;
    parId('fin-titre').textContent = titre;
    parId('fin-texte').textContent = texte;
    parId('fin').hidden = false;
    parId('fin-titre').focus();
  };

  const abandonnerLeTrace = (): void => {
    if (trace !== null) {
      dessiner(trace.planche, null);
      trace = null;
    }
  };

  const defaire = (): void => {
    if (etat !== 'edition') {
      return;
    }
    abandonnerLeTrace();
    const planche = ajouts.pop();
    if (planche !== undefined) {
      planche.zones.pop();
      dessiner(planche, null);
      montrer();
    }
  };

  const toutRetirer = (): void => {
    if (etat !== 'edition') {
      return;
    }
    abandonnerLeTrace();
    ajouts.length = 0;
    for (const planche of planches) {
      planche.zones.length = 0;
      dessiner(planche, null);
    }
    montrer();
  };

  /** Vrai si la décision peut partir ; dès lors plus rien ne se trace ni ne se retire. */
  const passerALEnvoi = (): boolean => {
    if (etat !== 'edition') {
      return false;
    }
    abandonnerLeTrace();
    etat = 'envoi';
    parId('alerte').textContent = '';
    montrer();
    return true;
  };

  const revenirALEdition = (alerte: string): void => {
    if (etat === 'envoi') {
      etat = 'edition';
      parId('alerte').textContent = alerte;
      montrer();
    }
  };

  const annoncer = async (decision: object): Promise<Annonce> => {
    let statut: number;
    try {
      const reponse = await fetch('decision', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(decision),
      });
      statut = reponse.status;
    } catch (error) {
      console.error('décision sans réponse du garde', error);
      finir(
        'État inconnu',
        `Le garde n'a pas répondu à la décision : elle a pu être reçue ou non. Regarde dans Claude ce qu'il est advenu de ${ceQuiAttend}.`,
      );
      return 'close';
    }
    if (statut === ACCEPTEE) {
      return 'acceptee';
    }
    if (statut === DEJA_DECIDEE) {
      finir('Déjà décidé', `Une décision a déjà été prise pour ${ceQuiAttend}.`);
      return 'close';
    }
    revenirALEdition(
      `Le garde a refusé la décision (réponse ${statut}) : rien n'est parti. Réessaie, ou annule.`,
    );
    return 'refusee';
  };

  const masquerEtEnvoyer = async (): Promise<void> => {
    if (ajouts.length === 0 || !passerALEnvoi()) {
      return;
    }
    const zones = ajouts.length;
    const intactes = planches.filter((planche) => planche.zones.length === 0).length;
    let images: ReadonlyArray<object>;
    try {
      images = await Promise.all(
        planches.map(async (planche) => ({
          id: planche.image.id,
          zones: planche.zones.length,
          png: await exporter(planche),
        })),
      );
    } catch (error) {
      console.error('export impossible', error);
      revenirALEdition(`Rien n'est parti : ${messageDe(error)}. Tu peux annuler.`);
      return;
    }
    if ((await annoncer({ sorte: 'masquer', images })) === 'acceptee') {
      finir(
        'Envoyé, masqué',
        `Claude reçoit ${accorder(planches.length - intactes, 'image')} avec ${accorder(zones, 'zone')} en aplat noir${intactes > 0 ? `, et ${accorder(intactes, 'image')} sans retouche` : ''}. Tu peux fermer cet onglet.`,
      );
    }
  };

  const decider = async (sorte: string, titre: string, texte: string): Promise<void> => {
    if (passerALEnvoi() && (await annoncer({ sorte })) === 'acceptee') {
      finir(titre, texte);
    }
  };

  for (const planche of planches) {
    const { toile } = planche;
    toile.addEventListener('pointerdown', (evenement) => {
      if (etat !== 'edition' || trace !== null || evenement.button !== 0) {
        return;
      }
      toile.setPointerCapture(evenement.pointerId);
      trace = { planche, pointeur: evenement.pointerId, depart: pointDe(planche, evenement) };
    });
    toile.addEventListener('pointermove', (evenement) => {
      if (trace?.planche === planche && trace.pointeur === evenement.pointerId) {
        dessiner(planche, zoneEntre(trace.depart, pointDe(planche, evenement)));
      }
    });
    toile.addEventListener('pointerup', (evenement) => {
      if (trace?.planche !== planche || trace.pointeur !== evenement.pointerId) {
        return;
      }
      const zone = zoneEntre(trace.depart, pointDe(planche, evenement));
      trace = null;
      if (zone !== null) {
        planche.zones.push(zone);
        ajouts.push(planche);
      }
      dessiner(planche, null);
      montrer();
    });
    const abandonnerCePointeur = (evenement: PointerEvent): void => {
      if (trace?.pointeur === evenement.pointerId) {
        abandonnerLeTrace();
      }
    };
    toile.addEventListener('pointercancel', abandonnerCePointeur);
    toile.addEventListener('lostpointercapture', abandonnerCePointeur);
  }

  boutonParId('defaire').addEventListener('click', defaire);
  boutonParId('effacer').addEventListener('click', toutRetirer);
  boutonParId('valider').addEventListener('click', () => {
    void masquerEtEnvoyer();
  });
  boutonParId('tel-quel').addEventListener('click', () => {
    void decider(
      'envoyer-telle-quelle',
      'Envoyé tel quel',
      `Claude reçoit ${lImage} sans retouche. Tu peux fermer cet onglet.`,
    );
  });
  boutonParId('annuler').addEventListener('click', () => {
    void decider(
      'annuler',
      'Annulé',
      `Rien n'est parti : Claude n'a pas reçu ${lImage}. Tu peux fermer cet onglet.`,
    );
  });
  document.addEventListener('keydown', (evenement) => {
    const annuleUnGeste =
      evenement.key === 'Escape' ||
      ((evenement.ctrlKey || evenement.metaKey) &&
        !evenement.shiftKey &&
        evenement.key.toLowerCase() === 'z');
    if (!annuleUnGeste) {
      return;
    }
    evenement.preventDefault();
    if (trace !== null) {
      abandonnerLeTrace();
    } else if (evenement.key !== 'Escape') {
      defaire();
    }
  });

  const compter = (): void => {
    if (etat === 'finie') {
      return;
    }
    const restant = Math.max(0, vue.delaiS - (performance.now() - debut) / SECONDE_MS);
    const secondes = Math.ceil(restant);
    parId('reste').textContent =
      secondes > MINUTE_S
        ? `Il reste ${Math.floor(secondes / MINUTE_S)} min ${String(secondes % MINUTE_S).padStart(2, '0')} s`
        : `Il reste ${secondes} s`;
    parId('barre').style.transform = `scaleX(${restant / vue.delaiS})`;
    parId('barre').classList.toggle('presse', restant <= PRESSE_S);
    if (restant <= 0 && etat === 'edition') {
      finir(
        'Temps écoulé',
        `Sans réponse en ${accorder(Math.round(vue.delaiS), 'seconde')}, rien n'est parti : Claude n'a pas reçu ${lImage}. Redemande dans Claude pour rouvrir cette page.`,
      );
      return;
    }
    setTimeout(compter, PAS_DU_COMPTE_MS);
  };

  if (planches.length > 1) {
    const titre = `Avant que Claude voie ces ${planches.length} images`;
    parId('titre').textContent = titre;
    document.title = titre;
  }
  montrer();
  compter();
};

const estUneImageARelire = (recu: unknown): recu is ImageARelire =>
  typeof recu === 'object' &&
  recu !== null &&
  'id' in recu &&
  typeof recu.id === 'number' &&
  'largeur' in recu &&
  typeof recu.largeur === 'number' &&
  'hauteur' in recu &&
  typeof recu.hauteur === 'number';

const lireVue = (recu: unknown): VueImage => {
  if (
    typeof recu !== 'object' ||
    recu === null ||
    !('mode' in recu) ||
    recu.mode !== 'image' ||
    !('images' in recu) ||
    !Array.isArray(recu.images) ||
    recu.images.length === 0 ||
    !recu.images.every(estUneImageARelire) ||
    !('delaiS' in recu) ||
    typeof recu.delaiS !== 'number' ||
    !(recu.delaiS > 0)
  ) {
    throw new TypeError("la vue reçue du garde n'est pas celle d'une image");
  }
  return { mode: 'image', images: recu.images, delaiS: recu.delaiS };
};

const demarrer = async (): Promise<void> => {
  const debut = performance.now();
  const reponse = await fetch(`vue${location.search}`);
  if (!reponse.ok) {
    throw new Error(`le garde a répondu ${reponse.status} : cette page ne correspond plus à une image en attente`);
  }
  const vue = lireVue(await reponse.json());
  const planches = await Promise.all(
    vue.images.map(async (image, rang) => await charger(image, rang, vue.images.length)),
  );
  for (const planche of planches) {
    parId('planches').append(planche.cadre);
    dessiner(planche, null);
  }
  ouvrir(vue, planches, debut);
};

try {
  await demarrer();
} catch (error) {
  console.error("la page de masquage n'a pas pu s'ouvrir", error);
  parId('travail').hidden = true;
  parId('pied').hidden = true;
  parId('fin-titre').textContent = "La page n'a pas pu s'ouvrir";
  parId('fin-texte').textContent =
    `Rien n'est parti : sans décision, l'image reste bloquée. Raison : ${messageDe(error)}.`;
  parId('fin').hidden = false;
}
