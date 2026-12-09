'use strict';
// Importeur des « rapports financiers récapitulatifs » de caisse : une ligne par ticket Z,
// colonnes HT / TVA par taux et colonnes de moyens de paiement (ex. caisse 4Cloudoffice, ROY FABRICE).
// Fichier .xls (Excel 97-2003) ou .xlsx.
//
// - Une écriture par jour (date d'ouverture du Z) ; plusieurs Z le même jour sont additionnés ; Z à zéro ignorés.
// - Ventes HT et TVA au crédit (TVA reprise de la caisse), encaissements au débit.
// - Encaissements > ventes TTC : la différence correspond aux règlements de clients différés (factures antérieures)
//   -> crédit du compte "reglementsDifferes" (ex. 411000001 « Paiements clients différés »).
//   Encaissements < ventes TTC : règle commune des écarts de caisse (658 / 758 / 471000000).
// - Toute colonne de paiement ou de TVA non paramétrée et non nulle bloque la journée.
// - Contrôle : somme HT + TVA = colonne « Montant Documents » (total TTC du Z).

const { ouvrirClasseurXls } = require('../lib/xls');
const { ouvrirClasseur } = require('../lib/xlsx');
const { fmt } = require('./jalia-caisse');
const { compteEcart } = require('../lib/ecarts');
const { centimes } = require('./tableau-caisse');

const normaliser = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();

/** Lignes du classeur, quel que soit son format (.xls ou .xlsx). */
function lignesClasseur(buffer) {
  if (buffer.readUInt32LE(0) === 0xe011cfd0) {
    const c = ouvrirClasseurXls(buffer);
    return c.lireFeuille(c.feuilles[0]).lignes;
  }
  const c = ouvrirClasseur(buffer);
  const f = c.lireFeuille(c.feuilles[0]);
  const res = [];
  for (let l = 1; l <= f.maxLigne; l++) {
    const ligne = [];
    for (let col = 1; col <= f.maxCol; col++) ligne.push(f.valeur(col, l));
    res.push(ligne);
  }
  return res;
}

/** « 2026-11-02 11:30:06 », « 02/11/2026 … » ou numéro de série Excel -> « 2026-11-02 ». */
function dateIso(v) {
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    return new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86400000).toISOString().slice(0, 10);
  }
  const s = String(v ?? '').trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  return null;
}

function remplir(modele, date) {
  const [aaaa, mm, jj] = date.split('-');
  return String(modele).replace(/\{(date|jj|mm|aaaa|aa|j|m)\}/g, (_, k) => ({
    date: `${jj}.${mm}.${aaaa}`, jj, mm, aaaa, aa: aaaa.slice(2), j: String(+jj), m: String(+mm),
  })[k]);
}

