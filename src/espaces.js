'use strict';
/**
 * Espaces du portail : un par cabinet du groupe. L'accueil (/) présente une tuile par cabinet ;
 * en cliquant, on arrive sur la page du cabinet qui liste SES briques (rubrique `cabinet` de chaque
 * brique dans src/modules/index.js).
 *
 * Pour ajouter un outil à un cabinet : déclarer la brique dans src/modules/index.js avec `cabinet: '<id>'`.
 * Pour ajouter un cabinet : ajouter une entrée ici (id, titre, chemin, logo dans public/img/).
 * Les adresses des briques ne changent pas (/471, /tvs…) : seuls l'accueil et le fil d'Ariane passent par le cabinet.
 */
module.exports = [
  {
    id: 'dg',
    titre: 'Durand Godeau & Associés',
    court: 'Durand Godeau',
    chemin: '/durand-godeau',
    logo: '/static/img/logo-dg.jpg',
    description: 'Les outils du pôle comptable du cabinet Durand Godeau : comptes d\'attente, TVS, imports Pennylane, analyse du FEC.',
  },
  {
    id: 'agora',
    titre: 'Agora Experts',
    court: 'Agora Experts',
    chemin: '/agora-experts',
    logo: '/static/img/logo-agora.png',
    description: 'Les outils du cabinet Agora Experts.',
  },
];
