'use strict';
// Importeur des classeurs de caisse avec une feuille récapitulative du mois : une ligne par jour (« 1er », 2, 3…),
// des colonnes de ventes TTC, un TOTAL, puis des colonnes d'encaissement. Exemple : STYL'MOD, « 2026-07.xls ».
// Formats .xls (Excel 97-2003), .xlsx et .ods, reconnus d'après le contenu et non l'extension.
//
// - Mois lu dans le titre de la feuille (« … du MOIS AVRIL 2026 » ou « … JUILLET 26 »), comparé au nom du fichier s'il porte un mois.
// - Une écriture par jour non vide. HT = TTC / (1 + taux) arrondi, TVA = TTC - HT : toujours équilibré au centime.
// - "puis" sur un encaissement : le compte est soldé dans la même écriture vers un autre compte (411CLIENTS -> 530).
// - Ventes ou encaissements différents du TOTAL du jour, colonne inconnue remplie, montant illisible : journée bloquée.

const { ouvrirClasseur } = require('../lib/xlsx');
const { ouvrirOds, estOds } = require('../lib/ods');
const { ouvrirClasseurXls } = require('../lib/xls');
const { fmt } = require('./jalia-caisse');
const { centimes, moisDepuisNom } = require('./tableau-caisse');

const normaliser = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\s_]+/g, ' ').trim().toUpperCase();
const MOIS = ['JANVIER', 'FEVRIER', 'MARS', 'AVRIL', 'MAI', 'JUIN', 'JUILLET', 'AOUT', 'SEPTEMBRE', 'OCTOBRE', 'NOVEMBRE', 'DECEMBRE'];
const deux = n => String(n).padStart(2, '0');

function moisDepuisTitre(texte) {
  const m = normaliser(texte).match(new RegExp(`\\b(${MOIS.join('|')})\\s+(20\\d{2}|\\d{2})\\b`));
  return m ? { annee: m[2].length === 2 ? 2000 + +m[2] : +m[2], mois: MOIS.indexOf(m[1]) + 1 } : null;
}

function jourDepuis(v) {
  const m = normaliser(v).match(/^(\d{1,2})(?:ER)?(?:\.0+)?$/);
  return m && +m[1] >= 1 && +m[1] <= 31 ? +m[1] : null;
}

const htDepuisTtc = (ttc, taux) => Math.sign(ttc) * Math.round(Math.abs(ttc) * 100 / (100 + taux));

function remplir(modele, date) {
  const [aaaa, mm, jj] = date.split('-');
  return modele.replace(/\{(jj|mm|aaaa)\}/g, (_, k) => ({ jj, mm, aaaa })[k]);
}

// Classeur .xls présenté avec la même interface que lib/xlsx.js et lib/ods.js
function ouvrirXls(buffer) {
  const classeur = ouvrirClasseurXls(buffer);
  return {
    feuilles: classeur.feuilles,
    lireFeuille(nom) {
      const { lignes, erreurs } = classeur.lireFeuille(nom);
      const enErreur = new Set(erreurs.map(([l, c]) => `${l},${c}`));
      return {
        nom,
        maxLigne: lignes.length,
        maxCol: lignes.reduce((m, l) => Math.max(m, l.length), 0),
        valeur: (c, l) => {
          if (enErreur.has(`${l - 1},${c - 1}`)) return '#ERREUR';      // jamais comptée pour zéro
          const v = lignes[l - 1]?.[c - 1];
          return v === undefined || v === null || v === '' ? null : typeof v === 'number' ? String(v) : v;
        },
      };
    },
  };
}

function ouvrir(buffer) {
  if (buffer.length >= 8 && buffer.readUInt32LE(0) === 0xe011cfd0) return ouvrirXls(buffer);
  return estOds(buffer) ? ouvrirOds(buffer) : ouvrirClasseur(buffer);
}

