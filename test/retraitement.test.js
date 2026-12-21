'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { enCentimes, retraiter, retraiterFournisseurs, nbFournisseurs, totaux, euros, dateFr } = require('../src/retraitement');
const { Demo, Pennylane } = require('../src/pennylane');
const { emlBuffer, tableauxTexte, tableauxHtml, excelBuffer, excelFournisseursBuffer, texteAvant, texteApres } = require('../src/documents');
const ExcelJS = require('exceljs');

test('conversion en centimes', () => {
  assert.equal(enCentimes('84.90'), 8490);
  assert.equal(enCentimes('0.1'), 10);
  assert.equal(enCentimes('1200'), 120000);
  assert.equal(enCentimes('-3.05'), -305);
});

test('débit 471 = dépense, crédit = recette, lettrées exclues', () => {
  const ops = retraiter([
    { id: 1, date: '2026-01-02', label: 'A', debit: '10.00', credit: '0.00', lettered_ledger_entry_lines: { ids: [1] } },
    { id: 2, date: '2026-01-01', label: 'B', debit: '0.00', credit: '5.50', lettered_ledger_entry_lines: { ids: [] } },
    { id: 3, date: '2026-01-03', label: 'C', debit: '7.00', credit: '0.00', lettered_ledger_entry_lines: { ids: [3, 8] } },
  ]);
  assert.deepEqual(ops.map((o) => [o.id, o.depense, o.recette]), [[2, 0, 550], [1, 1000, 0]]);
});

test('seuil', () => {
  const l = (id, d) => ({ id, date: '2026-01-01', label: 'x', debit: d, credit: '0' });
  assert.equal(retraiter([l(1, '4.99'), l(2, '5.00')], {}, 5).length, 1);
});

test('formats français', () => {
  assert.equal(euros(165000), '1 650,00 €');
  assert.equal(euros(8490), '84,90 €');
  assert.equal(dateFr('2026-09-03'), '03/09/2026');
});

test('démo : sous-comptes consolidés, trois Excel joints au .eml (dépenses, recettes, fournisseurs)', async () => {
  const d = await new Demo().extraire('12345', 'SARL Exemple Boulangerie');
  assert.equal(d.operations.length, 6);
  assert.deepEqual(totaux(d.operations), { depenses: 34489, recettes: 168500 });
  const txt = tableauxTexte(d);
  assert.match(txt, /DÉPENSES À JUSTIFIER \(3 opérations\)/);
  assert.match(txt, /RECETTES À JUSTIFIER \(3 opérations\)/);
  assert.doesNotMatch(txt, /\|/);
  const html = tableauxHtml(d);
  assert.equal((html.match(/<table/g) || []).length, 3);
  assert.match(html, /Paiements fournisseurs sans facture \(5 opérations, 3 fournisseurs\)/);
  assert.match(html, /1&nbsp;685,00 €/);
  const eml = (await emlBuffer(d, { destinataire: 'client@exemple.fr', avant: 'Bonjour <test>' })).toString();
  assert.match(eml, /Content-Type: text\/html/);
  assert.match(eml, /Content-Type: text\/plain/);
  assert.match(eml, /^X-Unsent: 1/m);
  assert.match(eml, /^To: client@exemple\.fr/m);
  assert.match(eml, /SARL_Exemple_Boulangerie_depenses_a_justifier\.xlsx/);
  assert.match(eml, /SARL_Exemple_Boulangerie_recettes_a_justifier\.xlsx/);
  assert.match(eml, /SARL_Exemple_Boulangerie_paiements_fournisseurs_sans_facture\.xlsx/);

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await excelBuffer(d, 'recettes'));
  const ws = wb.worksheets[0];
  assert.equal(ws.getCell('B5').value, 'VIR SEPA RECU M DUPONT FACT');
  assert.equal(ws.getCell('C5').value, 1200);
  assert.equal(ws.rowCount, 8); // 3 lignes + total
});

test('libellés manquants : écriture puis autre ligne de l\'écriture', async () => {
  const pl = new Pennylane('x');
  const appels = [];
  pl.get = async (url, params) => {
    appels.push(url.split('/v2/')[1]);
    if (url.endsWith('/ledger_entries')) return { items: [{ id: 100, label: 'Facture EDF' }, { id: 200, label: null }], has_more: false };
    if (url.endsWith('/ledger_entries/200/ledger_entry_lines')) return { items: [{ id: 21, label: '' }, { id: 22, label: 'CB CARREFOUR 12/10' }], has_more: false };
    throw new Error('inattendu ' + url);
  };
  const lignes = [
    { id: 1, label: '', ledger_entry: { id: 100 } },
    { id: 2, label: '  ', ledger_entry: { id: 200 } },
    { id: 3, label: 'Déjà là', ledger_entry: { id: 300 } },
  ];
  await pl.completerLibelles('1', lignes);
  assert.deepEqual(lignes.map((l) => l.label), ['Facture EDF', 'CB CARREFOUR 12/10', 'Déjà là']);
  assert.deepEqual(appels, ['ledger_entries', 'ledger_entries/200/ledger_entry_lines']);
});

