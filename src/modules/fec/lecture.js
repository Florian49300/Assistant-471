'use strict';
/**
 * Analyse du FEC – lecture du fichier des écritures comptables (format de l'arrêté du 29/07/2013).
 *
 * Accepte les exports Pennylane, Ciel, Sage, Quadra… : séparateur tabulation, |, ; ou , (détecté),
 * encodage UTF-8 ou Windows-1252, dates AAAAMMJJ (ou JJ/MM/AAAA), montants « 1 234,56 » ou « 1234.56 ».
 * Variante Débit / Crédit ou Montant + Sens acceptées.
 *
 * Sortie : { lignes[], ecritures[], journaux, debut, fin, alertes[] } ; montants en centimes entiers.
 * Le fichier est lu en mémoire et n'est jamais conservé.
 */
const { lireCsv, enCentimes } = require('../caisse/importeurs/jalia-caisse');
const { decoder, separateur, lireDate } = require('../rimport/importeur');

const normaliser = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/gi, '').toLowerCase();

// Nom officiel → clé interne
const COLONNES = {
  journalcode: 'journal', journallib: 'journalLib', ecriturenum: 'num', ecrituredate: 'date',
  comptenum: 'compte', comptelib: 'compteLib', compauxnum: 'aux', compauxlib: 'auxLib',
  pieceref: 'piece', piecedate: 'pieceDate', ecriturelib: 'libelle', debit: 'debit', credit: 'credit',
  ecriturelet: 'lettrage', datelet: 'dateLet', validdate: 'validDate', montant: 'montant', sens: 'sens',
};
const OBLIGATOIRES = ['journal', 'num', 'date', 'compte', 'libelle'];

function montant(v) {
  const s = String(v ?? '').trim().replace(/[€\s  ]/g, '');
  if (!s) return 0;
  return enCentimes(s);
}

/** Journal d'à-nouveaux (reports d'ouverture) : exclu des contrôles d'opérations, gardé pour les soldes. */
function estANouveaux(code, lib) {
  return /^(AN|RAN|ANO|A-N|AO)$/i.test(String(code).trim()) || /nouveau/i.test(normaliser(lib));
}

function lireFec(buffer) {
  if (!buffer || !buffer.length) throw new Error('fichier vide');
  const texte = decoder(buffer).replace(/^﻿/, '');
  const sep = separateur(texte);
  const brutes = lireCsv(texte, sep).filter((l) => l.some((c) => String(c).trim() !== ''));
  if (brutes.length < 2) throw new Error('aucune écriture dans le fichier');

  const entetes = brutes[0].map((e) => normaliser(e));
  const idx = {};
  entetes.forEach((e, i) => { if (COLONNES[e] && idx[COLONNES[e]] === undefined) idx[COLONNES[e]] = i; });
  const manquantes = OBLIGATOIRES.filter((k) => idx[k] === undefined);
  const avecDC = idx.debit !== undefined && idx.credit !== undefined;
  const avecSens = idx.montant !== undefined && idx.sens !== undefined;
  if (!avecDC && !avecSens) manquantes.push('Debit / Credit');
  if (manquantes.length) {
    throw new Error(`ce fichier n'est pas un FEC : colonnes absentes (${manquantes.join(', ')}). En-têtes lus : ${brutes[0].slice(0, 12).join(' | ')}`);
  }

  const val = (l, k) => (idx[k] !== undefined ? String(l[idx[k]] ?? '').trim() : '');
  const alertes = [];
  const lignes = [];
  let illisibles = 0;
  for (let i = 1; i < brutes.length; i++) {
    const l = brutes[i];
    const date = lireDate(val(l, 'date'), 'auto');
    let debit = 0, credit = 0;
    try {
      if (avecDC) { debit = montant(val(l, 'debit')); credit = montant(val(l, 'credit')); }
      else {
        const m = montant(val(l, 'montant'));
        if (/^(d|debit|\+)$/i.test(normaliser(val(l, 'sens')))) debit = m; else credit = m;
      }
    } catch { illisibles++; continue; }
    if (!date) { illisibles++; continue; }
    if (debit < 0) { credit -= debit; debit = 0; }
    if (credit < 0) { debit -= credit; credit = 0; }
    const journal = val(l, 'journal');
    const journalLib = val(l, 'journalLib');
    lignes.push({
      n: i + 1, journal, journalLib, num: val(l, 'num'), date,
      compte: val(l, 'compte').replace(/\s/g, '').toUpperCase(), compteLib: val(l, 'compteLib'),
      aux: val(l, 'aux').replace(/\s/g, '').toUpperCase(), auxLib: val(l, 'auxLib'),
      piece: val(l, 'piece'), libelle: val(l, 'libelle'), debit, credit,
      lettrage: val(l, 'lettrage'), dateLet: lireDate(val(l, 'dateLet'), 'auto'),
      an: estANouveaux(journal, journalLib),
    });
  }
  if (illisibles) alertes.push(`${illisibles} ligne(s) ignorée(s) : date ou montant illisible.`);
  if (!lignes.length) throw new Error('aucune ligne lisible (dates ou montants illisibles)');

  // Écritures : journal + n° d'écriture
  const parCle = new Map();
  for (const l of lignes) {
    const k = `${l.journal}|${l.num}`;
    if (!parCle.has(k)) parCle.set(k, { cle: k, journal: l.journal, num: l.num, date: l.date, piece: l.piece, libelle: l.libelle, an: l.an, lignes: [] });
    parCle.get(k).lignes.push(l);
  }
  const ecritures = [...parCle.values()];
  const desequilibrees = ecritures.filter((e) => e.lignes.reduce((s, l) => s + l.debit - l.credit, 0) !== 0);
  if (desequilibrees.length) alertes.push(`${desequilibrees.length} écriture(s) déséquilibrée(s) (débit ≠ crédit), par ex. ${desequilibrees.slice(0, 3).map((e) => `${e.journal} n° ${e.num}`).join(', ')}.`);

  const journaux = {};
  for (const l of lignes) {
    if (!journaux[l.journal]) journaux[l.journal] = { code: l.journal, libelle: l.journalLib, lignes: 0, an: l.an };
    journaux[l.journal].lignes++;
  }
  const dates = lignes.filter((l) => !l.an).map((l) => l.date).sort();
  const toutes = lignes.map((l) => l.date).sort();
  return {
    lignes, ecritures, journaux: Object.values(journaux),
    debut: toutes[0], fin: (dates.length ? dates : toutes)[(dates.length ? dates : toutes).length - 1],
    totalDebit: lignes.reduce((s, l) => s + l.debit, 0), totalCredit: lignes.reduce((s, l) => s + l.credit, 0),
    alertes,
  };
}

module.exports = { lireFec, estANouveaux, normaliser };
