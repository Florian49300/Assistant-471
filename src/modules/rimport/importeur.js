'use strict';
/**
 * Rimport – lecture des exports d'écritures Ciel / Sage (ou de tout logiciel) et regroupement en écritures.
 *
 * Deux formats, choisis dans la fiche client (`format`) :
 *   - "fec"      : Fichier des Écritures Comptables (format légal, 18 colonnes, produit par Ciel et Sage).
 *                  Colonnes et dates reconnues automatiquement.
 *   - "colonnes" : tout autre export texte (CSV / TXT) ; la fiche décrit le séparateur, les colonnes et le format de date.
 *
 * Sortie au format commun du portail (comme l'Import caisse) :
 *   { cle, journal, journalSource, piece, date, libelle, lignes[{compte, libelleCompte, debit, credit}], anomalies[], alertes[] }
 * Montants en centimes entiers. Rien n'est deviné : journal non mappé, colonne absente, date ou montant illisible = pièce bloquée.
 */
const { lireCsv, enCentimes } = require('../caisse/importeurs/jalia-caisse');

// Colonnes du FEC (arrêté du 29/07/2013) — noms officiels
const COLONNES_FEC = {
  journal: 'JournalCode', journalLib: 'JournalLib', numeroEcriture: 'EcritureNum', date: 'EcritureDate',
  compte: 'CompteNum', compteLib: 'CompteLib', compteAux: 'CompAuxNum', compteAuxLib: 'CompAuxLib',
  piece: 'PieceRef', pieceDate: 'PieceDate', libelle: 'EcritureLib', debit: 'Debit', credit: 'Credit',
};

// ---------- Décodage et lecture ----------
function decoder(buffer, encodage = 'auto') {
  if (encodage && encodage !== 'auto') return new TextDecoder(encodage).decode(buffer);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buffer); }
  catch { return new TextDecoder('windows-1252').decode(buffer); }
}

/** Séparateur : celui de la fiche, sinon le plus fréquent sur la 1re ligne parmi tab, |, ;, ",". */
function separateur(texte, choix = 'auto') {
  if (choix && choix !== 'auto') return choix === 'tab' ? '\t' : choix;
  const l1 = texte.replace(/^﻿/, '').split(/\r?\n/)[0] || '';
  const candidats = ['\t', '|', ';', ','].map((s) => [s, l1.split(s).length - 1]);
  candidats.sort((a, b) => b[1] - a[1]);
  return candidats[0][1] > 0 ? candidats[0][0] : ';';
}

const normaliser = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/gi, '').toLowerCase();

/** Index d'une colonne : nombre (position, 1 = première) ou nom d'en-tête (casse et accents ignorés). */
function indexColonne(spec, entetes) {
  if (spec === undefined || spec === null || spec === '') return -1;
  if (typeof spec === 'number') return spec - 1;
  const n = normaliser(spec);
  return entetes.findIndex((e) => normaliser(e) === n);
}

// ---------- Dates ----------
const FORMATS_DATE = {
  'AAAAMMJJ': /^(\d{4})(\d{2})(\d{2})$/,
  'AAAA-MM-JJ': /^(\d{4})-(\d{2})-(\d{2})/,
  'JJ/MM/AAAA': /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/,
  'JJ/MM/AA': /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2})$/,
  'JJMMAA': /^(\d{2})(\d{2})(\d{2})$/,
  'JJMMAAAA': /^(\d{2})(\d{2})(\d{4})$/,
};
function lireDate(v, format) {
  const s = String(v || '').trim().split(' ')[0];
  const essais = format && format !== 'auto' ? [format] : ['AAAAMMJJ', 'AAAA-MM-JJ', 'JJ/MM/AAAA', 'JJ/MM/AA'];
  for (const f of essais) {
    const m = s.match(FORMATS_DATE[f]);
    if (!m) continue;
    let a, mo, j;
    if (f.startsWith('AAAA')) [a, mo, j] = [m[1], m[2], m[3]];
    else [j, mo, a] = [m[1], m[2], m[3]];
    if (a.length === 2) a = (Number(a) > 70 ? '19' : '20') + a;
    const iso = `${a}-${String(mo).padStart(2, '0')}-${String(j).padStart(2, '0')}`;
    const d = new Date(iso + 'T00:00:00Z');
    if (!isNaN(d) && d.toISOString().slice(0, 10) === iso) return iso;
  }
  return null;
}

