'use strict';
/**
 * Société TEST AGORA (créée sans export de caisse) : fiche chargée dans le menu, journal VE,
 * et rien n'est deviné tant que les comptes ne sont pas paramétrés (journées bloquées).
 */
const test = require('node:test');
const assert = require('node:assert');
const { chargerSocietes } = require('../societes');
const importeurs = require('../importeurs');
const { controler } = require('../lib/controles');

test('TEST AGORA : fiche chargée, journal VE, une écriture par jour', () => {
  const s = chargerSocietes()['test-agora'];
  assert.ok(s);
  assert.equal(s.nom, 'TEST AGORA');
  assert.equal(s.journal, 'VE');
  assert.equal(s.importeur, 'ecritures-caisse');
});

test('TEST AGORA : sans paramétrage, la journée est bloquée avec les comptes à paramétrer', () => {
  const s = chargerSocietes()['test-agora'];
  const csv = [
    'Date;JournalCode;CompteNum;CompteLib;Debit;Credit;PieceRef',
    '01/12/2026;VE;411CB;CB;110,00;0,00;1',
    '01/12/2026;VE;70700000;Ventes 10%;0,00;100,00;1',
    '01/12/2026;VE;44571000;TVA 10%;0,00;10,00;1',
  ].join('\n');
  const r = importeurs[s.importeur].importer(Buffer.from(csv), s, { nomFichier: 'test.csv' });
  controler(r.pieces);
  assert.equal(r.pieces.length, 1);
  assert.equal(r.pieces[0].statut, 'bloquée');
  assert.ok(r.pieces[0].raisons.join(' ').includes('411CB'));
});
