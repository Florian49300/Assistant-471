'use strict';
// Charge les fiches clients de Rimport : clients/*.json (hors fichiers commençant par "_").
const fs = require('fs');
const path = require('path');

const FORMATS = ['fec', 'colonnes'];

function chargerClients(dossier = __dirname) {
  const clients = {};
  for (const f of fs.readdirSync(dossier).filter((x) => x.endsWith('.json') && !x.startsWith('_')).sort()) {
    const c = JSON.parse(fs.readFileSync(path.join(dossier, f), 'utf8'));
    if (!c.id || !c.nom) throw new Error(`${f} : champs "id" et "nom" obligatoires`);
    if (!FORMATS.includes(c.format)) throw new Error(`${f} : "format" doit valoir ${FORMATS.join(' ou ')}`);
    if (c.format === 'colonnes' && !c.colonnes) throw new Error(`${f} : rubrique "colonnes" obligatoire pour le format colonnes`);
    if (!c.journaux || !Object.keys(c.journaux).length) throw new Error(`${f} : rubrique "journaux" obligatoire (code du fichier -> code Pennylane)`);
    if (clients[c.id]) throw new Error(`${f} : id "${c.id}" déjà utilisé`);
    clients[c.id] = c;
  }
  return clients;
}
module.exports = { chargerClients };
