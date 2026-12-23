'use strict';
/**
 * Registre des outils (« briques ») du portail.
 *
 * Pour AJOUTER un outil :
 *   1. créer src/modules/mon-outil.js qui exporte  (ctx) => express.Router()
 *      (voir assistant471.js comme modèle ; ctx fournit connexion, CSRF, journal…) ;
 *   2. mettre ses pages dans views/mon-outil/ (elles incluent partials/haut et partials/bas) ;
 *   3. ajouter une entrée ci-dessous.
 * La tuile apparaît alors sur la page d'accueil et l'outil est servi sous `chemin`.
 *
 * Une entrée sans `routeur` s'affiche comme une tuile « Bientôt disponible ».
 *
 * `cabinet` : espace où la tuile apparaît (voir src/espaces.js) : 'dg' (Durand Godeau) ou 'agora' (Agora Experts).
 * `cabinets` : liste, pour une brique présente dans plusieurs espaces (ex. ['dg', 'agora']). Dans l'espace
 * Durand Godeau la brique garde son adresse (/471) ; dans un autre espace elle est servie sous l'adresse
 * de l'espace (/agora-experts/471), avec son propre fil d'Ariane et, pour l'Assistant 471, le jeton
 * Pennylane du cabinet (PENNYLANE_TOKEN_AGORA, voir src/modules/assistant471.js).
 */

// Icônes au trait (24×24), dans le style des tuiles du cabinet
const ICONES = {
  balance:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3.5v17M7 20.5h10M5 7.5h14"/><path d="m5 7.5-2.5 6a3 3 0 0 0 5 0z"/><path d="m19 7.5-2.5 6a3 3 0 0 0 5 0z"/></svg>',
  caisse:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3.5h12v6H6z"/><path d="M8.5 6.5h7"/><path d="M4 13.5 5.5 9.5h13l1.5 4v6.5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z"/><path d="M4 16.5h16M8 13h.01M12 13h.01M16 13h.01"/></svg>',
  reprise:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7.5h11"/><path d="m11.5 4 3.5 3.5-3.5 3.5"/><path d="M20 16.5H9"/><path d="m12.5 13-3.5 3.5 3.5 3.5"/></svg>',
  loupe:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M13 3.5H6.5a1 1 0 0 0-1 1v15a1 1 0 0 0 1 1h5"/><path d="M13 3.5 17.5 8v2.5"/><path d="M13 3.5V8h4.5M8.5 12h4M8.5 15.5h2"/><circle cx="16.5" cy="16" r="3"/><path d="m18.7 18.2 2.3 2.3"/></svg>',
  voiture:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 16.5V12l2-5h12l2 5v4.5"/><path d="M3.5 12h17M4 16.5h16"/><circle cx="7.5" cy="16.5" r="1.8"/><circle cx="16.5" cy="16.5" r="1.8"/></svg>',
};

module.exports = [
  {
    id: '471',
    titre: 'Assistant 471',
    description:
      "Comptes d'attente 4716 / 4717 : opérations à justifier par dossier, tableaux Dépenses / Recettes et mail client prêt à envoyer.",
    tags: ['Pennylane', 'Dépenses / Recettes', 'Mail Outlook'],
    icone: ICONES.balance,
    cabinets: ['dg', 'agora'],
    chemin: '/471',
    routeur: require('./assistant471'),
  },
  {
    id: 'tvs',
    titre: 'TVS 2026',
    description:
      'Vérification des taxes sur les véhicules de tourisme 2026 (CO₂ + polluants) : parc, prorata, exonérations et écart avec le déclaré.',
    tags: ['CO₂ + polluants', 'Contrôle 3310-A / 3517', 'Export CSV'],
    icone: ICONES.voiture,
    cabinets: ['dg', 'agora'],
    chemin: '/tvs',
    routeur: require('./tvs'),
  },
  {
    id: 'caisse',
    titre: 'Import caisse',
    description:
      'Fichiers de ventes des clients (caisses, factures) transformés en écritures et créés dans leur dossier Pennylane, après contrôle et confirmation.',
    tags: ['Pennylane', 'Caisses / Z', 'Envoi contrôlé'],
    icone: ICONES.caisse,
    cabinets: ['dg', 'agora'],
    chemin: '/caisse',
    routeur: require('./caisse/routeur'),
  },
  {
    id: 'rimport',
    titre: 'Rimport',
    description:
      "Reprise des écritures exportées de Ciel ou Sage (FEC ou export paramétré par client) dans le dossier Pennylane, journal par journal, après contrôle et confirmation.",
    tags: ['Ciel / Sage', 'FEC', 'Pennylane'],
    icone: ICONES.reprise,
    cabinet: 'dg',
    chemin: '/rimport',
    routeur: require('./rimport/routeur'),
  },
  {
    id: 'fec',
    titre: 'Analyse du FEC',
    description:
      "Contrôle d'un FEC déposé : comptes mal classés et soldes anormaux, immobilisations passées en charges, TVA et tiers (lettrage, doublons, comptes d'attente).",
    tags: ['FEC', 'Révision', 'Export Excel'],
    icone: ICONES.loupe,
    cabinet: 'dg',
    chemin: '/fec',
    routeur: require('./fec/routeur'),
  },
];
