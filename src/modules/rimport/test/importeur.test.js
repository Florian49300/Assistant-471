'use strict';
// Rimport : lecture FEC et export « colonnes » (fichiers fictifs), regroupement, contrôles, préparation Pennylane.
const test = require('node:test');
const assert = require('node:assert');
const imp = require('../importeur');
const { preparer } = require('../preparer');
const { controler } = require('../../caisse/lib/controles');

const FEC_ENTETE = 'JournalCode\tJournalLib\tEcritureNum\tEcritureDate\tCompteNum\tCompteLib\tCompAuxNum\tCompAuxLib\tPieceRef\tPieceDate\tEcritureLib\tDebit\tCredit\tEcritureLet\tDateLet\tValidDate\tMontantdevise\tIdevise';
const fecLigne = (j, num, date, compte, aux, piece, lib, d, c) =>
  [j, j === 'VT' ? 'Ventes' : 'Achats', num, date, compte, 'lib', aux, '', piece, date, lib, d, c, '', '', date, '', ''].join('\t');
const FEC = [
  FEC_ENTETE,
  fecLigne('VT', 'VT1', '20261005', '411000', 'CDUPONT', 'F001', 'Facture Dupont', '120,00', '0,00'),
  fecLigne('VT', 'VT1', '20261005', '706000', '', 'F001', 'Facture Dupont', '0,00', '100,00'),
  fecLigne('VT', 'VT1', '20261005', '445710', '', 'F001', 'Facture Dupont', '0,00', '20,00'),
  fecLigne('AC', 'AC7', '20261006', '607000', '', 'A77', 'Achat marchandises', '50,00', '0,00'),
  fecLigne('AC', 'AC7', '20261006', '401000', 'FMARTIN', 'A77', 'Achat marchandises', '0,00', '50,00'),
  fecLigne('AC', 'AC8', '20261007', '607000', '', 'A78', 'Ligne à zéro ignorée', '0,00', '0,00'),
].join('\r\n');

const clientFec = { id: 'test-fec', nom: 'TEST FEC', format: 'fec', journaux: { VT: 'VE', AC: 'HA' } };

test('FEC : colonnes reconnues, regroupement par n° d\'écriture, journaux mappés, ligne à zéro ignorée', () => {
  const r = imp.importer(Buffer.from(FEC, 'utf8'), clientFec);
  assert.equal(r.pieces.length, 2);
  const [ve, ha] = r.pieces;
  assert.deepEqual([ve.journal, ve.piece, ve.date, ve.libelle], ['VE', 'VTVT1', '2026-10-05', 'Facture Dupont']);
  assert.deepEqual(ve.lignes.map((l) => [l.compte, l.debit, l.credit]), [['411000', 12000, 0], ['706000', 0, 10000], ['445710', 0, 2000]]);
  assert.deepEqual([ha.journal, ha.piece], ['HA', 'ACAC7']);
  assert.equal(r.resume.lignesIgnorees, 1);
  assert.deepEqual(r.resume.periode, ['2026-10-05', '2026-10-06']);
  assert.deepEqual(r.resume.rapprochement.map((x) => [x.fichier, x.ecritures]), [[17000, 17000], [17000, 17000]]);
  controler(r.pieces);
  assert.ok(r.pieces.every((p) => p.statut === 'prête'), JSON.stringify(r.pieces.map((p) => p.raisons)));
});

test('FEC : comptes de tiers auxiliaires et correspondances de comptes', () => {
  const r = imp.importer(Buffer.from(FEC), { ...clientFec, comptesTiers: 'auxiliaire', comptes: { CDUPONT: '411DUPONT' }, comptesParPrefixe: { 4457: '44571009' } });
  assert.deepEqual(r.pieces[0].lignes.map((l) => l.compte), ['411DUPONT', '706000', '44571009']);
  assert.equal(r.pieces[1].lignes[1].compte, 'FMARTIN');
});

test('FEC Windows-1252 (accents) et séparateur |', () => {
  const texte = FEC.replace(/\t/g, '|').replace('Achat marchandises', 'Achat épicerie');
  const r = imp.importer(Buffer.from(texte, 'latin1'), clientFec);
  assert.equal(r.pieces[1].libelle, 'Achat épicerie');
});

test('journal sans correspondance : écritures bloquées', () => {
  const r = imp.importer(Buffer.from(FEC), { ...clientFec, journaux: { VT: 'VE' } });
  controler(r.pieces);
  const ha = r.pieces.find((p) => p.journalSource === 'AC');
  assert.equal(ha.statut, 'bloquée');
  assert.match(ha.raisons.join(), /journal « AC » sans correspondance/);
});

