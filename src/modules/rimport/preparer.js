'use strict';
/**
 * Rimport – contrôles avec Pennylane avant envoi, pour des écritures réparties sur PLUSIEURS journaux.
 * (L'Import caisse, lui, travaille sur un seul journal par société.)
 *
 * Réutilise la correspondance des comptes de l'Import caisse (resoudreCompte : forçage, numéro exact,
 * numéro sans les zéros de fin, départage des doublons). Les doublons sont repérés par
 * n° de pièce + date dans le journal (pas par libellé : en reprise, les libellés se répètent).
 *
 * Comptes à créer (option de la fiche `creationComptes: { prefixes: ["411"], majuscules: true }`) :
 * un compte absent de Pennylane dont le numéro commence par un de ces préfixes ne bloque pas l'écriture ;
 * il est listé dans `comptesACreer` et sera créé au moment de l'envoi, après confirmation (voir routeur.js).
 * Un compte ambigu (plusieurs candidats) ou d'un autre préfixe bloque toujours.
 */
const { resoudreCompte } = require('../caisse/lib/sync');

/**
 * Numéro sous lequel le compte est créé : Pennylane refuse un numéro qui finit par 0
 * (« The number cannot end with a 0 ») ; les zéros de fin sont donc retirés (4111410 → 411141).
 * Les deux numéros sont équivalents (Pennylane affiche 411141 complété par des zéros) et la
 * recherche des comptes les rapproche déjà (resoudreCompte, numéro sans les zéros de fin).
 */
function numeroACreer(numero) {
  return String(numero).replace(/0+$/, '');
}

/** Le compte peut-il être créé automatiquement d'après la fiche ? */
function creable(numero, client) {
  const c = client.creationComptes;
  if (!c || !Array.isArray(c.prefixes)) return false;
  const n = numeroACreer(numero);
  // Il doit rester un numéro plus long que le préfixe (4110000 → 411 : compte collectif, pas de création)
  return /^\S{4,20}$/.test(numero) && c.prefixes.some((p) => String(numero).startsWith(String(p)) && n.length > String(p).length);
}

async function preparer(pieces, client, ref, api) {
  const alertesGlobales = [];
  const comptesACreer = new Map(); // numéro -> { number, label, ecritures }
  const parJournal = new Map();
  for (const p of pieces) {
    if (!parJournal.has(p.journal)) parJournal.set(p.journal, []);
    parJournal.get(p.journal).push(p);
  }

  for (const [code, groupe] of parJournal) {
    const journal = ref.journaux.find((j) => String(j.code).toUpperCase() === String(code).toUpperCase());
    let existantes = [];
    const dates = groupe.map((p) => p.date).filter(Boolean).sort();
    if (journal && dates.length) {
      existantes = await api.ecrituresJournal(journal.id, dates[0], dates[dates.length - 1]);
      if (existantes.length && !existantes.some((e) => 'piece_number' in e)) {
        alertesGlobales.push(`Journal ${code} : contrôle des doublons incomplet (Pennylane ne renvoie pas les numéros de pièce). Vérifiez le journal avant d'envoyer.`);
      }
    }
    const parPiece = new Map();
    for (const e of existantes) {
      if (!e.piece_number) continue;
      const k = String(e.piece_number);
      if (!parPiece.has(k)) parPiece.set(k, []);
      parPiece.get(k).push(e);
    }

    for (const p of groupe) {
      if (p.statut === 'bloquée') continue; // déjà bloquée hors ligne
      const raisons = [];
      const aCreer = [];
      if (!journal) raisons.push(`journal « ${code} » introuvable dans ce dossier Pennylane`);
      p.lignesPennylane = [];
      for (const l of p.lignes) {
        const r = resoudreCompte(l.compte, ref.comptes, client.comptesForces || {});
        if (r.erreur) {
          if (/absent de Pennylane$/.test(r.erreur) && creable(l.compte, client)) {
            const label = (client.creationComptes.majuscules ? String(l.nomCompte || l.compte).toUpperCase() : String(l.nomCompte || l.compte)).slice(0, 255);
            const num = numeroACreer(l.compte);
            if (!comptesACreer.has(num)) comptesACreer.set(num, num === l.compte ? { number: num, label, ecritures: 0 } : { number: num, source: l.compte, label, ecritures: 0 });
            if (!aCreer.includes(num)) { aCreer.push(num); comptesACreer.get(num).ecritures++; }
            p.lignesPennylane.push({ ...l, ledger_account_id: null, numeroPennylane: num, aCreer: true });
            continue;
          }
          if (!raisons.includes(r.erreur)) raisons.push(r.erreur);
          continue;
        }
        p.lignesPennylane.push({ ...l, ledger_account_id: r.compte.id, numeroPennylane: r.compte.number });
      }
      const memes = parPiece.get(p.piece) || [];
      const deja = memes.find((e) => !e.date || e.date === p.date);
      if (deja) {
        p.statut = 'déjà envoyée';
        p.raisons = [`déjà dans Pennylane (écriture ${deja.id ?? ''} du ${deja.date ?? '?'}, pièce ${p.piece})`];
        continue;
      }
      if (memes.length) p.alertes = [...(p.alertes || []), `le n° de pièce ${p.piece} existe déjà dans le journal ${code} à une autre date (${memes.map((e) => e.date).join(', ')})`];
      if (raisons.length) { p.statut = 'bloquée'; p.raisons = raisons; continue; }
      if (aCreer.length) {
        p.comptesACreer = aCreer;
        p.alertes = [...(p.alertes || []), `compte ${aCreer.join(', ')} absent de Pennylane : il sera créé à l'envoi`];
      }
      p.journalId = journal.id;
      p.statut = 'prête';
    }
  }
  return { alertesGlobales, comptesACreer: [...comptesACreer.values()] };
}

module.exports = { preparer, creable, numeroACreer };
