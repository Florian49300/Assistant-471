'use strict';
/**
 * Analyse du FEC – classeur Excel aux couleurs du cabinet :
 * onglet « Synthèse » (logo, période, nombre d'anomalies par contrôle) puis un onglet par contrôle.
 * En-têtes vert #62A44D texte blanc gras, lignes alternées #EEF5EB, texte anthracite, négatifs en rouge.
 */
const fs = require('node:fs');
const path = require('node:path');
const ExcelJS = require('exceljs');

const VERT = 'FF62A44D', VERT_CLAIR = 'FFEEF5EB', ANTHRACITE = 'FF585B62', GRIS = 'FFC4C4C4', ROUGE = 'FFC20E1A', JAUNE = 'FFFFF8DB';
const EUR = '#,##0.00 "€";[Red]-#,##0.00 "€"';
const POLICE = { name: 'Arial', size: 10, color: { argb: ANTHRACITE } };
const LOGO = path.join(__dirname, '..', '..', '..', 'public', 'img', 'logo-dg.jpg');
const fond = (argb) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
const filet = { bottom: { style: 'thin', color: { argb: GRIS } } };
const dateFr = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
const dateXl = (iso) => { if (!iso) return null; const [a, m, j] = iso.split('-').map(Number); return new Date(Date.UTC(a, m - 1, j)); };