// ---------- Montants ----------
function lireMontant(v) {
  const s = String(v ?? '').trim();
  if (s === '') return 0;
  return enCentimes(s.replace(/[€\s ]/g, ''));
}

/** Sens d'un montant pour le format « montant + sens » : D / C, Débit / Crédit, + / - (fiche : valeurs debit / credit). */
function estDebit(sens, config) {
  const s = normaliser(sens);
  const deb = (config.sens && config.sens.debit) || ['d', 'debit', '+'];
  const cre = (config.sens && config.sens.credit) || ['c', 'credit', '-'];
  if ([].concat(deb).map(normaliser).includes(s)) return true;
  if ([].concat(cre).map(normaliser).includes(s)) return false;
  return null;
}

// ---------- Fichiers à sections (ex. format Rimport : ##Section Dos / Mvt / Tiers / Jnl) ----------
/** Garde seulement les lignes de la section demandée : entre « ##Section<sép>Nom » et la ligne « ## » suivante. */
function extraireSection(texte, nom) {
  const lignes = texte.replace(/^\uFEFF/, '').split(/\r?\n/);
  const debut = lignes.findIndex((l) => new RegExp(`^##\\s*Section[\\s"]+${nom}["\\s]*$`, 'i').test(l.trim()));
  if (debut < 0) throw new Error(`section « ${nom} » introuvable dans le fichier (ligne « ##Section ${nom} » attendue)`);
  const res = [];
  for (let i = debut + 1; i < lignes.length && !lignes[i].startsWith('##'); i++) res.push(lignes[i]);
  return res.join('\n');
}

/** Section des tiers : { compte: nom }. Réglage de la fiche : tiers = { section, colonnes: { compte, nom } } (positions). */
function lireTiers(texte, cfg) {
  let bloc;
  try { bloc = extraireSection(texte, cfg.section || 'Tiers'); } catch { return {}; }
  const sep = separateur(bloc, cfg.separateur || 'auto');
  const col = cfg.colonnes || { compte: 1, nom: 2 };
  const res = {};
  for (const l of lireCsv(bloc, sep)) {
    const compte = String(l[col.compte - 1] || '').replace(/\s/g, '').toUpperCase();
    const nom = String(l[col.nom - 1] || '').trim() || String(l[(col.nomSecours || 2) - 1] || '').trim();
    if (compte && nom) res[compte] = nom;
  }
  return res;
}

// ---------- Mise en forme ----------
// « {a|b|c} » : première valeur non vide (ex. « {tiers|libelle} » = nom du tiers, sinon libellé du fichier)
function formater(modele, valeurs) {
  return String(modele || '{piece}').replace(/\{([\w|]+)\}/g, (_, k) => {
    for (const cle of k.split('|')) if (valeurs[cle] !== undefined && String(valeurs[cle]).trim() !== '') return String(valeurs[cle]);
    return '';
  });
}

/**
 * Lit le fichier et construit les écritures.
 * @returns {{ pieces, resume }}
 */
