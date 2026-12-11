'use strict';
/**
 * Analyse du FEC – vue par cycle comptable (pour le rapport PDF).
 *
 * Cycles : Trésorerie, Ventes – Clients, Achats – Fournisseurs, Immobilisations, Personnel, Fiscal – TVA,
 * Capitaux propres et financement, Autres opérations. Pour chacun : chiffres clés et points relevés par les
 * contrôles (rangés d'après le compte concerné).
 *
 * Clients et fournisseurs :
 *   - balance âgée à la fin de la période : le solde de chaque tiers est affecté aux factures les plus récentes
 *     (méthode « premier entré, premier réglé ») ; si le FEC est lettré, seules les lignes non lettrées comptent.
 *     L'âge se calcule depuis la date de la facture (le FEC ne donne pas l'échéance) ;
 *   - délai de paiement « comptable » : solde en fin de période / facturation TTC × nombre de jours de la période ;
 *   - délai de paiement réel, si le FEC est lettré : écart pondéré par les montants entre la date de chaque facture
 *     et celle de son règlement (lettrages hors à-nouveaux), avec la part réglée au-delà de 60 jours
 *     (plafond légal : 60 jours à compter de la facture, ou 45 jours fin de mois si le contrat le prévoit).
 * Montants en centimes.
 */

const CYCLES = [
  { id: 'tresorerie', titre: 'Trésorerie' },
  { id: 'ventes', titre: 'Ventes – Clients' },
  { id: 'achats', titre: 'Achats – Fournisseurs' },
  { id: 'immobilisations', titre: 'Immobilisations' },
  { id: 'personnel', titre: 'Personnel' },
  { id: 'fiscal', titre: 'Fiscal – TVA' },
  { id: 'capitaux', titre: 'Capitaux propres et financement' },
  { id: 'autres', titre: 'Autres opérations' },
];

const TRANCHES = [
  { jusqua: 30, libelle: '0 à 30 j' },
  { jusqua: 60, libelle: '31 à 60 j' },
  { jusqua: 90, libelle: '61 à 90 j' },
  { jusqua: 180, libelle: '91 à 180 j' },
  { jusqua: Infinity, libelle: 'plus de 180 j' },
];

const jours = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
const commence = (c, prefixes) => prefixes.some((p) => String(c).startsWith(p));

/** Cycle d'un numéro de compte. */
function cycleDuCompte(c) {
  c = String(c);
  if (/^(5|47|58)/.test(c)) return 'tresorerie';
  if (/^(41|70|71|72|73|74)/.test(c)) return 'ventes';
  if (/^(40|60|61|62|3)/.test(c)) return 'achats';
  if (/^(2|68|78|675|775)/.test(c)) return 'immobilisations';
  if (/^(42|43|64)/.test(c)) return 'personnel';
  if (/^(44|63|69)/.test(c)) return 'fiscal';
  if (/^(1|45|66|76)/.test(c)) return 'capitaux';
  return 'autres';
}

/** Cycle d'un point relevé : d'après le contrôle, sinon d'après le compte. */
function cycleDuPoint(idControle, ligne) {
  if (['charges-immo', 'amortissements', 'mouvements-immo'].includes(idControle)) return 'immobilisations';
  if (['tva-sans-facture', 'taux-tva', 'tva-non-recuperable'].includes(idControle)) return 'fiscal';
  const compte = String(ligne.compte || '').trim().split(/[\s/]/)[0];
  return cycleDuCompte(compte);
}

// ---------- Tiers ----------
const SENS = {
  clients: { prefixe: /^41[1-8]/, normal: (l) => l.debit - l.credit, facture: (l) => l.debit > 0 && l.credit === 0 },
  fournisseurs: { prefixe: /^40[1-8]/, normal: (l) => l.credit - l.debit, facture: (l) => l.credit > 0 && l.debit === 0 },
};
const cleTiers = (l) => (l.aux ? `${l.compte.slice(0, 3)}|${l.aux}` : l.compte);
const nomTiers = (l) => (l.aux ? (l.auxLib || l.aux) : (l.compteLib || l.compte)).trim();

function lignesDe(fec, type) {
  return fec.lignes.filter((l) => SENS[type].prefixe.test(l.compte));
}

function lettrageUtilise(lignes) {
  return lignes.length > 0 && lignes.filter((l) => l.lettrage).length / lignes.length >= 0.1;
}

