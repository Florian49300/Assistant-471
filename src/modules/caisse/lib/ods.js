'use strict';
// Lecteur minimal de classeurs LibreOffice / OpenOffice .ods, sans dépendance. Même interface que lib/xlsx.js :
// ouvrirOds(buffer) -> { feuilles: [noms], lireFeuille(nom) -> { valeur(col, ligne), maxLigne, maxCol } }.
// Lit les valeurs enregistrées (dernier résultat calculé des formules). Les nombres sont rendus en texte.
const { lireZip, decoderXml, lettre } = require('./xlsx');

const BALISE = /<(\/?)([\w:.-]+)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g;
const attr = (attributs, nom) => {
  const m = attributs.match(new RegExp(`(?:^|\\s)${nom}="([^"]*)"`));
  return m ? decoderXml(m[1]) : null;
};
const REPETITIONS_MAX = 1000;      // une cellule remplie répétée au-delà n'a pas de sens dans un tableau de caisse

function estOds(buffer) {
  try { return lireZip(buffer).noms.includes('content.xml'); } catch { return false; }
}

function lireTables(xml) {
  const tables = new Map();
  let table = null, ligne = 0, col = 0, repLignes = 1, ligneCellules = [], cellule = null;
  let annotation = 0, fin = 0;

  const finirCellule = () => {
    let v = cellule.valeur;
    if (v === null) v = cellule.paragraphes.join('\n');
    if (v !== '') for (let k = 0; k < Math.min(cellule.repetition, REPETITIONS_MAX); k++) ligneCellules.push([col + 1 + k, v]);
    col += cellule.repetition;
    cellule = null;
  };
  const finirLigne = () => {
    if (ligneCellules.length) for (let k = 0; k < Math.min(repLignes, REPETITIONS_MAX); k++) {
      for (const [c, v] of ligneCellules) {
        table.cellules.set(`${lettre(c)}${ligne + 1 + k}`, v);
        table.maxCol = Math.max(table.maxCol, c);
      }
      table.maxLigne = Math.max(table.maxLigne, ligne + 1 + k);
    }
    ligne += repLignes;
  };

  for (const m of xml.matchAll(BALISE)) {
    const [tout, ferme, nom, attributs, vide] = m;
    // Texte précédant la balise : retenu seulement dans un paragraphe de cellule, hors commentaires
    if (cellule && cellule.dansParagraphe && !annotation) {
      cellule.paragraphes[cellule.paragraphes.length - 1] += decoderXml(xml.slice(fin, m.index));
    }
    fin = m.index + tout.length;

    if (nom === 'office:annotation') { if (!vide) annotation += ferme ? -1 : 1; continue; }
    if (annotation) continue;
    if (nom === 'table:table') {
      if (ferme) { table = null; continue; }
      table = { cellules: new Map(), maxLigne: 0, maxCol: 0 };
      tables.set(attr(attributs, 'table:name') || '', table);
      ligne = 0;
    } else if (!table) continue;
    else if (nom === 'table:table-row') {
      if (!ferme) { col = 0; ligneCellules = []; repLignes = parseInt(attr(attributs, 'table:number-rows-repeated') || '1', 10); }
      if (ferme || vide) finirLigne();
    } else if (nom === 'table:table-cell' || nom === 'table:covered-table-cell') {
      if (!ferme) {
        cellule = {
          repetition: parseInt(attr(attributs, 'table:number-columns-repeated') || '1', 10),
          valeur: attr(attributs, 'office:value') ?? attr(attributs, 'office:date-value'),
          paragraphes: [], dansParagraphe: false,
        };
      }
      if (ferme || vide) finirCellule();
    } else if (cellule && nom === 'text:p') {
      if (!ferme) cellule.paragraphes.push('');
      cellule.dansParagraphe = !ferme && !vide;
    } else if (cellule && cellule.dansParagraphe && !ferme && (nom === 'text:s' || nom === 'text:tab' || nom === 'text:line-break')) {
      cellule.paragraphes[cellule.paragraphes.length - 1] += ' ';
    }
  }
  return tables;
}

function ouvrirOds(buffer) {
  const xml = lireZip(buffer).lire('content.xml');
  if (!xml) throw new Error('classeur .ods sans contenu (fichier endommagé ou protégé par mot de passe)');
  const tables = lireTables(xml);
  if (!tables.size) throw new Error('classeur .ods sans feuille lisible (protégé par mot de passe ?)');
  return {
    feuilles: [...tables.keys()],
    lireFeuille(nom) {
      const t = tables.get(nom);
      if (!t) return null;
      return { nom, ...t, valeur: (c, l) => t.cellules.get(`${typeof c === 'number' ? lettre(c) : c}${l}`) ?? null };
    },
  };
}

module.exports = { ouvrirOds, estOds };