// ---------- Paiements fournisseurs sans facture (comptes 401 passés en banque, non lettrés) ----------
test('fournisseurs : lignes lettrées exclues, regroupement par fournisseur, remboursement négatif', () => {
  const comptes = { 7: { number: '401METRO', label: 'METRO' }, 8: { number: '401ADOBE', label: 'ADOBE' } };
  const l = (id, compte, debit, credit, lettre) => ({ id, date: `2026-10-0${id}`, label: `L${id}`, debit, credit, ledger_account: { id: compte }, lettered_ledger_entry_lines: { ids: lettre || [id] } });
  const f = retraiterFournisseurs([l(1, 7, '100.00', '0'), l(2, 7, '0', '20.00'), l(3, 8, '30.00', '0'), l(4, 8, '50.00', '0', [4, 9])], comptes);
  assert.deepEqual(f.map((x) => [x.nom, x.compte, x.operations.map((o) => o.montant), x.total]), [
    ['ADOBE', '401ADOBE', [3000], 3000],
    ['METRO', '401METRO', [10000, -2000], 8000],
  ]);
  assert.equal(nbFournisseurs({ fournisseurs: f }), 3);
});

test('fournisseurs : seules les écritures de banque (ligne 51*) sont retenues ; repli écriture par écriture si le filtre est refusé', async () => {
  const pl = new Pennylane('x');
  const lignes401 = [
    { id: 1, date: '2026-10-01', label: 'CB METRO', debit: '100.00', credit: '0.00', ledger_account: { id: 7 }, ledger_entry: { id: 100 }, lettered_ledger_entry_lines: { ids: [] } },
    { id: 2, date: '2026-10-02', label: 'Facture METRO', debit: '0.00', credit: '100.00', ledger_account: { id: 7 }, ledger_entry: { id: 200 }, lettered_ledger_entry_lines: { ids: [] } },
    { id: 3, date: '2026-10-03', label: 'VIR METRO', debit: '40.00', credit: '0.00', ledger_account: { id: 7 }, ledger_entry: { id: 300 }, lettered_ledger_entry_lines: { ids: [3, 77] } },
  ];
  const lignesEcriture = {
    100: [{ ledger_account: { id: 51, number: '512000' }, ledger_entry: { id: 100 } }, { ledger_account: { id: 7 }, ledger_entry: { id: 100 } }],
    200: [{ ledger_account: { id: 60, number: '607000' }, ledger_entry: { id: 200 } }, { ledger_account: { id: 7 }, ledger_entry: { id: 200 } }],
  };
  for (const filtreRefuse of [false, true]) {
    pl.get = async (url, params) => {
      const chemin = url.split('/v2/')[1];
      const filtre = JSON.parse(params.filter || '[]');
      if (chemin === 'ledger_accounts') {
        return { items: filtre[0].value === '401' ? [{ id: 7, number: '401METRO', label: 'METRO FRANCE' }] : [{ id: 51, number: '512000', label: 'Banque' }], has_more: false };
      }
      if (chemin === 'ledger_entry_lines' && filtre[0].field === 'ledger_account_id') return { items: lignes401, has_more: false };
      if (chemin === 'ledger_entry_lines' && filtre[0].field === 'ledger_entry_id') {
        if (filtreRefuse) { const { PennylaneError } = require('../src/pennylane'); throw new PennylaneError('Erreur Pennylane 400', 400); }
        return { items: filtre[0].value.split(',').flatMap((id) => lignesEcriture[id] || []), has_more: false };
      }
      const m = chemin.match(/^ledger_entries\/(\d+)\/ledger_entry_lines$/);
      if (m) return { items: lignesEcriture[m[1]] || [], has_more: false };
      throw new Error('inattendu ' + chemin);
    };
    const f = await pl.fournisseursNonLettres('1');
    assert.deepEqual(f.map((x) => [x.nom, x.operations.map((o) => [o.id, o.montant])]), [['METRO FRANCE', [[1, 10000]]]], `filtre refusé : ${filtreRefuse}`);
  }
});

