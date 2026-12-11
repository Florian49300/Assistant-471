'use strict';
/**
 * Analyse du FEC – vue par cycle comptable, balances âgées, délais de paiement et rapport PDF,
 * sur le FEC FICTIF (fixtures/fec-exemple-fictif.txt) et sur de petits FEC construits ici.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { lireFec } = require('../lecture');
const { analyser } = require('../controles');
const { parCycles, balanceAgee, delais, cycleDuCompte } = require('../cycles');
const { creerPdf } = require('../rapport-pdf');

const EXEMPLE = fs.readFileSync(path.join(__dirname, 'fixtures', 'fec-exemple-fictif.txt'));
const ENTETE = 'JournalCode\tJournalLib\tEcritureNum\tEcritureDate\tCompteNum\tCompteLib\tCompAuxNum\tCompAuxLib\tPieceRef\tPieceDate\tEcritureLib\tDebit\tCredit\tEcritureLet\tDateLet\tValidDate\tMontantdevise\tIdevise';
// Écriture : [journal, n°, date, [[compte, aux, débit, crédit, lettrage], …]]
function fec(ecritures) {
  const l = [ENTETE];
  for (const [j, n, d, lignes] of ecritures) {
    for (const [c, aux, deb, cre, lettre] of lignes) l.push([j, j, n, d, c, c, aux, aux ? `TIERS ${aux}` : '', `P${n}`, d, `Écriture ${n}`, deb, cre, lettre || '', lettre ? d : '', d, '', ''].join('\t'));
  }
  return lireFec(Buffer.from(l.join('\n')));
}

test('cycles : comptes rangés dans le bon cycle', () => {
  assert.deepEqual(['512000', '471000', '411000', '706000', '401000', '606300', '215400', '281540', '641000', '431000', '445660', '635000', '101000', '455000', '164000', '658000'].map(cycleDuCompte),
    ['tresorerie', 'tresorerie', 'ventes', 'ventes', 'achats', 'achats', 'immobilisations', 'immobilisations', 'personnel', 'personnel', 'fiscal', 'fiscal', 'capitaux', 'capitaux', 'capitaux', 'autres']);
});

test('cycles : points relevés de l\'exemple répartis (TVA en fiscal, immobilisations, 455 en capitaux)', () => {
  const f = lireFec(EXEMPLE);
  const v = parCycles(f, analyser(f));
  const n = Object.fromEntries(v.cycles.map((c) => [c.id, c.points.map((p) => p.idControle)]));
  assert.ok(n.fiscal.includes('taux-tva') && n.fiscal.includes('tva-non-recuperable'));
  assert.ok(n.immobilisations.includes('charges-immo'));
  assert.ok(n.capitaux.includes('soldes'));
  assert.ok(n.tresorerie.includes('soldes') && n.tresorerie.includes('attente'));
  assert.equal(v.cycles.reduce((t, c) => t + c.points.length, 0), 20); // aucun point perdu
  assert.equal(v.chiffres.ca, 130000);
  assert.equal(v.chiffres.fiscal.collectee, 26000);
});

test('balance âgée sans lettrage : solde affecté aux factures les plus récentes', () => {
  const f = fec([
    ['VT', 1, '20260101', [['411000', 'C1', '100,00', '0', ''], ['706000', '', '0', '100,00', '']]],
    ['VT', 2, '20261015', [['411000', 'C1', '300,00', '0', ''], ['706000', '', '0', '300,00', '']]],
    ['BQ', 3, '20261020', [['512000', '', '150,00', '0', ''], ['411000', 'C1', '0', '150,00', '']]],
    ['VT', 4, '20261231', [['411000', 'C2', '50,00', '0', ''], ['706000', '', '0', '50,00', '']]],
  ]);
  const b = balanceAgee(f, 'clients');
  assert.match(b.methode, /sans lettrage/);
  // C1 : solde 250 = facture du 15/10 (77 j, tranche 61-90) pour 250 ; C2 : 50 à 0 j
  assert.deepEqual(b.totaux, [5000, 0, 25000, 0, 0]);
  assert.equal(b.total, 30000);
  assert.equal(b.nbTiers, 2);
});

test('délais : comptable (solde / facturation TTC) et réel par lettrage, part au-delà de 60 jours', () => {
  const f = fec([
    ['HA', 1, '20260101', [['606000', '', '1000,00', '0', ''], ['401000', 'F1', '0', '1000,00', 'A']]],
    ['BQ', 2, '20260131', [['401000', 'F1', '1000,00', '0', 'A'], ['512000', '', '0', '1000,00', '']]],
    ['HA', 3, '20260201', [['606000', '', '3000,00', '0', ''], ['401000', 'F1', '0', '3000,00', 'B']]],
    ['BQ', 4, '20260502', [['401000', 'F1', '3000,00', '0', 'B'], ['512000', '', '0', '3000,00', '']]],
    ['HA', 5, '20261201', [['606000', '', '365,00', '0', ''], ['401000', 'F2', '0', '365,00', '']]],
    ['BQ', 6, '20261231', [['512000', '', '10000,00', '0', ''], ['101000', '', '0', '10000,00', '']]],
  ]);
  const d = delais(f, 'fournisseurs');
  assert.equal(d.periode, 365);
  assert.equal(d.facturation, 436500);
  assert.equal(d.comptable, Math.round((36500 / 436500) * 365)); // 31 j
  // Réel : 1 000 € à 30 j et 3 000 € à 90 j → (30 000 + 270 000) / 4 000 = 75 j
  assert.equal(d.reel.moyen, 75);
  assert.equal(d.reel.auDela60, 0.75);
  assert.deepEqual(d.reel.tiers.map((t) => [t.nom, t.delai]), [['TIERS F1', 75]]);
});

test('rapport PDF : document A4 valide, plusieurs pages, métadonnées', async () => {
  const f = lireFec(EXEMPLE);
  const buf = await creerPdf(analyser(f), f, { dossier: 'SARL EXEMPLE', fichier: 'fec.txt' });
  assert.equal(buf.subarray(0, 5).toString(), '%PDF-');
  const txt = buf.toString('latin1');
  assert.ok((txt.match(/\/Type \/Page\b/g) || []).length >= 5);
  assert.match(txt, /\/MediaBox \[0 0 595\.28 841\.89\]/);
});

test('rapport PDF sur un vrai FEC (facultatif : FICHIER_FEC)', { skip: !process.env.FICHIER_FEC }, async () => {
  const f = lireFec(fs.readFileSync(process.env.FICHIER_FEC));
  const buf = await creerPdf(analyser(f), f);
  assert.equal(buf.subarray(0, 5).toString(), '%PDF-');
});
