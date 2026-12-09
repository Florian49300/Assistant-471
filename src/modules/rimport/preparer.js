'use strict';
/**
 * Rimport – contrôles avec Pennylane avant envoi, pour des écritures réparties sur PLUSIEURS journaux.
 * (L'Import caisse, lui, travaille sur un seul journal par société.)
 *
 * Réutilise la correspondance des comptes de l'Import caisse (resoudreCompte : forçage, numéro exact,
 * numéro sans les zéros de fin, départage des doublons). Les doublons sont repérés par
 * n° de pièce + date dans le journal (pas par libellé : en reprise, les libellés se répètent).
 */
const { resoudreCompte } = require('../caisse/lib/sync');

async function preparer(pieces, client, ref, api) {
  const alertesGlobales = [];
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
      if (!journal) raisons.push(`journal « ${code} » introuvable dans ce dossier Pennylane`);
      p.lignesPennylane = [];
      for (const l of p.lignes) {
        const r = resoudreCompte(l.compte, ref.comptes, client.comptesForces || {});
        if (r.erreur) { if (!raisons.includes(r.erreur)) raisons.push(r.erreur); continue; }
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
      p.journalId = journal.id;
      p.statut = 'prête';
    }
  }
  return { alertesGlobales };
}

module.exports = { preparer };