function importer(buffer, config, { nomFichier = '' } = {}) {
  if (config.controleNomFichier && !new RegExp(config.controleNomFichier, 'i').test(nomFichier)) {
    throw new Error(`le nom du fichier « ${nomFichier} » ne correspond pas à l'export attendu pour ${config.nom}`);
  }
  const lignes = lignesClasseur(buffer);
  const cfgCol = config.colonnes || {};
  const nomDate = normaliser(cfgCol.date || 'Date');

  // Ligne d'en-tête : première ligne dont une cellule vaut « Date » et qui contient la colonne Z
  const lEntete = lignes.findIndex((l) => l && l.some((v) => normaliser(v) === nomDate) && l.some((v) => normaliser(v) === normaliser(cfgCol.z || 'Zreport')));
  if (lEntete < 0) throw new Error(`ligne d'en-tête introuvable (colonnes « ${cfgCol.date || 'Date'} » et « ${cfgCol.z || 'Zreport'} » attendues)`);
  const bruts = lignes[lEntete].map((v) => String(v ?? '').trim());
  const entetes = bruts.map((v) => normaliser(v));
  // Nom exact d'abord (ex. « Espèces (€) » et « Especes (€) » sont deux colonnes différentes), puis sans accents ni casse
  const col = (nom) => {
    let i = bruts.indexOf(String(nom).trim());
    if (i < 0) i = entetes.indexOf(normaliser(nom));
    return i < 0 ? null : i;
  };
  const exiger = (nom) => { const i = col(nom); if (i === null) throw new Error(`colonne « ${nom} » introuvable dans le fichier`); return i; };

  const iDate = exiger(cfgCol.date || 'Date');
  const iZ = exiger(cfgCol.z || 'Zreport');
  const iTtc = cfgCol.totalTtc ? col(cfgCol.totalTtc) : null;
  const taux = Object.entries(config.tva || {}).map(([t, c]) => ({ t, ...c, iHt: exiger(c.colonneHt), iTva: exiger(c.colonneTva) }));
  const paiements = Object.entries(config.paiements || {}).map(([nom, p]) => ({ nom, ...p, i: exiger(nom) }));
  const colsSurveillees = [...new Set([...(config.colonnesPaiement || []), ...(config.colonnesBloquantes || [])])]
    .filter((n) => col(n) !== null && !paiements.some((p) => normaliser(p.nom) === normaliser(n)));

  // Regroupement des Z par jour (lignes de données : date lisible et n° de Z)
  const jours = new Map();
  let totalFichier = null;
  for (let l = lEntete + 1; l < lignes.length; l++) {
    const ligne = lignes[l] || [];
    const date = dateIso(ligne[iDate]);
    const z = ligne[iZ];
    if (!date || z === '' || z === undefined) {
      // Ligne de total (sans date, avec des montants) : sert au rapprochement
      if (!date && taux.some((t) => typeof ligne[t.iHt] === 'number')) totalFichier = ligne;
      continue;
    }
    const valeur = (i) => (i === null ? 0 : centimes(ligne[i]));
    const montants = [...taux.flatMap((t) => [t.iHt, t.iTva]), ...paiements.map((p) => p.i), ...colsSurveillees.map(col)].map(valeur);
    if (montants.every((m) => m === 0)) continue; // Z vide
    if (!jours.has(date)) jours.set(date, { date, z: [], lignesSource: [] });
    const j = jours.get(date);
    j.z.push(String(z).replace(/\.0$/, ''));
    j.lignesSource.push(ligne);
  }

  const pieces = [];
  const totaux = { ht: 0, tva: 0, encaisse: 0, differes: 0, ttcZ: 0 };
  for (const j of [...jours.values()].sort((a, b) => a.date.localeCompare(b.date))) {
    const somme = (i) => j.lignesSource.reduce((s, l) => s + (i === null ? 0 : centimes(l[i])), 0);
    const anomalies = [], alertes = [];
    const prefixe = remplir(config.prefixeLibelleLigne || '', j.date);
    const lignesEcr = [];
    const ajouter = (compte, libelle, montant, sens, extra = {}) => {
      if (!montant) return;
      if (montant < 0) { montant = -montant; sens = sens === 'D' ? 'C' : 'D'; }
      const lib = prefixe + libelle;
      const deja = lignesEcr.find((x) => x.compte === compte && x.libelleCompte === lib && (sens === 'D' ? x.debit : x.credit));
      if (deja) { if (sens === 'D') deja.debit += montant; else deja.credit += montant; return; }
      lignesEcr.push({ compte, libelleCompte: lib, debit: sens === 'D' ? montant : 0, credit: sens === 'C' ? montant : 0, ...extra });
    };

    let ventes = 0, ht = 0, tva = 0;
    for (const t of taux) {
      const h = somme(t.iHt), v = somme(t.iTva);
      ht += h; tva += v; ventes += h + v;
      ajouter(t.compteVente, t.libelleVente || `Recettes ${t.t}%`, h, 'C', { taux: t.t, masse: 'Ventes HT' });
      ajouter(t.compteTva, t.libelleTva || `TVA ${t.t}%`, v, 'C', { taux: t.t, masse: 'TVA collectée' });
    }
    if (iTtc !== null) {
      const ttcZ = somme(iTtc);
      totaux.ttcZ += ttcZ;
      if (ttcZ !== ventes) anomalies.push(`HT + TVA (${fmt(ventes)} €) différent du total TTC du Z (${fmt(ttcZ)} €)`);
    }
    for (const n of colsSurveillees) {
      const m = somme(col(n));
      if (m) anomalies.push(`colonne « ${n} » non paramétrée (${fmt(m)} €) : indiquer le compte à utiliser`);
    }

    let encaisse = 0;
    const lignesPaiement = [];
    for (const p of paiements) {
      const m = somme(p.i);
      encaisse += m;
      if (m) lignesPaiement.push([p.compte, p.libelle || p.nom, m]);
    }
    // Encaissements supérieurs aux ventes : règlements de clients différés (crédit 411)
    const ecart = encaisse - ventes;
    if (ecart > 0 && config.reglementsDifferes) {
      ajouter(config.reglementsDifferes.compte, config.reglementsDifferes.libelle || 'Paiements clients différés', ecart, 'C', { masse: 'Règlements différés' });
      totaux.differes += ecart;
    }
    for (const [compte, libelle, m] of lignesPaiement) ajouter(compte, libelle, m, 'D', { masse: 'Encaissements' });

    const d = lignesEcr.reduce((s, x) => s + x.debit, 0), c = lignesEcr.reduce((s, x) => s + x.credit, 0);
    if (d !== c && !anomalies.length) {
      const ce = compteEcart(config, d - c);
      if (ce) {
        ajouter(ce.compte, ce.libelle, d - c, 'C', { masse: 'Écart de caisse' });
        alertes.push(`écart de caisse de ${fmt(d - c)} € (encaissements ${fmt(encaisse)} €, ventes TTC ${fmt(ventes)} €) passé en ${ce.compte}`);
      } else {
        anomalies.push(`journée déséquilibrée : encaissements ${fmt(encaisse)} €, ventes TTC ${fmt(ventes)} €`);
      }
    }
    if (j.z.length > 1) alertes.push(`${j.z.length} tickets Z ce jour-là (n° ${j.z.join(', ')}) regroupés en une écriture`);
    totaux.ht += ht; totaux.tva += tva; totaux.encaisse += encaisse;

    const piece = remplir(config.formatPiece || '{m}/{j}', j.date);
    pieces.push({
      cle: `${config.journal}|${piece}|${j.date}`,
      journal: config.journal,
      piece,
      date: j.date,
      libelle: remplir(config.libellePiece || 'CAISSE {jj}/{mm}/{aaaa}', j.date),
      libellesEnConflit: (config.libellesEnConflit || []).map((x) => remplir(x, j.date)),
      lignes: lignesEcr, anomalies, alertes,
    });
  }

  // Rapprochement : ligne de total du fichier vs écritures produites
  const sommeMasse = (m, sens) => pieces.flatMap((p) => p.lignes).filter((x) => x.masse === m)
    .reduce((s, x) => s + (sens === 'D' ? x.debit - x.credit : x.credit - x.debit), 0);
  const totalCol = (i) => (totalFichier && i !== null ? centimes(totalFichier[i]) : null);
  const rap = (libelle, fichier, ecritures) => ({ libelle, fichier: fichier === null ? ecritures : fichier, ecritures, info: fichier === null });
  const rapprochement = [
    rap('Ventes HT', totalFichier ? taux.reduce((s, t) => s + totalCol(t.iHt), 0) : null, sommeMasse('Ventes HT', 'C')),
    rap('TVA collectée', totalFichier ? taux.reduce((s, t) => s + totalCol(t.iTva), 0) : null, sommeMasse('TVA collectée', 'C')),
    rap('Encaissements', totalFichier ? paiements.reduce((s, p) => s + totalCol(p.i), 0) : null, sommeMasse('Encaissements', 'D')),
    { libelle: 'Règlements de clients différés (calculés)', fichier: totaux.differes, ecritures: sommeMasse('Règlements différés', 'C'), info: true },
  ];

  const dates = pieces.map((p) => p.date);
  return {
    pieces,
    resume: { journees: pieces.length, periode: dates.length ? [dates[0], dates[dates.length - 1]] : null, rapprochement },
  };
}

module.exports = {
  id: 'rapport-z',
  nom: 'Rapport financier récapitulatif (une ligne par ticket Z, .xls ou .xlsx)',
  accept: '.xls,.xlsx',
  importer, dateIso, lignesClasseur,
};