function balanceAgee(fec, type) {
  const s = SENS[type];
  const lignes = lignesDe(fec, type);
  const lettre = lettrageUtilise(lignes);
  const parTiers = new Map();
  for (const l of lignes) {
    if (lettre && l.lettrage) continue;
    const k = cleTiers(l);
    if (!parTiers.has(k)) parTiers.set(k, { cle: k, nom: nomTiers(l), compte: l.aux || l.compte, lignes: [] });
    parTiers.get(k).lignes.push(l);
  }
  const totaux = TRANCHES.map(() => 0);
  let inverse = 0;
  const tiers = [];
  for (const t of parTiers.values()) {
    const solde = t.lignes.reduce((x, l) => x + s.normal(l), 0);
    const tranches = TRANCHES.map(() => 0);
    if (solde <= 0) {
      if (solde < 0) { inverse += solde; tiers.push({ nom: t.nom, compte: t.compte, solde, tranches, inverse: solde }); }
      continue;
    }
    // Solde affecté aux factures les plus récentes
    let reste = solde;
    const factures = t.lignes.filter((l) => s.normal(l) > 0).sort((a, b) => b.date.localeCompare(a.date));
    for (const f of factures) {
      if (reste <= 0) break;
      const part = Math.min(reste, s.normal(f));
      const age = Math.max(0, jours(f.date, fec.fin));
      const i = TRANCHES.findIndex((x) => age <= x.jusqua);
      tranches[i] += part;
      reste -= part;
    }
    if (reste > 0) tranches[TRANCHES.length - 1] += reste; // reliquat sans facture identifiable
    tranches.forEach((v, i) => { totaux[i] += v; });
    tiers.push({ nom: t.nom, compte: t.compte, solde, tranches, inverse: 0 });
  }
  tiers.sort((a, b) => Math.abs(b.solde) - Math.abs(a.solde));
  const total = totaux.reduce((a, b) => a + b, 0);
  return {
    methode: lettre ? 'lignes non lettrées' : 'sans lettrage (solde affecté aux factures les plus récentes)',
    tranches: TRANCHES.map((t) => t.libelle), totaux, total, inverse,
    nbTiers: tiers.filter((t) => t.solde > 0).length, tiers,
  };
}

function delais(fec, type) {
  const s = SENS[type];
  const lignes = lignesDe(fec, type);
  const periode = Math.max(1, jours(fec.debut, fec.fin) + 1);
  // Facturation TTC de la période : factures hors à-nouveaux et hors écritures de banque / caisse
  const tresorerie = new Set(fec.ecritures.filter((e) => e.lignes.some((l) => /^5[13]/.test(l.compte))).map((e) => e.cle));
  const facturation = lignes.filter((l) => !l.an && !tresorerie.has(`${l.journal}|${l.num}`)).reduce((x, l) => x + Math.max(0, s.normal(l)), 0);
  const solde = lignes.reduce((x, l) => x + s.normal(l), 0);
  const comptable = facturation > 0 && solde > 0 ? Math.round((solde / facturation) * periode) : null;

  let reel = null;
  if (lettrageUtilise(lignes)) {
    const groupes = new Map();
    for (const l of lignes) {
      if (!l.lettrage) continue;
      const k = `${cleTiers(l)}|${l.lettrage}`;
      if (!groupes.has(k)) groupes.set(k, { nom: nomTiers(l), cleT: cleTiers(l), lignes: [] });
      groupes.get(k).lignes.push(l);
    }
    const repartition = [{ libelle: '0 à 30 j', max: 30, montant: 0 }, { libelle: '31 à 45 j', max: 45, montant: 0 }, { libelle: '46 à 60 j', max: 60, montant: 0 }, { libelle: 'plus de 60 j', max: Infinity, montant: 0 }];
    const parTiers = new Map();
    let somme = 0, pondere = 0, nb = 0;
    for (const g of groupes.values()) {
      if (g.lignes.some((l) => l.an)) continue;
      const factures = g.lignes.filter((l) => s.normal(l) > 0);
      const reglements = g.lignes.filter((l) => s.normal(l) < 0);
      const mf = factures.reduce((x, l) => x + s.normal(l), 0);
      const mr = -reglements.reduce((x, l) => x + s.normal(l), 0);
      if (!mf || !mr) continue;
      const dateRgl = reglements.reduce((x, l) => x + -s.normal(l) * Date.parse(`${l.date}T00:00:00Z`), 0) / mr;
      for (const f of factures) {
        const d = Math.max(0, Math.round((dateRgl - Date.parse(`${f.date}T00:00:00Z`)) / 86400000));
        const m = s.normal(f);
        somme += m; pondere += m * d; nb++;
        repartition.find((r) => d <= r.max).montant += m;
        if (!parTiers.has(g.cleT)) parTiers.set(g.cleT, { nom: g.nom, montant: 0, pondere: 0, nb: 0 });
        const t = parTiers.get(g.cleT);
        t.montant += m; t.pondere += m * d; t.nb++;
      }
    }
    if (somme > 0) {
      reel = {
        moyen: Math.round(pondere / somme), factures: nb, montant: somme,
        repartition: repartition.map((r) => ({ libelle: r.libelle, montant: r.montant, part: r.montant / somme })),
        auDela60: repartition[3].montant / somme,
        tiers: [...parTiers.values()].map((t) => ({ nom: t.nom, montant: t.montant, factures: t.nb, delai: Math.round(t.pondere / t.montant) }))
          .sort((a, b) => b.montant - a.montant),
      };
    }
  }
  return { periode, facturation, solde, comptable, reel };
}

