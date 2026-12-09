'use strict';
// Export comptable « EXPP » (séparateur |, dates JJMMAAAA) — LE GUIZ' BAR.
// Fichier d'exemple FICTIF reprenant la structure du vrai export.
// Test facultatif sur le vrai fichier : FICHIER_GUIZ=/chemin/EXPP_….csv npm test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const imp = require('../importeurs/ecritures-caisse');
const { controler } = require('../lib/controles');
const config = require('../societes/le-guiz-bar.json');
const { chargerSocietes } = require('../societes');

const FICHIER = fs.readFileSync(path.join(__dirname, 'fixtures', 'expp-exemple-fictif.csv'));
const NOM = 'EXPP_01-10-2026_31-10-2026_02-12-2026.csv';

test('LE GUIZ\' BAR : fiche chargée, journal CA', () => {
  const s = chargerSocietes()['le-guiz-bar'];
  assert.ok(s);
  assert.equal(s.nom, "LE GUIZ' BAR");
  assert.equal(s.journal, 'CA');
});

test('dates JJMMAAAA', () => {
  assert.equal(imp.lireDate('01102026'), '2026-10-01');
  assert.equal(imp.lireDate('31102026'), '2026-10-31');
});

test('comptes complétés à 9 caractères', () => {
  assert.equal(imp.completerCompte('707320', config), '707320000');
  assert.equal(imp.completerCompte('445710', config), '445710000');
  assert.equal(imp.completerCompte('471000000', config), '471000000');
});

test('une écriture par journée, comptes du fichier sur 9 caractères, TVA par taux', () => {
  const r = imp.importer(FICHIER, config, { nomFichier: NOM });
  controler(r.pieces);
  assert.equal(r.pieces.length, 2);
  assert.ok(r.pieces.every((p) => p.statut === 'prête'), JSON.stringify(r.pieces.map((p) => p.raisons)));
  const [p1, p2] = r.pieces;
  assert.equal(p1.date, '2026-10-01');
  assert.equal(p1.piece, '10/1');
  assert.equal(p1.libelle, 'CAISSE 01/10/2026');
  assert.ok(p1.lignes.every((l) => l.compte.length === 9));
  assert.deepEqual(p1.lignes.map((l) => l.compte), [
    '707110000', '707120000', '445710000', '445710000', '467010000', '467080000', '580002000', '580001000',
  ]);
  assert.equal(p1.totalDebit, 37000);
  assert.deepEqual(p1.ca, { ht: 15000, tva: 2000, ttc: 17000 });
  assert.equal(p2.lignes.find((l) => l.compte === '580003000').debit, 2400);
  assert.deepEqual(p2.ca, { ht: 2000, tva: 400, ttc: 2400 });
});

test('708231 (commission cash back) remplacé par 708225000', () => {
  const brut = Buffer.from('CA|01102026|000001|000063|1     |708231|0000000000,00|0000000001,66|Commission cash back\r\nCA|01102026|000001|000063|1     |580001|0000000001,66|0000000000,00|ESPECES\r\n', 'latin1');
  const r = imp.importer(brut, config, { nomFichier: NOM });
  assert.deepEqual(r.pieces[0].lignes.map((l) => l.compte), ['708225000', '580001000']);
});

test('vrai fichier LE GUIZ\' BAR (facultatif)', { skip: !process.env.FICHIER_GUIZ }, () => {
  const r = imp.importer(fs.readFileSync(process.env.FICHIER_GUIZ), config, { nomFichier: NOM });
  controler(r.pieces);
  assert.equal(r.pieces.length, 27);
  assert.ok(r.pieces.every((p) => p.statut === 'prête'));
  assert.equal(r.pieces.reduce((s, p) => s + p.totalDebit, 0), 4554478);
  assert.ok(r.pieces.every((p) => p.lignes.every((l) => l.compte.length === 9)));
  assert.ok(r.pieces.every((p) => p.lignes.every((l) => !l.compte.startsWith('708231'))));
});

test('530000000 trouvé quand Pennylane renvoie « 53 » ou « 530 »', () => {
  const { resoudreCompte } = require('../lib/sync');
  assert.equal(resoudreCompte('530000000', [{ id: 1, number: '53' }]).compte.id, 1);
  assert.equal(resoudreCompte('530000000', [{ id: 2, number: '530' }]).compte.id, 2);
  assert.equal(resoudreCompte('707320000', [{ id: 3, number: '70732' }]).compte.id, 3);
  assert.ok(resoudreCompte('532000000', [{ id: 1, number: '53' }]).erreur);
});