function parser(texte, client) {
  const fichier = client.fichier || {};
  const fec = client.format === 'fec';
  // Noms des tiers (section Tiers du fichier) : servent de libellé aux comptes à créer dans Pennylane
  const nomsTiers = client.tiers ? lireTiers(texte, client.tiers) : {};
  if (fichier.section) texte = extraireSection(texte, fichier.section);
  const sep = separateur(texte, fichier.separateur || 'auto');
  let lignes = lireCsv(texte.replace(/^﻿/, ''), sep).filter((l) => l.some((c) => String(c).trim() !== ''));
  lignes = lignes.slice(Number(fichier.lignesIgnorees) || 0);
  const avecEntete = fec || fichier.entete !== false;
  const entetes = avecEntete ? (lignes.shift() || []).map((x) => String(x).trim()) : [];

  const spec = fec ? { ...COLONNES_FEC, ...(client.colonnes || {}) } : client.colonnes || {};
  const idx = {};
  for (const k of Object.keys(spec)) idx[k] = indexColonne(spec[k], entetes);

  const manquantes = ['journal', 'date', 'compte']
    .concat(idx.montant >= 0 ? ['montant', 'sens'] : ['debit', 'credit'])
    .filter((k) => idx[k] === undefined || idx[k] < 0);
  if (manquantes.length) {
    const noms = manquantes.map((k) => `${k}${spec[k] ? ` (« ${spec[k]} »)` : ''}`).join(', ');
    throw new Error(`colonnes introuvables dans le fichier : ${noms}${entetes.length ? `. En-têtes lus : ${entetes.slice(0, 20).join(' | ')}` : ''}`);
  }

  const formatDate = fec ? 'AAAAMMJJ' : client.formatDate || 'auto';
  const val = (l, k) => (idx[k] >= 0 ? String(l[idx[k]] ?? '').trim() : '');
  const journaux = client.journaux || {};
  const regroupement = client.regroupement || (fec ? 'numeroEcriture' : 'piece');
  const comptesExacts = client.comptes || {};
  const parPrefixe = Object.entries(client.comptesParPrefixe || {}).sort((a, b) => b[0].length - a[0].length);

  const groupes = new Map();
  let totalDebit = 0, totalCredit = 0, nbLignes = 0, ignorees = 0;
  const parJournalSource = {};

  lignes.forEach((l, i) => {
    const n = i + 1 + (avecEntete ? 1 : 0) + (Number(fichier.lignesIgnorees) || 0);
    const jSrc = val(l, 'journal');
    const dateBrute = val(l, 'date');
    const date = lireDate(dateBrute, formatDate);
    const anomalies = [];
    if (!date) anomalies.push(`ligne ${n} : date illisible « ${dateBrute} »`);

    let debit = 0, credit = 0;
    try {
      if (idx.montant >= 0) {
        const m = lireMontant(val(l, 'montant'));
        const sens = estDebit(val(l, 'sens'), client);
        if (sens === null) anomalies.push(`ligne ${n} : sens illisible « ${val(l, 'sens')} »`);
        else if (sens) debit = m; else credit = m;
      } else {
        debit = lireMontant(val(l, 'debit'));
        credit = lireMontant(val(l, 'credit'));
      }
    } catch (e) { anomalies.push(`ligne ${n} : ${e.message}`); }
    // Montants négatifs : passés de l'autre côté
    if (debit < 0) { credit -= debit; debit = 0; }
    if (credit < 0) { debit -= credit; credit = 0; }
    if (debit && credit) { const net = debit - credit; debit = Math.max(net, 0); credit = Math.max(-net, 0); }
    if (!debit && !credit && !anomalies.length) { ignorees++; return; }

    // Compte : auxiliaire (tiers) si demandé et présent, sinon général ; puis correspondances de la fiche
    let compte = val(l, 'compte');
    const aux = val(l, 'compteAux');
    if (client.comptesTiers === 'auxiliaire' && aux) compte = aux;
    compte = compte.replace(/\s/g, '').toUpperCase();
    const compteFichier = compte;
    const libCompte = val(l, 'compteLib');
    const libAux = compteFichier === aux.replace(/\s/g, '').toUpperCase() ? val(l, 'compteAuxLib') : '';
    const nomCompte = nomsTiers[compteFichier] || libAux || (libCompte && libCompte.toUpperCase() !== compteFichier ? libCompte : '') || val(l, 'libelle') || compteFichier;
    if (Object.prototype.hasOwnProperty.call(comptesExacts, compte)) {
      const cible = comptesExacts[compte];
      if (cible === null || String(cible).trim() === '') anomalies.push(`compte ${compte}${nomCompte !== compte ? ` (${nomCompte})` : ''} : compte de remplacement à renseigner dans la table de correspondance de la fiche (rubrique "comptes")`);
      else compte = String(cible).replace(/\s/g, '').toUpperCase();
    } else {
      const p = parPrefixe.find(([pre]) => compte.startsWith(pre));
      if (p) compte = String(p[1]);
    }

    const jPL = journaux[jSrc] !== undefined ? journaux[jSrc] : journaux['*'];
    if (!jPL) anomalies.push(`journal « ${jSrc} » sans correspondance Pennylane dans la fiche client (rubrique "journaux")`);

    const piece = val(l, 'piece');
    const numEcr = val(l, 'numeroEcriture');
    const cleGroupe = regroupement === 'numeroEcriture' ? `${jSrc}|${numEcr}`
      : regroupement === 'piece+date' ? `${jSrc}|${piece}|${date}` : `${jSrc}|${piece}`;
    const lib = val(l, 'libelle');

    if (!groupes.has(cleGroupe)) {
      groupes.set(cleGroupe, { jSrc, jPL: jPL || jSrc, piece, numEcr, date, libelle: lib, lignes: [], anomalies: [], alertes: [], dates: new Set() });
    }
    const g = groupes.get(cleGroupe);
    g.lignes.push({ compteSource: compteFichier, compte, libelleCompte: (lib || libCompte || compte).slice(0, 255), nomCompte: nomCompte.slice(0, 255), debit, credit });
    g.anomalies.push(...anomalies);
    if (date) g.dates.add(date);
    if (!g.libelle && lib) g.libelle = lib;
    totalDebit += debit; totalCredit += credit; nbLignes++;
    parJournalSource[jSrc] = (parJournalSource[jSrc] || 0) + 1;
  });

  const pieces = [];
  for (const g of groupes.values()) {
    if (g.dates.size > 1) g.alertes.push(`lignes à des dates différentes (${[...g.dates].sort().join(', ')}) : date retenue ${g.date}`);
    if (!g.piece && regroupement !== 'numeroEcriture') g.anomalies.push('numéro de pièce vide');
    // {tiers} : nom du compte de tiers de l'écriture (préfixes de « libelleTiers », par défaut 401 et 411)
    const prefTiers = (client.libelleTiers && client.libelleTiers.prefixes) || ['401', '411'];
    const ligneTiers = g.lignes.find((x) => prefTiers.some((pre) => String(x.compteSource).startsWith(pre)));
    const valeurs = { journal: g.jPL, journalSource: g.jSrc, piece: g.piece, num: g.numEcr, date: g.date || '', aaaa: (g.date || '').slice(0, 4), mm: (g.date || '').slice(5, 7), tiers: ligneTiers ? ligneTiers.nomCompte : '' };
    // Modèles par journal du fichier (« formatsPieceParJournal », « libellesParJournal »), sinon modèle général
    const modelePiece = (client.formatsPieceParJournal || {})[g.jSrc] || client.formatPiece || (fec ? '{journalSource}{num}' : '{piece}');
    const pieceNum = formater(modelePiece, valeurs).slice(0, 100);
    const modeleLib = (client.libellesParJournal || {})[g.jSrc] || client.libellePiece || '{libelle}';
    const libelle = formater(modeleLib, { ...valeurs, libelle: g.libelle }).slice(0, 255) || pieceNum;
    // « libelleLignes": "ecriture" » : chaque ligne reprend le libellé de l'écriture (utile quand le fichier n'a qu'une référence)
    if (client.libelleLignes === 'ecriture') for (const x of g.lignes) x.libelleCompte = libelle;
    pieces.push({
      cle: `${g.jPL}|${pieceNum}|${g.date}`,
      journal: g.jPL,
      journalSource: g.jSrc,
      piece: pieceNum,
      date: g.date,
      libelle,
      lignes: g.lignes,
      anomalies: [...new Set(g.anomalies)],
      alertes: g.alertes,
    });
  }
  pieces.sort((a, b) => String(a.date).localeCompare(String(b.date)) || a.journal.localeCompare(b.journal) || a.piece.localeCompare(b.piece));

  const dates = pieces.map((p) => p.date).filter(Boolean).sort();
  return {
    pieces,
    resume: {
      lignes: nbLignes,
      lignesIgnorees: ignorees,
      periode: dates.length ? [dates[0], dates[dates.length - 1]] : null,
      journaux: parJournalSource,
      rapprochement: [
        { libelle: 'Total débit du fichier', fichier: totalDebit, ecritures: pieces.reduce((s, p) => s + p.lignes.reduce((t, l) => t + l.debit, 0), 0) },
        { libelle: 'Total crédit du fichier', fichier: totalCredit, ecritures: pieces.reduce((s, p) => s + p.lignes.reduce((t, l) => t + l.credit, 0), 0) },
      ],
    },
  };
}

module.exports = {
  id: 'ecritures',
  nom: 'Export d\'écritures (FEC ou colonnes paramétrées)',
  accept: '.txt,.csv,.fec',
  importer(buffer, client, { nomFichier = '' } = {}) {
    if (client.controleNomFichier && !new RegExp(client.controleNomFichier, 'i').test(nomFichier)) {
      throw new Error(`le nom du fichier « ${nomFichier} » ne correspond pas à celui attendu pour ${client.nom}`);
    }
    return parser(decoder(buffer, (client.fichier || {}).encodage), client);
  },
  parser, lireDate, separateur, decoder, extraireSection, lireTiers, COLONNES_FEC,
};