// ---------- Chiffres clés ----------
function chiffres(fec) {
  const ops = fec.lignes.filter((l) => !l.an);
  const net = (pred, lignes = fec.lignes) => lignes.filter((l) => pred(l.compte)).reduce((x, l) => x + l.debit - l.credit, 0);
  const p = (...pre) => (c) => commence(c, pre);
  const sauf = (pre, exclus) => (c) => commence(c, pre) && !commence(c, exclus);
  const ca = -net(p('70'), ops);
  const produits = -net(p('7'), ops);
  const charges = net(p('6'), ops);
  // Écritures de déclaration de TVA : elles mouvementent 4455 / 44567 ou soldent la TVA collectée au débit
  const declaration = new Set(fec.ecritures.filter((e) => !e.an && e.lignes.some((l) => /^(4455|44567)/.test(l.compte) || (l.compte.startsWith('4457') && l.debit > 0)) && !e.lignes.some((l) => l.compte[0] === '7')).map((e) => e.cle));
  const parMois = new Map();
  for (const l of ops) if (l.compte.startsWith('70')) parMois.set(l.date.slice(0, 7), (parMois.get(l.date.slice(0, 7)) || 0) + l.credit - l.debit);
  return {
    ca, produits, charges, resultat: produits - charges,
    caMensuel: [...parMois.entries()].sort().map(([mois, montant]) => ({ mois, montant })),
    tresorerie: {
      banques: net(p('51')), caisse: net(p('53')), virements: net(p('58')),
      encaissements: ops.filter((l) => /^5[13]/.test(l.compte)).reduce((x, l) => x + l.debit, 0),
      decaissements: ops.filter((l) => /^5[13]/.test(l.compte)).reduce((x, l) => x + l.credit, 0),
      attente: net(p('471', '472', '473', '474', '475')),
    },
    ventes: { ca, autresProduits: -net(p('71', '72', '73', '74', '75'), ops), clients: net(sauf(['411', '413', '416', '417', '418'], [])), avancesRecues: -net(p('419')) },
    achats: {
      achats: net(p('60'), ops), externes: net(p('61', '62'), ops), fournisseurs: -net(p('401', '403', '404', '405', '408')), avancesVersees: net(p('409')),
      stocks: net(p('3')),
    },
    immobilisations: {
      brut: net(sauf(['20', '21', '22', '23', '26', '27'], ['209', '219', '229', '239', '269', '279'])), amortissements: -net(p('28', '29')),
      acquisitions: ops.filter((l) => /^2[0-3]/.test(l.compte) && !/^2[0-3]9/.test(l.compte)).reduce((x, l) => x + l.debit, 0),
      dotations: net(p('68'), ops),
    },
    personnel: { salaires: net(p('641', '644'), ops), charges: net(p('645', '646', '647', '648'), ops), dettes: -net(p('42', '43')) },
    fiscal: {
      // Hors écritures de déclaration (qui soldent 4456 / 4457 vers 4455 ou 44567)
      collectee: ops.filter((l) => l.compte.startsWith('4457') && !declaration.has(`${l.journal}|${l.num}`)).reduce((x, l) => x + l.credit - l.debit, 0),
      deductible: ops.filter((l) => l.compte.startsWith('4456') && !l.compte.startsWith('44567') && !declaration.has(`${l.journal}|${l.num}`)).reduce((x, l) => x + l.debit - l.credit, 0),
      creditTva: net(p('44567')),
      soldeTva: -net(p('445')), impots: net(p('63'), ops), is: net(p('695', '696', '698', '699'), ops),
    },
    capitaux: {
      capital: -net(p('101', '102', '103', '104')), exploitant: -net(p('108')), reserves: -net(p('106', '11', '12')), emprunts: -net(sauf(['16'], ['169'])), associes: -net(p('455')),
      interets: net(p('66'), ops),
    },
  };
}

function parCycles(fec, rapport) {
  const points = Object.fromEntries(CYCLES.map((c) => [c.id, []]));
  for (const c of rapport.controles) {
    for (const l of c.lignes) points[cycleDuPoint(c.id, l)].push({ ...l, controle: c.titre, idControle: c.id });
  }
  const ordre = (a, b) => (a.gravite === b.gravite ? Math.abs(b.montant ?? b.solde ?? 0) - Math.abs(a.montant ?? a.solde ?? 0) : a.gravite === 'anomalie' ? -1 : 1);
  for (const k of Object.keys(points)) points[k].sort(ordre);
  return {
    chiffres: chiffres(fec),
    clients: { balance: balanceAgee(fec, 'clients'), delais: delais(fec, 'clients') },
    fournisseurs: { balance: balanceAgee(fec, 'fournisseurs'), delais: delais(fec, 'fournisseurs') },
    cycles: CYCLES.map((c) => ({
      ...c, points: points[c.id],
      anomalies: points[c.id].filter((l) => l.gravite === 'anomalie').length,
      aVerifier: points[c.id].filter((l) => l.gravite !== 'anomalie').length,
    })),
  };
}

module.exports = { parCycles, balanceAgee, delais, cycleDuCompte, CYCLES, TRANCHES };
