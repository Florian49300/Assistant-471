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

// ---------- Comptes refusés par Pennylane (envoi du 11/12/2026) ----------
const { preparer, creable, numeroACreer } = require('../preparer');
const { controler } = require('../../caisse/lib/controles');
const avecCompte = (ancien, nouveau) => Buffer.from(EXEMPLE.toString('latin1').split(ancien).join(nouveau), 'latin1');
const refPL = (numeros) => ({
  journaux: ['HA', 'VT', 'B2', 'OD'].map((code, i) => ({ id: 10 + i, code })),
  comptes: numeros.map((n, i) => ({ id: i + 1, number: n })),
});
const apiVide = { ecrituresJournal: async () => [] };

test('compte 411 finissant par 0 : créé sans les zéros de fin (4111410 → 411141)', async () => {
  assert.equal(numeroACreer('4111410'), '411141');
  assert.equal(numeroACreer('4111400'), '41114');
  assert.equal(creable('4110000', client), false); // il ne resterait que 411
  const r = imp.importer(avecCompte('4119001', '4111410'), client);
  const ref = refPL(['401FLEURS', '6286', '4456651', '512100', '646', '707', '445716']);
  const p = await preparer(r.pieces, client, ref, apiVide);
  assert.deepEqual(p.comptesACreer, [{ number: '411141', source: '4111410', label: 'MARTIN  CLAIRE', ecritures: 1 }]);
  const vente = r.pieces.find((x) => x.piece === '25100201');
  assert.equal(vente.statut, 'prête');
  assert.deepEqual(vente.comptesACreer, ['411141']);
  // Une fois créé sous 411141, le compte 4111410 du fichier le retrouve (numéros équivalents)
  const r2 = imp.importer(avecCompte('4119001', '4111410'), client);
  const p2 = await preparer(r2.pieces, client, refPL([...ref.comptes.map((c) => c.number), '411141']), apiVide);
  assert.deepEqual(p2.comptesACreer, []);
  assert.equal(r2.pieces.find((x) => x.piece === '25100201').lignesPennylane[0].numeroPennylane, '411141');
});

test('table de correspondance : les 12 comptes 41106xx réservés par Pennylane sont listés', () => {
  const reserves = Object.keys(client.comptes).filter((k) => /^41106\d\d$/.test(k));
  assert.equal(reserves.length, 12);
});

test('table de correspondance : compte à renseigner → écriture bloquée ; renseigné → compte remplacé', () => {
  const fichier = avecCompte('4119001', '4110625');
  const pieces = imp.importer(fichier, { ...client, comptes: { 4110625: '' } }).pieces;
  controler(pieces);
  const bloquee = pieces.find((x) => x.piece === '25100201');
  assert.equal(bloquee.statut, 'bloquée');
  assert.match(bloquee.raisons.join(), /compte 4110625 \(MARTIN {2}CLAIRE\) : compte de remplacement à renseigner/);
  const ok = imp.importer(fichier, { ...client, comptes: { 4110625: '411MARTIN' } }).pieces.find((x) => x.piece === '25100201');
  assert.equal(ok.anomalies.length, 0);
  assert.equal(ok.lignes[0].compte, '411MARTIN');
  assert.equal(ok.lignes[0].compteSource, '4110625');
});
