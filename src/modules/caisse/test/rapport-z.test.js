'use strict';
// Rapport financier récapitulatif (.xls, une ligne par Z) — ROY FABRICE.
// Fichier d'exemple FICTIF généré avec la même structure que le vrai export 4Cloudoffice.
// Test facultatif sur le vrai fichier : FICHIER_ROY=/chemin/Report_….xls npm test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const imp = require('../importeurs/rapport-z');
const { ouvrirClasseurXls, rk } = require('../lib/xls');
const { controler } = require('../lib/controles');
const config = require('../societes/roy-fabrice.json');
const { chargerSocietes } = require('../societes');

const FICHIER = fs.readFileSync(path.join(__dirname, 'fixtures', 'rapport-z-exemple-fictif.xls'));
const lignesDe = (p) => p.lignes.map((l) => [l.compte, l.libelleCompte, l.debit, l.credit]);

test('lecteur .xls : feuilles, nombres, textes accentués, table des chaînes sur plusieurs enregistrements', () => {
  const c = ouvrirClasseurXls(FICHIER);
  assert.deepEqual(c.feuilles, ['Worksheet', 'Textes']);
  const f = c.lireFeuille('Worksheet');
  assert.equal(f.lignes[6][16], 'Espèces (€)');
  assert.equal(f.lignes[6][22], 'Especes (€)');
  assert.equal(f.lignes[7][4], 895.5);
  const t = c.lireFeuille('Textes').lignes;
  assert.equal(t.length, 700);
  assert.equal(t[693][0], 'Libellé n°693 – é à ç ù € 𝄞');
  assert.equal(rk(0x3ff00000), 1); // RK flottant
  assert.equal(rk((150 << 2) | 0x03), 1.5); // RK entier / 100
  assert.throws(() => ouvrirClasseurXls(Buffer.from('pas un fichier excel'.repeat(40))), /Excel \.xls/);
});

test('fiche ROY FABRICE chargée', () => {
  const s = chargerSocietes();
  assert.equal(s['roy-fabrice'].importeur, 'rapport-z');
});

test('une écriture par jour, comptes et libellés de l\'exemple, règlements différés au crédit 411000001', () => {
  const r = imp.importer(FICHIER, config, { nomFichier: 'Report_x.xls' });
  controler(r.pieces);
  assert.deepEqual(r.pieces.map((p) => [p.date, p.piece, p.libelle, p.statut]), [
    ['2026-11-02', '11/2', 'CAISSE 02/11/2026', 'prête'],
    ['2026-11-03', '11/3', 'CAISSE 03/11/2026', 'prête'],
    ['2026-11-04', '11/4', 'CAISSE 04/11/2026', 'prête'],
    ['2026-11-05', '11/5', 'CAISSE 05/11/2026', 'prête'],
  ]);
  assert.deepEqual(lignesDe(r.pieces[0]), [
    ['707701', '11/2 Recettes 10%', 0, 50000],
    ['44571008', '11/2 TVA 10%', 0, 5000],
    ['707702', '11/2 Recettes 20%', 0, 20000],
    ['44571009', '11/2 TVA 20%', 0, 4000],
    ['707', '11/2 Recettes 5,5%', 0, 10000],
    ['44571006', '11/2 TVA 5,5%', 0, 550],
    ['411000001', '11/2 Paiements clients différés', 0, 31450],
    ['5118', '11/2 Paiements CB', 60000, 0],
    ['530', '11/2 Paiements Espèces', 1000, 0],
    ['5112', '11/2 Paiements Titres', 10000, 0],
    ['5114', '11/2 Paiements Virements', 30000, 0],
    ['411000001', '11/2 Paiements Différés', 20000, 0],
  ]);
  assert.deepEqual(r.pieces[0].libellesEnConflit, ['CAISSE 11/2026']);
  assert.deepEqual(r.pieces[0].ca, { ht: 80000, tva: 9550, ttc: 89550 });
});

test('manque de caisse sous 1 € en 658 ; Z du même jour regroupés ; Z à zéro ignoré', () => {
  const r = imp.importer(FICHIER, config);
  controler(r.pieces);
  const j3 = r.pieces[1];
  assert.deepEqual(lignesDe(j3).filter((l) => l[0] === '658'), [['658', '11/3 Ecart de caisse', 50, 0]]);
  assert.match(j3.alertes.join(), /écart de caisse de -0,50 €.*658/);
  const j4 = r.pieces[2];
  assert.match(j4.alertes.join(), /2 tickets Z ce jour-là \(n° 104, 105\)/);
  assert.equal(j4.totalDebit, 23000);
  assert.deepEqual(lignesDe(j4).filter((l) => l[0] === '530'), [['530', '11/4 Paiements Espèces', 11000, 0]]);
});

test('chèques en 511200000 ; colonne sans compte (ex. TVA 0 %) : journée bloquée avec le montant', () => {
  const r = imp.importer(FICHIER, config);
  controler(r.pieces);
  assert.equal(r.pieces[3].statut, 'prête');
  assert.deepEqual(lignesDe(r.pieces[3]).filter((l) => l[2]), [['511200000', '11/5 Paiements Chèques', 5500, 0]]);
  const sansCheque = { ...config, paiements: { ...config.paiements } };
  delete sansCheque.paiements['Cheque (€)'];
  sansCheque.colonnesPaiement = ['Cheque (€)'];
  const r2 = imp.importer(FICHIER, sansCheque);
  controler(r2.pieces);
  assert.match(r2.pieces[3].raisons.join(), /colonne « Cheque \(€\) » non paramétrée \(55,00 €\)/);
});

test('rapprochement avec la ligne de total du fichier', () => {
  const r = imp.importer(FICHIER, config);
  const rap = Object.fromEntries(r.resume.rapprochement.map((x) => [x.libelle, [x.fichier, x.ecritures]]));
  assert.deepEqual(rap['Ventes HT'], [125000, 125000]);
  assert.deepEqual(rap['TVA collectée'], [15050, 15050]);
  assert.deepEqual(r.resume.periode, ['2026-11-02', '2026-11-05']);
});

test('vrai fichier ROY FABRICE (facultatif)', { skip: !process.env.FICHIER_ROY }, () => {
  const r = imp.importer(fs.readFileSync(process.env.FICHIER_ROY), config);
  controler(r.pieces);
  for (const x of r.resume.rapprochement.filter((y) => !y.info)) assert.equal(x.ecritures, x.fichier, x.libelle);
  const ht = r.pieces.reduce((s, p) => s + p.ca.ht, 0), tva = r.pieces.reduce((s, p) => s + p.ca.tva, 0);
  console.log(`ROY FABRICE : ${r.pieces.length} journées, ${r.pieces.filter((p) => p.statut === 'prête').length} prêtes, HT ${ht / 100} €, TVA ${tva / 100} €`);
  for (const p of r.pieces.filter((x) => x.statut !== 'prête')) console.log(`  ${p.date} : ${p.raisons.join(' ; ')}`);
});
