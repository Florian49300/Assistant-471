'use strict';
// STYL'MOD (Agora Experts) : fiche mensuelle .xls ou .ods -> écritures. Fichier fictif ; vrai fichier facultatif : FICHIER_STYLMOD=/chemin npm test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { chargerSocietes } = require('../societes');
const importeurs = require('../importeurs');
const { controler } = require('../lib/controles');
const { preparer, corpsEcriture } = require('../lib/sync');
const { ouvrirOds } = require('../lib/ods');
const { moisDepuisTitre, jourDepuis } = require('../importeurs/fiche-mensuelle');

const S = chargerSocietes().stylmod;
const FICTIF = fs.readFileSync(path.join(__dirname, 'fixtures', 'fiche-mensuelle-exemple-fictive.ods'));
const FICTIF_XLS = fs.readFileSync(path.join(__dirname, 'fixtures', 'fiche-mensuelle-exemple-fictive.xls'));
const importer = (buf, nom = '2026-06.ods') => { const r = importeurs[S.importeur].importer(buf, S, { nomFichier: nom }); controler(r.pieces); return r; };

// Petit .ods (zip sans compression) à partir de lignes de cellules
function ods(lignes, { feuille = 'FICHE_MENSUELLE' } = {}) {
  const ech = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const cel = v => (v === null ? '<table:table-cell/>' : typeof v === 'number'
    ? `<table:table-cell office:value-type="float" office:value="${v}"><text:p>${v}</text:p></table:table-cell>`
    : `<table:table-cell office:value-type="string"><text:p>${ech(v)}</text:p></table:table-cell>`);
  const xml = Buffer.from(`<x><table:table table:name="${feuille}">${lignes.map(l => `<table:table-row>${l.map(cel).join('')}</table:table-row>`).join('')}</table:table></x>`);
  const nom = Buffer.from('content.xml');
  const loc = Buffer.alloc(30); loc.writeUInt32LE(0x04034b50, 0); loc.writeUInt16LE(nom.length, 26);
  const cen = Buffer.alloc(46); cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt32LE(xml.length, 20); cen.writeUInt32LE(xml.length, 24); cen.writeUInt16LE(nom.length, 28);
  const fin = Buffer.alloc(22); fin.writeUInt32LE(0x06054b50, 0); fin.writeUInt16LE(1, 8); fin.writeUInt16LE(1, 10);
  fin.writeUInt32LE(46 + nom.length, 12); fin.writeUInt32LE(30 + nom.length + xml.length, 16);
  return Buffer.concat([loc, nom, xml, cen, nom, fin]);
}
const TITRE = [null, "SARL X FICHE MENSUELLE du MOIS JUIN 2026"];
const ENTETE = [null, 'VALÉRIE', 'CÉLINE', 'VENTES', 'TOTAL', 'ESPÈCES', 'CHÈQUES', 'C.B.', 'observations'];
const fiche = (...jours) => ods([TITRE, ENTETE, ...jours]);

test("STYL'MOD : fiche rangée chez Agora Experts, journal VT", () => {
  assert.equal(S.cabinet, 'agora');
  assert.equal(S.journal, 'VT');
});

test('écriture type : espèces par 411CLIENTS puis 530, HT et TVA par produit', () => {
  const r = importer(FICTIF);
  assert.deepEqual(r.pieces.map(p => [p.date, p.statut]), [['2026-06-01', 'prête'], ['2026-06-02', 'prête'], ['2026-06-05', 'prête'], ['2026-06-30', 'prête']]);
  const p = r.pieces[2];
  assert.equal(p.libelle, 'RECETTES 05/06/2026');
  assert.equal(p.piece, 'RECETTES 05/06/2026');
  assert.deepEqual(p.lignes.map(l => [l.compte, l.libelleCompte, l.debit, l.credit]), [
    ['411CLIENTS', 'RECETTES ESPECES', 1850, 0],
    ['411CLIENTS', 'RECETTES CHEQUES', 2450, 0],
    ['411CLIENTS', 'RECETTES CB', 15250, 0],
    ['706', 'RECETTES', 0, 13208],
    ['44571009', 'TVA 20 % PRESTATIONS', 0, 2642],
    ['707', 'RECETTES', 0, 3083],
    ['44571009', 'TVA 20 % VENTES', 0, 617],
    ['411CLIENTS', 'RECETTES ESPECES', 0, 1850],
    ['530', 'RECETTES ESPECES', 1850, 0],
  ]);
  assert.equal(p.totalDebit, p.totalCredit);
  assert.equal(p.ca.ttc, 19550);                                       // CA non gonflé par le passage des espèces
  assert.ok(!r.pieces[1].lignes.some(l => l.compte === '530'));        // jour sans espèces
});

test('même fiche en .xls (Excel 97-2003, titre « JUIN 26 ») : mêmes écritures ; journée en erreur bloquée, pas ignorée', () => {
  const r = importer(FICTIF_XLS, '2026-06.xls');
  const sansErreur = r.pieces.filter(p => p.date !== '2026-06-12');
  assert.deepEqual(sansErreur.map(p => [p.date, p.lignes]), importer(FICTIF).pieces.map(p => [p.date, p.lignes]));
  assert.ok(sansErreur.every(p => p.statut === 'prête'));
  const enErreur = r.pieces.find(p => p.date === '2026-06-12');
  assert.equal(enErreur.statut, 'bloquée');
  assert.match(enErreur.raisons.join(), /VALÉRIE.*illisible/);
  assert.throws(() => importer(FICTIF_XLS, '2026-07.xls'), /06\/2026.*07\/2026/);
});

