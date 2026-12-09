'use strict';
/**
 * Rimport – client TECHNICAR 49 (export « Rimport » .txt à sections).
 * Fichier d'exemple FICTIF (noms et montants inventés), même structure que le vrai export.
 * Test facultatif sur le vrai fichier : FICHIER_TECHNICAR=/chemin/RImport.txt npm test
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const imp = require('../importeur');
const { preparer } = require('../preparer');
const { controler } = require('../../caisse/lib/controles');
const { chargerClients } = require('../clients');

const client = chargerClients()['technicar-49'];
const EXEMPLE = fs.readFileSync(path.join(__dirname, 'fixtures', 'technicar-49-exemple-fictif.txt'));

test('fiche TECHNICAR 49 chargée dans la liste des clients', () => {
  assert.ok(client);
  assert.equal(client.nom, 'TECHNICAR 49');
});

test('lecture : section Mvt seule, une écriture par n° d\'écriture, comptes convertis', () => {
  const r = imp.importer(EXEMPLE, client, { nomFichier: 'RImport.txt' });
  controler(r.pieces);
  assert.deepEqual(r.pieces.map((p) => [p.journal, p.piece, p.date, p.libelle, p.statut]), [
    ['VT', 'F90001', '2026-11-02', 'DUPONT Jean', 'prête'],
    ['VT', 'F90002', '2026-11-04', 'CARROSSERIE EXEMPLE', 'prête'],
  ]);
  // Comme l'exemple Pennylane F14225 : 411 client / 44571009 TVA / 7061 ventes, libellé = nom du client sur chaque ligne
  assert.deepEqual(r.pieces[0].lignes.map((l) => [l.compte, l.libelleCompte, l.debit, l.credit]), [
    ['411DUPONTJ', 'DUPONT Jean', 12000, 0],
    ['7061', 'DUPONT Jean', 0, 10000],
    ['44571009', 'DUPONT Jean', 0, 2000],
  ]);
  assert.deepEqual(r.pieces[1].lignes.map((l) => [l.compte, l.debit, l.credit]), [
    ['411CARROSSERIEX', 158860, 0], ['7061', 0, 124383], ['7061', 0, 8000], ['44571009', 0, 26477],
  ]);
  assert.equal(r.resume.lignes, 7);
  // Contrôle CA (comme l'Import caisse) : 7061 = ventes HT, 44571009 = TVA collectée
  assert.deepEqual(r.pieces.map((p) => p.ca), [{ ht: 10000, tva: 2000, ttc: 12000 }, { ht: 132383, tva: 26477, ttc: 158860 }]);
  assert.deepEqual(r.resume.rapprochement.map((x) => x.fichier), [170860, 170860]);
});

test('Pennylane : prêtes si les comptes existent', async () => {
  const comptes = ['411DUPONTJ', '411CARROSSERIEX', '44571009', '7061'].map((n, i) => ({ id: i + 1, number: n }));
  const r = imp.importer(EXEMPLE, client);
  controler(r.pieces);
  const p = await preparer(r.pieces, client, { journaux: [{ id: 5, code: 'VT' }], comptes }, { ecrituresJournal: async () => [] });
  assert.deepEqual(r.pieces.map((x) => x.statut), ['prête', 'prête']);
  assert.deepEqual(p.comptesACreer, []);
});

test('compte client 411 absent : écriture prête, compte à créer avec le nom de la section Tiers', async () => {
  const comptes = ['44571009', '7061'].map((n, i) => ({ id: i + 1, number: n }));
  const r = imp.importer(EXEMPLE, client);
  controler(r.pieces);
  const p = await preparer(r.pieces, client, { journaux: [{ id: 5, code: 'VT' }], comptes }, { ecrituresJournal: async () => [] });
  assert.deepEqual(r.pieces.map((x) => [x.statut, x.comptesACreer]), [['prête', ['411DUPONTJ']], ['prête', ['411CARROSSERIEX']]]);
  // nom pris dans la section Tiers (colonne 5) ; à défaut (pas de ligne Tiers), libellé de l'écriture
  assert.deepEqual(p.comptesACreer, [
    { number: '411DUPONTJ', label: 'DUPONT JEAN', ecritures: 1 },
    { number: '411CARROSSERIEX', label: 'CARROSSERIE EXEMPLE', ecritures: 1 },
  ]);
  assert.match(r.pieces[0].alertes.join(), /411DUPONTJ absent de Pennylane : il sera créé à l'envoi/);
});

test('sans l\'option creationComptes, ou pour un autre compte que 411 : bloquée', async () => {
  const sansOption = { ...client, creationComptes: undefined };
  const r = imp.importer(EXEMPLE, sansOption);
  controler(r.pieces);
  await preparer(r.pieces, sansOption, { journaux: [{ id: 5, code: 'VT' }], comptes: [{ id: 1, number: '44571009' }, { id: 2, number: '7061' }] }, { ecrituresJournal: async () => [] });
  assert.equal(r.pieces[1].statut, 'bloquée');
  assert.match(r.pieces[1].raisons.join(), /411CARROSSERIEX absent de Pennylane/);
  const r2 = imp.importer(EXEMPLE, client);
  controler(r2.pieces);
  await preparer(r2.pieces, client, { journaux: [{ id: 5, code: 'VT' }], comptes: [{ id: 1, number: '44571009' }, { id: 3, number: '411DUPONTJ' }, { id: 4, number: '411CARROSSERIEX' }] }, { ecrituresJournal: async () => [] });
  assert.equal(r2.pieces[0].statut, 'bloquée'); // 7061 absent : jamais créé automatiquement
  assert.match(r2.pieces[0].raisons.join(), /7061 absent de Pennylane/);
});

test('vrai fichier TECHNICAR 49 (facultatif)', { skip: !process.env.FICHIER_TECHNICAR }, () => {
  const r = imp.importer(fs.readFileSync(process.env.FICHIER_TECHNICAR), client);
  controler(r.pieces);
  const bloquees = r.pieces.filter((p) => p.statut !== 'prête');
  assert.deepEqual(bloquees.map((p) => [p.piece, p.raisons]), []);
  const [d, c] = r.resume.rapprochement;
  assert.equal(d.fichier, c.fichier);
  console.log(`TECHNICAR 49 : ${r.pieces.length} écritures, ${r.resume.lignes} lignes, total ${d.fichier / 100} €`);
});
