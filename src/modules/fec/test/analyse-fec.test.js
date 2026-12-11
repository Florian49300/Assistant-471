'use strict';
/**
 * Analyse du FEC : lecture et contrôles sur un FEC FICTIF (noms et montants inventés) qui contient
 * une erreur de chaque sorte (fixtures/generer-fec-fictif.py).
 * Test facultatif sur un vrai FEC (jamais versionné) : FICHIER_FEC=/chemin/fec.txt npm test
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const ExcelJS = require('exceljs');
const { lireFec } = require('../lecture');
const { analyser } = require('../controles');
const { classeur } = require('../excel');

const EXEMPLE = fs.readFileSync(path.join(__dirname, 'fixtures', 'fec-exemple-fictif.txt'));
const rapport = analyser(lireFec(EXEMPLE));
const ctl = (id) => rapport.controles.find((c) => c.id === id);

test('lecture : FEC Windows-1252 à tabulations, à-nouveaux repérés, période hors à-nouveaux', () => {
  const f = lireFec(EXEMPLE);
  assert.equal(f.debut, '2026-01-01');
  assert.equal(f.fin, '2026-12-31');
  assert.deepEqual(f.journaux.filter((j) => j.an).map((j) => j.code), ['AN']);
  assert.equal(f.totalDebit, f.totalCredit);
  assert.ok(f.lignes.some((l) => l.compteLib === 'Matériel industriel')); // accents lus
  assert.deepEqual(f.alertes, []);
});

test('lecture : variante point-virgule, Montant + Sens, écriture déséquilibrée signalée', () => {
  const txt = [
    'JournalCode;JournalLib;EcritureNum;EcritureDate;CompteNum;CompteLib;CompAuxNum;CompAuxLib;PieceRef;PieceDate;EcritureLib;Montant;Sens',
    'HA;Achats;1;15/03/2026;606400;Fournitures;;;P1;15/03/2026;Papier;10.00;D',
    'HA;Achats;1;15/03/2026;401000;Fournisseurs;F1;Papeterie;P1;15/03/2026;Papier;9.00;C',
  ].join('\n');
  const f = lireFec(Buffer.from(txt));
  assert.equal(f.lignes[0].debit, 1000);
  assert.equal(f.lignes[1].credit, 900);
  assert.match(f.alertes.join(), /1 écriture\(s\) déséquilibrée/);
});

test('lecture : un fichier qui n\'est pas un FEC est refusé avec les en-têtes lus', () => {
  assert.throws(() => lireFec(Buffer.from('Date;Libellé;Montant\n01/01/2026;x;1\n')), /n'est pas un FEC : colonnes absentes/);
});

test('classement : soldes anormaux (associé débiteur, caisse créditrice) et libellé « loyer » en honoraires', () => {
  assert.deepEqual(ctl('soldes').lignes.map((l) => [l.compte, l.gravite, l.solde]), [['455000', 'anomalie', 200000], ['530000', 'anomalie', -5000]]);
  const lib = ctl('libelles').lignes;
  assert.equal(lib.length, 1);
  assert.equal(lib[0].piece, 'LOY3');
  assert.match(lib[0].motif, /loyer : compte 613/);
});

test('immobilisations : ordinateur en 6063 ≥ 500 €, dotations absentes, cession sans sortie', () => {
  const im = ctl('charges-immo').lignes;
  assert.equal(im.length, 2);
  assert.ok(im.every((l) => l.gravite === 'anomalie' && l.montant === 120000));
  assert.match(ctl('amortissements').lignes[0].motif, /aucune dotation/);
  assert.deepEqual(ctl('mouvements-immo').lignes.map((l) => [l.compte, l.gravite]), [['775', 'anomalie']]);
  // Seuil relevé à 1 500 € : l'ordinateur n'est plus signalé
  assert.equal(analyser(lireFec(EXEMPLE), { seuilImmo: 150000 }).controles.find((c) => c.id === 'charges-immo').lignes.length, 0);
});

test('TVA : sans facture en banque, taux de 15 % signalé, carburant à 80 % accepté, assurance avec TVA', () => {
  assert.match(ctl('tva-sans-facture').lignes[0].motif, /directement en banque/);
  assert.deepEqual(ctl('taux-tva').lignes.map((l) => l.piece), ['EL4']);
  assert.deepEqual(ctl('tva-non-recuperable').lignes.map((l) => l.piece), ['AS1']);
});

test('tiers : compte d\'attente, lettrage ancien (la facture lettrée n\'apparaît pas), doublon probable', () => {
  assert.deepEqual(ctl('attente').lignes.map((l) => [l.compte, l.solde]), [['471000', 30000]]);
  const lt = ctl('lettrage').lignes.map((l) => l.compte);
  assert.ok(lt.includes('411 / CLIENTB'));
  assert.ok(!lt.includes('411 / CLIENTC')); // facture lettrée avec son règlement
  assert.ok(!lt.includes('411 / CLIENTD')); // facture récente (moins de 90 jours)
  const d = ctl('doublons').lignes;
  assert.equal(d.length, 2);
  assert.ok(d.every((l) => l.piece === 'F100' && l.gravite === 'anomalie' && l.groupe === 1));
});

test('lettrage absent du fichier : contrôle signalé comme impossible', () => {
  const sansLettrage = EXEMPLE.toString('latin1').replace(/\tA\t\d{8}\t/g, '\t\t\t');
  const c = analyser(lireFec(Buffer.from(sansLettrage, 'latin1'))).controles.find((x) => x.id === 'lettrage');
  assert.match(c.info, /Aucun lettrage/);
  assert.equal(c.lignes.length, 0);
});

test('synthèse : 8 anomalies et 12 points à vérifier', () => {
  assert.equal(rapport.synthese.anomalies, 8);
  assert.equal(rapport.synthese.aVerifier, 12);
});

test('Excel : synthèse + un onglet par contrôle non vide, en-têtes verts, montants en euros', async () => {
  const buf = await classeur(analyser(lireFec(EXEMPLE)), { dossier: 'SARL EXEMPLE', fichier: 'fec.txt' });
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  const noms = wb.worksheets.map((w) => w.name);
  assert.equal(noms[0], 'Synthèse');
  assert.equal(noms.length, 1 + rapport.controles.filter((c) => c.lignes.length).length);
  assert.equal(wb.getWorksheet('Synthèse').getCell('B3').value, 'Analyse du FEC – SARL EXEMPLE');
  const im = wb.getWorksheet('Immobilisations passées en char');
  assert.equal(im.getCell(4, 1).fill.fgColor.argb, 'FF62A44D');
  assert.equal(im.getCell(5, 8).value, 1200);
});

test('vrai FEC (facultatif : FICHIER_FEC)', { skip: !process.env.FICHIER_FEC }, () => {
  const r = analyser(lireFec(fs.readFileSync(process.env.FICHIER_FEC)));
  assert.equal(r.synthese.totalDebit, r.synthese.totalCredit);
  assert.equal(r.controles.length, 11);
});