test('fournisseurs : textes du mail et Excel regroupé par fournisseur avec récapitulatif', async () => {
  const d = await new Demo().extraire('12345', 'SARL Exemple Boulangerie');
  assert.equal(nbFournisseurs(d), 5);
  assert.match(texteAvant(d), /Nous avons aussi relevé 5 paiements à vos fournisseurs/);
  assert.match(texteApres(d), /trois tableaux, dont un regroupant par fournisseur/);
  assert.match(tableauxTexte(d), /PAIEMENTS FOURNISSEURS SANS FACTURE \(5 opérations\)/);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await excelFournisseursBuffer(d));
  assert.deepEqual(wb.worksheets.map((w) => w.name), ['Par fournisseur', 'Récapitulatif', 'Comment remplir']);
  const ws = wb.getWorksheet('Par fournisseur');
  assert.equal(ws.getCell('A5').value, 'AMAZON EU  (compte 401AMAZON)');
  assert.equal(ws.getCell('C6').value, 45.9);
  assert.equal(ws.getCell('B8').value, 'Sous-total AMAZON EU');
  assert.equal(ws.getCell('C8').value.result, 174.9);
  const rec = wb.getWorksheet('Récapitulatif');
  assert.deepEqual([2, 3, 4].map((r) => rec.getCell(r, 1).value), ['AMAZON EU', 'METRO FRANCE', 'ORANGE']);
  assert.equal(rec.getCell(5, 4).value.result, 608.69); // 174,90 + 393,80 + 39,99 (2e prélèvement Orange lettré : exclu)
});

test('fournisseurs seuls (pas d\'opération 471) : mail sans phrase sur les comptes d\'attente', async () => {
  const d = { nom: 'X', operations: [], fournisseurs: [{ nom: 'METRO', compte: '401M', total: 1000, operations: [{ date: '2026-10-01', libelle: 'CB', montant: 1000 }] }] };
  assert.match(texteAvant(d), /nous avons relevé 1 paiement à un fournisseur pour lequel/);
  assert.doesNotMatch(texteAvant(d), /opération bancaire/);
  assert.match(texteApres(d), /un tableau reprenant ces opérations.*la facture d'achat/s);
  const eml = (await emlBuffer(d)).toString();
  assert.match(eml, /X_paiements_fournisseurs_sans_facture\.xlsx/);
  assert.doesNotMatch(eml, /depenses_a_justifier/);
});

// ---------- Période par défaut : premier exercice ouvert après le dernier exercice clôturé ----------
test('exercice : premier exercice ouvert après le dernier exercice clôturé', () => {
  const { choisirExercice } = require('../src/pennylane');
  // 2024 clôturé, 2025 et 2026 ouverts → 2025 (ordre de la liste Pennylane sans importance)
  assert.deepEqual(choisirExercice([
    { id: 3, start: '2026-01-01', finish: '2026-12-31', status: 'open' },
    { id: 1, start: '2024-01-01', finish: '2024-12-31', status: 'closed' },
    { id: 2, start: '2025-01-01', finish: '2025-12-31', status: 'open' },
  ]), { debut: '2025-01-01', fin: '2025-12-31' });
  // Un exercice ancien resté ouvert avant la dernière clôture est ignoré
  assert.deepEqual(choisirExercice([
    { start: '2023-01-01', finish: '2023-12-31', status: 'open' },
    { start: '2024-01-01', finish: '2024-12-31', status: 'closed' },
    { start: '2025-01-01', finish: '2025-12-31', status: 'open' },
  ]), { debut: '2025-01-01', fin: '2025-12-31' });
  // Aucune clôture : le plus ancien exercice ouvert
  assert.deepEqual(choisirExercice([
    { start_date: '2026-07-01', end_date: '2027-06-30', closed: false },
    { start_date: '2025-07-01', end_date: '2026-06-30', closed: false },
  ]), { debut: '2025-07-01', fin: '2026-06-30' });
  // Tout est clôturé après : rien d'ouvert après la dernière clôture
  assert.equal(choisirExercice([
    { start: '2025-01-01', finish: '2025-12-31', status: 'open' },
    { start: '2026-01-01', finish: '2026-12-31', status: 'frozen' },
  ]), null);
  assert.equal(choisirExercice([{ start: '2025-01-01', finish: '2025-12-31', status: 'closed' }]), null);
  assert.equal(choisirExercice([]), null);
});

test('exercice : jeton sans la permission fiscal_years → { erreur: "permission" }', async () => {
  const { PennylaneError } = require('../src/pennylane');
  const pl = new Pennylane('x');
  pl.get = async () => { throw new PennylaneError('Accès refusé par Pennylane : vérifiez les permissions du jeton.', 403); };
  assert.deepEqual(await pl.exerciceOuvert('1'), { erreur: 'permission' });
  pl.get = async (url) => (url.endsWith('/fiscal_years') ? { items: [{ start: '2026-01-01', finish: '2026-12-31', status: 'open' }], has_more: false } : null);
  assert.deepEqual(await pl.exerciceOuvert('1'), { debut: '2026-01-01', fin: '2026-12-31' });
});