test('rapprochement avec la ligne TOTAL de la fiche', () => {
  const r = importer(FICTIF);
  assert.deepEqual(r.resume.rapprochement.map(x => x.fichier), [87900, 6100, 5850, 8450, 79700]);
  assert.ok(r.resume.rapprochement.every(x => x.fichier === x.ecritures));
});

test('journées bloquées : totaux incohérents, colonne inconnue, montant illisible, jour inexistant', () => {
  const raisons = (...j) => importer(fiche(...j)).pieces[0].raisons.join(' ; ');
  assert.match(raisons([1, 100, 0, 0, 100, 0, 0, 90]), /encaissements 90,00 € différents du TOTAL 100,00/);
  assert.match(raisons([1, 100, 0, 5, 100, 0, 0, 100]), /ventes 105,00 € différentes du TOTAL/);
  assert.match(raisons([1, '#REF!', 0, 0, 100, 0, 0, 100]), /VALÉRIE.*illisible/);
  assert.match(raisons([31, 100, 0, 0, 100, 0, 0, 100]), /jour 31 inexistant/);
  const r = importer(ods([TITRE, [...ENTETE, 'MARIE'], [1, 100, 0, 0, 100, 0, 0, 100, 'note', 50]]));
  assert.match(r.pieces[0].raisons.join(), /MARIE.*non paramétrée/);
});

test('fichier refusé : mois du nom différent du titre, feuille, colonne ou titre absents, ligne sans jour', () => {
  assert.throws(() => importer(FICTIF, '2026-07.ods'), /titre de la feuille indique 06\/2026.*07\/2026/);
  assert.doesNotThrow(() => importer(FICTIF, 'caisse.ods'));
  assert.throws(() => importer(ods([TITRE, ENTETE], { feuille: 'AUTRE' })), /FICHE MENSUELLE.*introuvable/);
  assert.throws(() => importer(ods([TITRE, ENTETE.filter(x => x !== 'CÉLINE')])), /CÉLINE.*introuvable/);
  assert.throws(() => importer(ods([['sans mois'], ENTETE])), /mois introuvable/);
  assert.throws(() => importer(fiche(['?', 100, 0, 0, 100, 0, 0, 100])), /sans jour reconnu/);
});

test('remboursement : montants négatifs passés de l\'autre côté, écriture équilibrée', () => {
  const p = importer(fiche([1, -30, 0, 0, -30, -30, 0, 0])).pieces[0];
  assert.equal(p.statut, 'prête');
  assert.deepEqual(p.lignes.map(l => [l.compte, l.debit, l.credit]), [
    ['411CLIENTS', 0, 3000], ['706', 2500, 0], ['44571009', 500, 0], ['411CLIENTS', 3000, 0], ['530', 0, 3000]]);
});

test('lecteurs : titre, jour, cellules répétées', () => {
  assert.deepEqual(moisDepuisTitre('FICHE MENSUELLE du MOIS FÉVRIER 2027'), { annee: 2027, mois: 2 });
  assert.deepEqual(moisDepuisTitre('FICHE MENSUELLE du MOIS JUILLET 26'), { annee: 2026, mois: 7 });
  assert.equal(moisDepuisTitre('FICHE MENSUELLE du MOIS JUILLET'), null);
  assert.deepEqual(['1er', '2', '31', '32', 'TOTAL'].map(jourDepuis), [1, 2, 31, null, null]);
  const f = ouvrirOds(FICTIF).lireFeuille('FICHE_MENSUELLE');
  assert.equal(f.valeur(8, 3), 'C.B.');
  assert.equal(f.maxLigne, 35);
});

test('Pennylane : comptes trouvés, saisie manuelle « RECETTES » du même jour bloquée, renvoi détecté', async () => {
  const comptes = ['411CLIENTS', '53', '706', '707', '44571009'].map((number, i) => ({ id: i + 1, number, label: number }));
  const ref = { journaux: [{ id: 7, code: 'VT', label: 'Ventes' }], comptes };
  const existantes = [
    { id: 90, date: '2026-06-01', label: 'RECETTES', piece_number: null },
    { id: 91, date: '2026-06-02', label: 'RECETTES 02/06/2026', piece_number: 'RECETTES 02/06/2026' },
  ];
  const { pieces } = importer(FICTIF);
  await preparer(pieces, S, ref, { ecrituresJournal: async () => existantes });
  assert.deepEqual(pieces.map(p => p.statut), ['bloquée', 'déjà envoyée', 'prête', 'prête']);
  assert.match(pieces[0].raisons.join(), /« RECETTES » existe déjà à cette date/);
  const c = corpsEcriture(pieces[2]);
  assert.equal(c.journal_id, 7);
  assert.equal(c.ledger_entry_lines.length, 9);
  assert.equal(c.ledger_entry_lines[8].ledger_account_id, 2);          // 530 retrouvé sous « 53 »
});

test('vrai fichier (facultatif)', { skip: !process.env.FICHIER_STYLMOD }, () => {
  const fichier = process.env.FICHIER_STYLMOD;
  const r = importer(fs.readFileSync(fichier), path.basename(fichier));
  assert.ok(r.pieces.length && r.pieces.every(p => p.statut === 'prête'));
  assert.ok(r.resume.rapprochement.every(x => x.fichier === x.ecritures));
});