function importer(buffer, config, { nomFichier = '' } = {}) {
  const classeur = ouvrir(buffer);
  const nomFeuille = classeur.feuilles.find(n => normaliser(n) === normaliser(config.feuille));
  if (!nomFeuille) throw new Error(`feuille « ${config.feuille} » introuvable dans le classeur`);
  const f = classeur.lireFeuille(nomFeuille);

  // Ligne d'en-tête : celle qui porte le TOTAL et toutes les colonnes d'encaissement
  const attendues = Object.keys(config.encaissements);
  const nomsLigne = l => Array.from({ length: f.maxCol }, (_, i) => ({ c: i + 1, titre: String(f.valeur(i + 1, l) ?? '').trim(), nom: normaliser(f.valeur(i + 1, l)) }));
  let lEntete = 0;
  for (let l = 1; l <= Math.min(f.maxLigne, 20) && !lEntete; l++) {
    const noms = nomsLigne(l).map(e => e.nom);
    if (noms.includes('TOTAL') && attendues.some(a => noms.includes(normaliser(a)))) lEntete = l;
  }
  if (!lEntete) throw new Error(`feuille « ${nomFeuille} » : ligne d'en-tête (TOTAL, ${attendues.join(', ')}) introuvable`);
  const entetes = nomsLigne(lEntete);
  const col = nom => {
    const trouvees = entetes.filter(e => e.nom === normaliser(nom));
    if (trouvees.length !== 1) throw new Error(`colonne « ${nom} » ${trouvees.length ? 'en double' : 'introuvable'} dans la feuille « ${nomFeuille} »`);
    return trouvees[0].c;
  };
  const cTotal = col('TOTAL');
  const ventes = config.ventes.map(v => ({ ...v, cols: v.colonnes.map(col) }));
  const encaissements = Object.entries(config.encaissements).map(([nom, e]) => ({ nom, ...e, col: col(nom) }));
  const connues = new Set([1, cTotal, ...ventes.flatMap(v => v.cols), ...encaissements.map(e => e.col), ...(config.colonnesIgnorees || []).map(n => entetes.find(e => e.nom === normaliser(n))?.c)]);
  const inconnues = entetes.filter(e => !connues.has(e.c));

  // Mois : titre au-dessus de l'en-tête
  let periode = null;
  for (let l = 1; l < lEntete && !periode; l++) for (let c = 1; c <= f.maxCol && !periode; c++) periode = moisDepuisTitre(f.valeur(c, l));
  if (!periode) throw new Error(`mois introuvable dans le titre de la feuille « ${nomFeuille} » (attendu : « … MOIS AVRIL 2026 »)`);
  const duNom = moisDepuisNom(nomFichier);
  if (duNom && (duNom.annee !== periode.annee || duNom.mois !== periode.mois)) {
    throw new Error(`le titre de la feuille indique ${deux(periode.mois)}/${periode.annee} mais le nom du fichier ${deux(duNom.mois)}/${duNom.annee} : corrigez celui qui est faux`);
  }
  const dernierJour = new Date(Date.UTC(periode.annee, periode.mois, 0)).getUTCDate();

  // Les montants d'une ligne ; les cases illisibles (#REF!, texte) sont signalées, jamais comptées pour zéro en silence
  const lireLigne = l => {
    const erreurs = [];
    const lire = (c, titre) => {
      try { return centimes(f.valeur(c, l)); }
      catch (e) { erreurs.push(`colonne « ${titre} » : ${e.message}`); return 0; }
    };
    const v = ventes.map(x => x.cols.reduce((s, c, i) => s + lire(c, x.colonnes[i]), 0));
    const e = encaissements.map(x => lire(x.col, x.nom));
    return { v, e, total: lire(cTotal, 'TOTAL'), erreurs };
  };

  const pieces = [];
  const sommes = { v: ventes.map(() => 0), e: encaissements.map(() => 0) };
  let totalFiche = null;
  for (let l = lEntete + 1; l <= f.maxLigne; l++) {
    const a = f.valeur(1, l);
    if (normaliser(a) === 'TOTAL') { totalFiche = lireLigne(l); break; }
    const { v, e, total, erreurs } = lireLigne(l);
    const horsTable = inconnues.map(x => ({ ...x, brut: f.valeur(x.c, l) }))
      .filter(x => x.brut !== null && Number(String(x.brut).replace(',', '.')) && String(x.brut).trim());
    if (![...v, ...e, total].some(Boolean) && !erreurs.length && !horsTable.length) continue;       // jour de fermeture

    const jour = jourDepuis(a);
    if (!jour) throw new Error(`feuille « ${nomFeuille} », ligne ${l} : montants sans jour reconnu (« ${a ?? ''} »)`);
    const date = `${periode.annee}-${deux(periode.mois)}-${deux(jour)}`;
    const anomalies = [...erreurs], lignes = [];
    if (jour > dernierJour) anomalies.push(`jour ${jour} inexistant dans ce mois`);
    for (const x of horsTable) anomalies.push(`colonne « ${x.titre || `n° ${x.c}`} » non paramétrée (${x.brut})`);
    const totV = v.reduce((s, x) => s + x, 0), totE = e.reduce((s, x) => s + x, 0);
    if (!erreurs.length) {
      if (totV !== total) anomalies.push(`ventes ${fmt(totV)} € différentes du TOTAL ${fmt(total)} €`);
      if (totE !== total) anomalies.push(`encaissements ${fmt(totE)} € différents du TOTAL ${fmt(total)} €`);
    }

    const ajouter = (compte, libelleCompte, montant, sens, extra) => {
      if (!montant) return;
      if (montant < 0) { montant = -montant; sens = sens === 'D' ? 'C' : 'D'; }
      lignes.push({ compte, libelleCompte, debit: sens === 'D' ? montant : 0, credit: sens === 'C' ? montant : 0, ...extra });
    };
    encaissements.forEach((x, i) => { ajouter(x.compte, x.libelle, e[i], 'D', { masse: 'Encaissements', source: `e${i}` }); sommes.e[i] += e[i]; });
    ventes.forEach((x, i) => {
      const ht = htDepuisTtc(v[i], Number(x.taux));
      ajouter(x.compteVente, x.libelleVente, ht, 'C', { taux: x.taux, masse: 'Ventes HT', source: `v${i}` });
      ajouter(x.compteTva, x.libelleTva, v[i] - ht, 'C', { taux: x.taux, masse: 'TVA collectée', source: `v${i}` });
      sommes.v[i] += v[i];
    });
    encaissements.forEach((x, i) => {
      if (!x.puis) return;
      ajouter(x.compte, x.libelle, e[i], 'C', { masse: 'Transfert' });
      ajouter(x.puis.compte, x.puis.libelle || x.libelle, e[i], 'D', { masse: 'Transfert' });
    });

    const piece = remplir(config.formatPiece, date);
    pieces.push({
      cle: `${config.journal}|${piece}|${date}`,
      journal: config.journal, piece, date,
      libelle: remplir(config.libellePiece, date),
      libellesMemeDate: config.libellesSaisieManuelle || [],
      lignes, anomalies, alertes: [],
    });
  }

  // Rapprochement : ligne TOTAL de la fiche (à défaut, somme des jours) vs écritures produites
  const ref = totalFiche && !totalFiche.erreurs.length ? totalFiche : sommes;
  const ecrit = (source, signe) => pieces.flatMap(p => p.lignes).filter(x => x.source === source).reduce((s, x) => s + signe * (x.debit - x.credit), 0);
  const rapprochement = [
    ...ventes.map((x, i) => ({ libelle: `${x.nom} TTC`, fichier: ref.v[i], ecritures: ecrit(`v${i}`, -1) })),
    ...encaissements.map((x, i) => ({ libelle: x.nom, fichier: ref.e[i], ecritures: ecrit(`e${i}`, 1) })),
  ];

  const dates = pieces.map(p => p.date).sort();
  return {
    pieces,
    resume: { journees: pieces.length, onglet: nomFeuille, periode: dates.length ? [dates[0], dates[dates.length - 1]] : null, rapprochement },
  };
}

module.exports = {
  id: 'fiche-mensuelle',
  nom: 'Classeur de caisse avec fiche mensuelle (.xls, .xlsx ou .ods, une ligne par jour)',
  accept: '.xls,.xlsx,.ods',
  importer, moisDepuisTitre, jourDepuis, htDepuisTtc,
};
