'use strict';
/**
 * Rimport – client BENEDICTE ARNAUD (export « Rimport » Ciel, 4 journaux HA / B2 / VT / OD).
 * Fichier d'exemple FICTIF (noms et montants inventés), même structure que le vrai export.
 * Test facultatif sur le vrai fichier : FICHIER_ARNAUD=/chemin/RImport.txt npm test
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const imp = require('../importeur');
const { chargerClients } = require('../clients');

const client = chargerClients()['benedicte-arnaud'];
const EXEMPLE = fs.readFileSync(path.join(__dirname, 'fixtures', 'benedicte-arnaud-exemple-fictif.txt'));
const parPiece = (r) => Object.fromEntries(r.pieces.map((p) => [p.piece, p]));

test('fiche BENEDICTE ARNAUD chargée, 4 journaux, création des 401 et 411', () => {
  assert.ok(client);
  assert.deepEqual(Object.keys(client.journaux).sort(), ['B2', 'HA', 'OD', 'VT']);
  assert.deepEqual(client.creationComptes.prefixes, ['401', '411']);
});

test('pièces : n° de facture en ventes, journal + n° d\'écriture ailleurs', () => {
  const r = imp.importer(EXEMPLE, client);
  assert.deepEqual(r.pieces.map((p) => p.piece).sort(), ['25100201', 'B290002', 'B290003', 'HA90001', 'OD90005']);
  assert.ok(r.pieces.every((p) => p.anomalies.length === 0));
  assert.equal(r.resume.rapprochement[0].fichier, 146000);
  assert.equal(r.resume.rapprochement[0].ecritures, 146000);
});

test('libellés : nom du tiers en achats et banque, libellé du fichier en ventes et OD, sur toutes les lignes', () => {
  const p = parPiece(imp.importer(EXEMPLE, client));
  assert.equal(p.HA90001.libelle, 'FLEURS ET CIE');
  assert.ok(p.HA90001.lignes.every((l) => l.libelleCompte === 'FLEURS ET CIE'));
  assert.equal(p.B290002.libelle, 'FLEURS ET CIE');
  assert.equal(p.B290003.libelle, 'JOURNAL DE BANQUE OCTOBRE 2025');
  assert.equal(p['25100201'].libelle, 'Fact. 25100201 MARTIN  CLAIRE');
  assert.match(p.OD90005.libelle, /^OD déclaration de TVA/);
  assert.equal(p.B290003.lignes[0].debit, 120000); // « 1 200,00 »
});


test('vrai fichier BENEDICTE ARNAUD (facultatif)', { skip: !process.env.FICHIER_ARNAUD }, () => {
  const r = imp.importer(fs.readFileSync(process.env.FICHIER_ARNAUD), client);
  assert.ok(r.pieces.length > 1000);
  assert.equal(r.resume.rapprochement[0].fichier, r.resume.rapprochement[1].fichier);
  assert.ok(r.pieces.every((p) => p.anomalies.length === 0), r.pieces.filter((p) => p.anomalies.length).slice(0, 3).map((p) => p.anomalies).join(' / '));
});