function nomOnglet(titre, pris) {
  let n = titre.replace(/[\\/?*[\]:']/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 31);
  let i = 2;
  while (pris.has(n)) n = `${n.slice(0, 28)} ${i++}`;
  pris.add(n);
  return n;
}

function entete(ws, ligne, titres) {
  titres.forEach((t, i) => {
    const c = ws.getCell(ligne, i + 1);
    c.value = t;
    c.font = { ...POLICE, bold: true, color: { argb: 'FFFFFFFF' } };
    c.fill = fond(VERT);
    c.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
  });
  ws.getRow(ligne).height = 22;
}

async function classeur(rapport, { dossier = '', fichier = '' } = {}) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Cabinet Durand Godeau – Analyse du FEC';
  wb.created = new Date();
  const pris = new Set();
  const s = rapport.synthese;

  // ---------- Synthèse ----------
  const ws = wb.addWorksheet(nomOnglet('Synthèse', pris), { views: [{ showGridLines: false }], properties: { tabColor: { argb: VERT } } });
  ws.pageSetup = { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
  ws.columns = [{ width: 4 }, { width: 26 }, { width: 46 }, { width: 14 }, { width: 14 }, { width: 70 }];
  if (fs.existsSync(LOGO)) {
    const img = wb.addImage({ buffer: fs.readFileSync(LOGO), extension: 'jpeg' });
    ws.addImage(img, { tl: { col: 1, row: 0.3 }, ext: { width: 260, height: 22 } });
  }
  ws.getRow(1).height = 26;
  const t = ws.getCell('B3');
  t.value = `Analyse du FEC${dossier ? ` – ${dossier}` : ''}`;
  t.font = { name: 'Arial', size: 16, bold: true, color: { argb: VERT } };
  ws.mergeCells('B3:F3');
  ['B3', 'C3', 'D3', 'E3', 'F3'].forEach((a) => { ws.getCell(a).border = { bottom: { style: 'thin', color: { argb: VERT } } }; });
  const infos = [
    ['Fichier', fichier || '—'],
    ['Période', `du ${dateFr(s.debut)} au ${dateFr(s.fin)}`],
    ['Écritures / lignes', `${s.ecritures.toLocaleString('fr-FR')} écritures, ${s.lignes.toLocaleString('fr-FR')} lignes`],
    ['Journaux', s.journaux.map((j) => `${j.code}${j.an ? ' (à-nouveaux)' : ''}`).join(', ')],
    ['Total débit / crédit', `${(s.totalDebit / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2 })} € / ${(s.totalCredit / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2 })} €`],
    ['Réglages', `immobilisations dès ${(rapport.options.seuilImmo / 100).toLocaleString('fr-FR')} € HT ; lettrage : ${rapport.options.delaiLettrage} jours ; soldes dès ${(rapport.options.seuilSolde / 100).toLocaleString('fr-FR')} €`],
    ['Édité le', new Date().toLocaleDateString('fr-FR')],
  ];
  let r = 5;
  for (const [k, v] of infos) {
    ws.getCell(r, 2).value = k; ws.getCell(r, 2).font = { ...POLICE, bold: true };
    ws.getCell(r, 3).value = v; ws.getCell(r, 3).font = POLICE;
    ws.mergeCells(r, 3, r, 6);
    r++;
  }
  for (const a of s.alertes) {
    ws.getCell(r, 2).value = 'Attention'; ws.getCell(r, 2).font = { ...POLICE, bold: true, color: { argb: ROUGE } };
    ws.getCell(r, 3).value = a; ws.getCell(r, 3).font = { ...POLICE, color: { argb: ROUGE } };
    ws.mergeCells(r, 3, r, 6);
    r++;
  }
  r++;
  entete(ws, r, ['', 'Famille', 'Contrôle', 'Anomalies', 'À vérifier', 'Ce qui est contrôlé']);
  ws.getCell(r, 1).fill = fond(VERT);
  r++;
  let i = 0;
  for (const c of rapport.controles) {
    const nbA = c.lignes.filter((l) => l.gravite === 'anomalie').length;
    const nbV = c.lignes.length - nbA;
    const vals = ['', rapport.familles[c.famille], c.titre, nbA, nbV, c.info || c.explication];
    vals.forEach((v, k) => {
      const cell = ws.getCell(r, k + 1);
      cell.value = v;
      cell.font = { ...POLICE, bold: k === 3 && nbA > 0, color: { argb: k === 3 && nbA > 0 ? ROUGE : ANTHRACITE } };
      cell.alignment = { vertical: 'top', wrapText: k === 5, horizontal: k === 3 || k === 4 ? 'right' : 'left' };
      cell.border = filet;
      if (i % 2) cell.fill = fond(VERT_CLAIR);
    });
    if (c.lignes.length) ws.getCell(r, 3).value = { text: c.titre, hyperlink: `#'${c.onglet = nomOnglet(c.titre, pris)}'!A1` };
    r++; i++;
  }
  const tot = ws.getRow(r);
  tot.getCell(3).value = 'Total';
  tot.getCell(4).value = s.anomalies;
  tot.getCell(5).value = s.aVerifier;
  [3, 4, 5].forEach((k) => { tot.getCell(k).font = { ...POLICE, bold: true }; tot.getCell(k).border = { top: { style: 'thin', color: { argb: ANTHRACITE } } }; });
  r += 2;
  ws.getCell(r, 2).value = 'Lecture : « anomalie » = à corriger ; « à vérifier » = point à regarder, qui peut être normal. L\'outil signale, il ne corrige rien.';
  ws.getCell(r, 2).font = { ...POLICE, italic: true };
  ws.mergeCells(r, 2, r, 6);
  r += 2;
  ws.getCell(r, 2).value = 'Durand Godeau & Associés – Membre de Cohortis Alliance';
  ws.getCell(r, 2).font = { ...POLICE, size: 8 };

  // ---------- Un onglet par contrôle ----------
  for (const c of rapport.controles) {
    if (!c.lignes.length) continue;
    const o = wb.addWorksheet(c.onglet || nomOnglet(c.titre, pris), { views: [{ state: 'frozen', ySplit: 4, showGridLines: false }] });
    const cols = [['gravite', 'Gravité'], ...c.colonnes];
    o.getCell('A1').value = c.titre;
    o.getCell('A1').font = { name: 'Arial', size: 13, bold: true, color: { argb: VERT } };
    o.getCell('A2').value = c.explication;
    o.getCell('A2').font = { ...POLICE, italic: true };
    o.mergeCells(2, 1, 2, cols.length);
    o.getRow(2).height = 30;
    o.getCell('A2').alignment = { wrapText: true, vertical: 'top' };
    entete(o, 4, cols.map((x) => x[1]));
    c.lignes.forEach((l, n) => {
      const row = o.getRow(5 + n);
      cols.forEach(([cle, , type], k) => {
        const cell = row.getCell(k + 1);
        let v = l[cle];
        if (type === 'euros') { v = typeof v === 'number' ? v / 100 : v; cell.numFmt = EUR; }
        else if (type === 'date') { v = dateXl(v); cell.numFmt = 'dd/mm/yyyy'; }
        cell.value = v ?? '';
        cell.font = cle === 'gravite' && v === 'anomalie' ? { ...POLICE, bold: true, color: { argb: ROUGE } } : POLICE;
        cell.alignment = { vertical: 'top', wrapText: cle === 'motif' || cle === 'libelle' };
        cell.border = filet;
        if (n % 2) cell.fill = fond(VERT_CLAIR);
      });
      // Colonne « Commentaire » à compléter par le collaborateur
      const com = row.getCell(cols.length + 1);
      com.fill = fond(JAUNE); com.border = filet; com.font = POLICE;
    });
    const com = o.getCell(4, cols.length + 1);
    com.value = 'Commentaire';
    com.font = { ...POLICE, bold: true, color: { argb: 'FFFFFFFF' } }; com.fill = fond(VERT);
    com.alignment = { horizontal: 'center', vertical: 'middle' };
    const largeurs = { gravite: 12, date: 11, journal: 6, num: 12, piece: 13, compte: 30, libelle: 40, montant: 14, solde: 14, sens: 10, nb: 8, depuis: 12, groupe: 8, motif: 60 };
    cols.forEach(([cle], k) => { o.getColumn(k + 1).width = largeurs[cle] || 16; });
    o.getColumn(cols.length + 1).width = 40;
    o.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4 + c.lignes.length, column: cols.length } };
    o.pageSetup = { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
  }
  return wb.xlsx.writeBuffer();
}

module.exports = { classeur };