// Export « Sage » fictif : ; , dates JJ/MM/AA, montant + sens, montants à la française
const SAGE = [
  'Code journal;Date;N° pièce;N° compte général;N° compte tiers;Libellé écriture;Montant;Sens',
  'BQ;05/10/26;B12;512000;;Virement client Dupont;1 200,00;D',
  'BQ;05/10/26;B12;411000;CDUPONT;Virement client Dupont;1 200,00;C',
  'OD;31/10/26;OD3;641000;;Salaires octobre;2 500,50;D',
  'OD;31/10/26;OD3;421000;;Salaires octobre;2 500,50;C',
].join('\n');
const clientSage = {
  id: 'test-sage', nom: 'TEST SAGE', format: 'colonnes', formatDate: 'JJ/MM/AA',
  colonnes: { journal: 'Code journal', date: 'Date', piece: 'N° pièce', compte: 'N° compte général', compteAux: 'N° compte tiers', libelle: 'Libellé écriture', montant: 'Montant', sens: 'Sens' },
  journaux: { '*': 'OD', BQ: 'BQ1' },
  formatPiece: '{journalSource}-{piece}',
};

test('export colonnes (Sage) : montant + sens, dates JJ/MM/AA, journal par défaut « * »', () => {
  const r = imp.importer(Buffer.from(SAGE), clientSage);
  assert.deepEqual(r.pieces.map((p) => [p.journal, p.piece, p.date]), [['BQ1', 'BQ-B12', '2026-10-05'], ['OD', 'OD-OD3', '2026-10-31']]);
  assert.deepEqual(r.pieces[1].lignes.map((l) => [l.compte, l.debit, l.credit]), [['641000', 250050, 0], ['421000', 0, 250050]]);
  controler(r.pieces);
  assert.ok(r.pieces.every((p) => p.statut === 'prête'));
});

test('erreurs claires : colonne absente, date illisible, déséquilibre', () => {
  assert.throws(() => imp.importer(Buffer.from(SAGE), { ...clientSage, colonnes: { ...clientSage.colonnes, journal: 'Journal X' } }), /colonnes introuvables.*journal/);
  const faux = SAGE.replace('31/10/26;OD3;421000;;Salaires octobre;2 500,50', '31/13/26;OD3;421000;;Salaires octobre;2 500,40');
  const r = imp.importer(Buffer.from(faux), clientSage);
  controler(r.pieces);
  const od = r.pieces.find((p) => p.journalSource === 'OD');
  assert.equal(od.statut, 'bloquée');
  assert.match(od.raisons.join(), /date illisible « 31\/13\/26 »/);
  assert.throws(() => imp.importer(Buffer.from(SAGE), { ...clientSage, controleNomFichier: '^SAGE_' }, { nomFichier: 'autre.csv' }), /nom du fichier/);
});

test('préparation Pennylane : plusieurs journaux, comptes, doublon par n° de pièce + date', async () => {
  const r = imp.importer(Buffer.from(FEC), clientFec);
  controler(r.pieces);
  const comptes = ['411000', '706000', '445710', '607000', '401000'].map((n, i) => ({ id: i + 1, number: n }));
  const ref = { journaux: [{ id: 10, code: 'VE' }, { id: 11, code: 'HA' }], comptes };
  const api = { ecrituresJournal: async (id) => (id === 11 ? [{ id: 99, piece_number: 'ACAC7', date: '2026-10-06' }] : []) };
  await preparer(r.pieces, clientFec, ref, api);
  const [ve, ha] = r.pieces;
  assert.equal(ve.statut, 'prête');
  assert.equal(ve.journalId, 10);
  assert.deepEqual(ve.lignesPennylane.map((l) => l.ledger_account_id), [1, 2, 3]);
  assert.equal(ha.statut, 'déjà envoyée');
  // compte absent de Pennylane -> bloqué
  const r2 = imp.importer(Buffer.from(FEC), clientFec);
  controler(r2.pieces);
  await preparer(r2.pieces, clientFec, { ...ref, comptes: comptes.filter((c) => c.number !== '445710') }, { ecrituresJournal: async () => [] });
  assert.equal(r2.pieces[0].statut, 'bloquée');
  assert.match(r2.pieces[0].raisons.join(), /445710 absent de Pennylane/);
});
