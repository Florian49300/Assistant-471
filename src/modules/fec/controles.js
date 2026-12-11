'use strict';
/**
 * Analyse du FEC – contrôles.
 *
 * Trois familles (choix du cabinet, 11/12/2026) :
 *   - classement    : soldes anormaux, libellés qui ne correspondent pas au compte ;
 *   - immobilisations : achats importants passés en charges, amortissements, acquisitions et cessions ;
 *   - tva-tiers     : TVA déductible sans facture fournisseur, taux incohérents, TVA sur dépenses qui n'en ont pas,
 *                     comptes d'attente non soldés, tiers non lettrés anciens, doublons de factures.
 *
 * Chaque contrôle renvoie { id, famille, titre, explication, colonnes[], lignes[], info? } ;
 * chaque ligne porte une `gravite` : « anomalie » (à corriger) ou « à vérifier » (à regarder, peut être normal).
 * Rien n'est corrigé : l'outil signale, le collaborateur décide. Montants en centimes.
 */
const { normaliser } = require('./lecture');

const OPTIONS_DEFAUT = { seuilImmo: 50000, delaiLettrage: 90, seuilSolde: 100 };
const ANOMALIE = 'anomalie';
const A_VERIFIER = 'à vérifier';

const commence = (compte, prefixes) => prefixes.some((p) => String(compte).startsWith(p));
const texte = (s) => ` ${String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9%]+/g, ' ').trim()} `;
const estTiers = (c) => /^4(0[1-8]|1[1-8])/.test(c);
const estFournisseur = (c) => /^40[1-8]/.test(c);
const cleTiers = (l) => (l.aux ? `${l.compte.slice(0, 3)}|${l.aux}` : l.compte);
const nomTiers = (l) => (l.aux ? `${l.aux} ${l.auxLib}` : `${l.compte} ${l.compteLib}`).trim();
const jourAvant = (iso, jours) => new Date(Date.parse(`${iso}T00:00:00Z`) - jours * 86400000).toISOString().slice(0, 10);

// ---------- Soldes ----------
function soldes(lignes, cle = (l) => l.compte, lib = (l) => l.compteLib) {
  const m = new Map();
  for (const l of lignes) {
    const k = cle(l);
    if (!m.has(k)) m.set(k, { cle: k, compte: l.compte, libelle: lib(l), debit: 0, credit: 0, nb: 0 });
    const s = m.get(k);
    s.debit += l.debit; s.credit += l.credit; s.nb++;
    if (!s.libelle && lib(l)) s.libelle = lib(l);
  }
  for (const s of m.values()) s.solde = s.debit - s.credit;
  return [...m.values()];
}

// =====================================================================
// 1. CLASSEMENT
// =====================================================================

// Sens anormal du solde : D = un solde débiteur est anormal, C = un solde créditeur est anormal
const REGLES_SOLDES = [
  { prefixes: ['401', '403', '404', '405', '408'], anormal: 'D', parTiers: true, gravite: A_VERIFIER, motif: 'fournisseur débiteur : avoir à recevoir, acompte versé (à classer en 4091) ou facture payée deux fois ?' },
  { prefixes: ['411', '413', '416', '418'], anormal: 'C', parTiers: true, gravite: A_VERIFIER, motif: 'client créditeur : acompte reçu (à classer en 4191), avoir à rembourser ou règlement encaissé deux fois ?' },
  { prefixes: ['512', '514', '517'], anormal: 'C', gravite: A_VERIFIER, motif: 'banque créditrice : découvert à vérifier avec le relevé (à reclasser en 519 en fin d\'exercice) ou écriture manquante' },
  { prefixes: ['53'], anormal: 'C', gravite: ANOMALIE, motif: 'caisse créditrice : une caisse ne peut pas être négative (recette non saisie ou dépense en double)' },
  { prefixes: ['455'], anormal: 'D', gravite: ANOMALIE, motif: 'compte courant d\'associé débiteur : interdit pour un associé personne physique en SARL / SA (abus de biens sociaux), intérêts à facturer' },
  { prefixes: ['4456'], exclus: ['44567'], anormal: 'C', gravite: A_VERIFIER, motif: 'TVA déductible créditrice : avoir fournisseur ou erreur de sens' },
  { prefixes: ['4457'], anormal: 'D', gravite: A_VERIFIER, motif: 'TVA collectée débitrice : avoir client ou erreur de sens' },
  { prefixes: ['16'], exclus: ['169'], anormal: 'D', gravite: ANOMALIE, motif: 'emprunt débiteur : échéances passées en capital au-delà du tableau d\'amortissement ?' },
  { prefixes: ['101', '104', '1061', '1063', '1068'], anormal: 'D', gravite: ANOMALIE, motif: 'capital ou réserve débiteur : erreur d\'affectation ?' },
  { prefixes: ['20', '21', '22', '23', '26', '27'], anormal: 'C', gravite: ANOMALIE, motif: 'immobilisation créditrice : cession ou sortie mal passée ?' },
  { prefixes: ['28', '29', '39', '49', '59'], anormal: 'D', gravite: ANOMALIE, motif: 'amortissement ou dépréciation débiteur : reprise ou sortie mal passée ?' },
  { prefixes: ['421', '425'], anormal: 'D', gravite: A_VERIFIER, motif: 'salarié débiteur : avance ou acompte non régularisé ?' },
  { prefixes: ['6'], exclus: ['603', '609', '619', '629', '6419'], anormal: 'C', gravite: ANOMALIE, motif: 'compte de charge créditeur : avoir ou remboursement mal classé, ou produit passé en charge ?' },
  { prefixes: ['7'], exclus: ['709', '713', '7419'], anormal: 'D', gravite: ANOMALIE, motif: 'compte de produit débiteur : avoir ou charge passée en produit ?' },
];

function controleSoldes(fec, opt) {
  const res = [];
  const parCompte = soldes(fec.lignes);
  const tiers = soldes(fec.lignes.filter((l) => estTiers(l.compte)), cleTiers, (l) => (l.aux ? l.auxLib : l.compteLib));
  for (const r of REGLES_SOLDES) {
    const source = r.parTiers ? tiers : parCompte;
    for (const s of source) {
      if (!commence(s.compte, r.prefixes) || (r.exclus && commence(s.compte, r.exclus))) continue;
      const anormal = r.anormal === 'D' ? s.solde >= opt.seuilSolde : -s.solde >= opt.seuilSolde;
      if (!anormal) continue;
      res.push({
        gravite: r.gravite, compte: r.parTiers ? s.cle.replace('|', ' / ') : s.compte, libelle: s.libelle,
        solde: s.solde, sens: s.solde > 0 ? 'débiteur' : 'créditeur', motif: r.motif,
      });
    }
  }
  res.sort((a, b) => a.compte.localeCompare(b.compte));
  return {
    id: 'soldes', famille: 'classement', titre: 'Soldes anormaux',
    explication: `Comptes dont le solde de fin de période est dans le mauvais sens (au moins ${(opt.seuilSolde / 100).toLocaleString('fr-FR')} €). Les comptes de tiers sont contrôlés tiers par tiers.`,
    colonnes: [['compte', 'Compte / tiers'], ['libelle', 'Libellé'], ['solde', 'Solde', 'euros'], ['sens', 'Sens'], ['motif', 'Piste']],
    lignes: res,
  };
}

// Mots du libellé → comptes attendus (préfixes). Contrôle limité aux lignes de charges (classe 6) et produits (classe 7).
const REGLES_LIBELLES = [
  { mots: /\b(loyers?|bail commercial)\b/, classe: '6', attendus: ['613', '614'], nature: 'loyer' },
  { mots: /\b(assurances?|axa|maaf|macif|mma|allianz|groupama|generali|maif|hiscox|matmut)\b/, classe: '6', attendus: ['616', '64'], nature: 'assurance' },
  { mots: /\b(honoraires?|expert comptable|expertise comptable|avocats?|notaire|huissier|commissaire aux comptes)\b/, classe: '6', attendus: ['622'], nature: 'honoraires' },
  { mots: /\b(electricite|edf|engie|gaz de france|veolia|saur|eau potable|enedis)\b/, classe: '6', attendus: ['6061', '606', '614'], nature: 'énergie / eau' },
  { mots: /\b(carburants?|gazole|gasoil|essence|sp95|sp98|station service|esso|avia|totalenergies|total access)\b/, classe: '6', attendus: ['606', '625'], nature: 'carburant' },
  { mots: /\b(telephone|orange|sfr|bouygues telecom|free mobile|freebox|livebox|forfait mobile|abonnement internet)\b/, classe: '6', attendus: ['626'], nature: 'télécom' },
  { mots: /\b(frais bancaires|tenue de compte|cotisation carte|frais carte|commission carte|frais de virement|frais sur prelevement)\b/, classe: '6', attendus: ['627', '661'], nature: 'frais bancaires' },
  { mots: /\b(agios|interets? debiteurs?|interets? d emprunt|interets? emprunt)\b/, classe: '6', attendus: ['661', '627'], nature: 'intérêts' },
  { mots: /\b(urssaf|retraite|prevoyance|mutuelle|msa|carsat|humanis|malakoff|ag2r|klesia|cipav|carpimko|carmf)\b/, classe: '6', attendus: ['64', '616'], nature: 'cotisations sociales' },
  { mots: /\b(dgfip|impots? gouv|cfe|cvae|taxe fonciere|taxe d apprentissage|formation professionnelle continue|tvs|taxe sur les vehicules)\b/, classe: '6', attendus: ['63', '695', '696'], nature: 'impôts et taxes' },
  { mots: /\b(amendes?|contraventions?|pv stationnement|antai|majorations? de retard|penalites?)\b/, classe: '6', attendus: ['6712', '671'], nature: 'amende / pénalité (non déductible)' },
  { mots: /\b(restaurants?|repas|brasserie|traiteur|mcdonald s?|mc donald s?|burger king)\b/, classe: '6', attendus: ['625', '6234', '623', '647', '648'], nature: 'repas / réception' },
  { mots: /\b(peages?|parkings?|autoroutes?|sncf|billets? d avion|air france|hotels?|uber|taxis?|aprr|sanef|vinci autoroutes)\b/, classe: '6', attendus: ['625', '6061', '606'], nature: 'déplacements' },
  { mots: /\b(publicite|google ads|facebook ads|meta platforms|annonces? legales?|flyers?|cartes de visite)\b/, classe: '6', attendus: ['623'], nature: 'publicité' },
  { mots: /\b(cadeaux?)\b/, classe: '6', attendus: ['6234', '623'], nature: 'cadeaux' },
  { mots: /\b(la poste|affranchissements?|timbres? poste|colissimo|chronopost|dhl|ups|fedex)\b/, classe: '6', attendus: ['626', '624'], nature: 'affranchissement / transport' },
  { mots: /\b(leasing|credit bail|lld|loa|location longue duree|diac|lixxbail)\b/, classe: '6', attendus: ['612', '613'], nature: 'crédit-bail / location' },
  { mots: /\b(salaires?|net a payer|bulletin de paie|acompte sur salaire)\b/, classe: '6', attendus: ['64'], nature: 'salaires' },
  { mots: /\b(dividendes?)\b/, classe: '6', attendus: [], nature: 'dividendes : distribution du résultat, pas une charge (457)' },
  { mots: /\b(echeance pret|remboursement (d )?emprunt|remboursement pret|echeance emprunt)\b/, classe: '6', attendus: ['661', '616'], nature: 'échéance d\'emprunt : seuls les intérêts et l\'assurance sont des charges (capital en 164)' },
  { mots: /\b(depot de garantie|cautionnement)\b/, classe: '6', attendus: [], nature: 'dépôt de garantie : créance, pas une charge (275)' },
  { mots: /\b(subventions?)\b/, classe: '7', attendus: ['74', '777'], nature: 'subvention' },
  { mots: /\b(cession|vente) (du |d un |de la )?(vehicule|voiture|camion|materiel|machine|immobilisation)\b/, classe: '7', attendus: ['775'], nature: 'cession d\'immobilisation (775 et sortie du bien)' },
];

function controleLibelles(fec) {
  const res = [];
  const vus = new Set();
  for (const l of fec.lignes) {
    if (l.an) continue;
    const classe = l.compte[0];
    if (classe !== '6' && classe !== '7') continue;
    const t = texte(l.libelle);
    for (const r of REGLES_LIBELLES) {
      if (r.classe !== classe || !r.mots.test(t)) continue;
      if (commence(l.compte, r.attendus)) break; // bien classé pour la première règle reconnue
      const k = `${l.journal}|${l.num}|${l.compte}|${r.nature}`;
      if (vus.has(k)) break;
      vus.add(k);
      res.push({
        gravite: r.attendus.length ? A_VERIFIER : ANOMALIE, date: l.date, journal: l.journal, num: l.num, piece: l.piece,
        compte: `${l.compte} ${l.compteLib}`.trim(), libelle: l.libelle, montant: l.debit - l.credit,
        motif: r.attendus.length ? `${r.nature} : compte ${r.attendus.join(' / ')} attendu` : r.nature,
      });
      break;
    }
  }
  return {
    id: 'libelles', famille: 'classement', titre: 'Libellés et comptes',
    explication: 'Lignes de charges et de produits dont le libellé évoque une autre nature que celle du compte utilisé (ex. « loyer » ailleurs qu\'en 613, « amende » ailleurs qu\'en 6712).',
    colonnes: [['date', 'Date', 'date'], ['journal', 'Jnl'], ['num', 'N° écriture'], ['piece', 'Pièce'], ['compte', 'Compte utilisé'], ['libelle', 'Libellé'], ['montant', 'Montant', 'euros'], ['motif', 'Piste']],
    lignes: res,
  };
}

// =====================================================================
// 2. IMMOBILISATIONS
// =====================================================================
// Libellés d'entretien ou de location : pas une acquisition même s'ils citent un bien (« révision véhicule »)
const MOTS_NON_IMMO = /\b(penalites?|locations?|loyers?|entretien|reparations?|revisions?|vidange|pneus?|carburants?|assurances?|abonnements?|maintenance|contrat de service)\b/;
const MOTS_IMMO = /\b(ordinateurs?|pc portable|macbook|imac|laptop|serveur|imprimante|photocopieur|ecran|mobilier|bureau d angle|armoire|rayonnages?|vehicule|voiture|camion|fourgon|utilitaire|scooter|remorque|tracteur|machines?|outillage|materiel|installations?|agencements?|amenagements?|travaux|renovation|climatisation|pompe a chaleur|chaudiere|logiciel|licence perpetuelle|site internet|site web|enseigne|iphone|smartphone|tablette|ipad|caisse enregistreuse|vitrine|four|refrigerateur|chambre froide|lave vaisselle|compresseur|chariot elevateur|echafaudage|alarme|videosurveillance)\b/;
const COMPTES_EQUIPEMENT = ['6063', '6064', '6068', '615'];
const EXCLUS_IMMO = ['601', '602', '603', '604', '607', '608', '609', '6061', '6062', '611', '612', '6132', '616', '617', '618', '62', '63', '64', '65', '66', '67', '68', '69'];

function controleChargesImmo(fec, opt) {
  const res = [];
  for (const l of fec.lignes) {
    if (l.an || l.compte[0] !== '6' || l.debit < opt.seuilImmo) continue;
    const motCle = MOTS_IMMO.test(texte(l.libelle)) && !MOTS_NON_IMMO.test(texte(l.libelle));
    const equipement = commence(l.compte, COMPTES_EQUIPEMENT) || (commence(l.compte, ['606']) && !commence(l.compte, ['6061', '6062']));
    if (commence(l.compte, EXCLUS_IMMO) && !(motCle && commence(l.compte, ['62']))) continue;
    if (!motCle && !equipement) continue;
    res.push({
      gravite: motCle ? ANOMALIE : A_VERIFIER, date: l.date, journal: l.journal, num: l.num, piece: l.piece,
      compte: `${l.compte} ${l.compteLib}`.trim(), libelle: l.libelle, montant: l.debit,
      motif: motCle
        ? `libellé d'immobilisation et montant ≥ ${(opt.seuilImmo / 100).toLocaleString('fr-FR')} € HT : à immobiliser (classe 2) si le bien sert plus d'un an`
        : `dépense d'équipement ou d'entretien ≥ ${(opt.seuilImmo / 100).toLocaleString('fr-FR')} € HT : vérifier la facture (immobilisation ou grosse réparation ?)`,
    });
  }
  res.sort((a, b) => b.montant - a.montant);
  return {
    id: 'charges-immo', famille: 'immobilisations', titre: 'Immobilisations passées en charges',
    explication: `Dépenses de classe 6 d'au moins ${(opt.seuilImmo / 100).toLocaleString('fr-FR')} € HT dont le libellé évoque un bien durable, ou passées en petit équipement / entretien. Tolérance fiscale : les biens de faible valeur (moins de 500 € HT) peuvent rester en charges.`,
    colonnes: [['date', 'Date', 'date'], ['journal', 'Jnl'], ['num', 'N° écriture'], ['piece', 'Pièce'], ['compte', 'Compte'], ['libelle', 'Libellé'], ['montant', 'Montant HT', 'euros'], ['motif', 'Piste']],
    lignes: res,
  };
}

function controleAmortissements(fec) {
  const res = [];
  const parCompte = soldes(fec.lignes);
  const somme = (pred, champ = 'solde') => parCompte.filter((s) => pred(s.compte)).reduce((t, s) => t + s[champ], 0);
  const amortissable = (c) => /^2[01358]/.test(c) && !/^(206|207|211|2[0-3]9|28)/.test(c);
  const brut = somme(amortissable);
  const operations = fec.lignes.filter((l) => !l.an);
  const dotations = operations.filter((l) => l.compte.startsWith('6811')).reduce((t, l) => t + l.debit - l.credit, 0);
  if (brut > 0 && dotations <= 0) {
    res.push({ gravite: A_VERIFIER, compte: '6811', libelle: 'Dotations aux amortissements', montant: brut, motif: `immobilisations amortissables (${(brut / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2 })} € brut) mais aucune dotation sur la période : écritures d'inventaire pas encore passées ?` });
  }
  // Amortissements supérieurs à la valeur brute, par catégorie (2813 ↔ 213)
  const categories = new Set(parCompte.filter((s) => /^28\d\d/.test(s.compte)).map((s) => s.compte.slice(2, 4)));
  for (const cat of categories) {
    const b = somme((c) => c.startsWith(`2${cat}`) && !c.startsWith('28'));
    const a = -somme((c) => c.startsWith(`28${cat}`));
    if (a > b + 100) res.push({ gravite: ANOMALIE, compte: `28${cat}`, libelle: `Amortissements des comptes 2${cat}`, montant: a - b, motif: `amortissements cumulés (${(a / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2 })} €) supérieurs à la valeur brute (${(b / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2 })} €) : sortie d'immobilisation non passée ?` });
  }
  return {
    id: 'amortissements', famille: 'immobilisations', titre: 'Amortissements',
    explication: 'Dotations absentes alors qu\'il y a des immobilisations amortissables, et amortissements cumulés supérieurs à la valeur brute.',
    colonnes: [['compte', 'Compte'], ['libelle', 'Libellé'], ['montant', 'Montant', 'euros'], ['motif', 'Piste']],
    lignes: res,
  };
}

function controleMouvementsImmo(fec) {
  const res = [];
  const ops = fec.lignes.filter((l) => !l.an);
  const immo = (c) => /^2[0-7]/.test(c) && !/^2[0-7]9/.test(c);
  for (const l of ops) {
    if (!immo(l.compte)) continue;
    if (l.debit) res.push({ gravite: A_VERIFIER, date: l.date, journal: l.journal, num: l.num, piece: l.piece, compte: `${l.compte} ${l.compteLib}`.trim(), libelle: l.libelle, montant: l.debit, motif: 'acquisition : vérifier la facture, la date de mise en service et le plan d\'amortissement' });
    if (l.credit) res.push({ gravite: A_VERIFIER, date: l.date, journal: l.journal, num: l.num, piece: l.piece, compte: `${l.compte} ${l.compteLib}`.trim(), libelle: l.libelle, montant: -l.credit, motif: 'sortie : vérifier la cession (775 / 675) et la reprise des amortissements' });
  }
  const produitCession = ops.filter((l) => l.compte.startsWith('775')).reduce((t, l) => t + l.credit - l.debit, 0);
  const sorties = ops.filter((l) => immo(l.compte) && !/^2[67]/.test(l.compte)).reduce((t, l) => t + l.credit, 0);
  const vnc = ops.filter((l) => l.compte.startsWith('675')).reduce((t, l) => t + l.debit - l.credit, 0);
  if (produitCession > 0 && !sorties) res.push({ gravite: ANOMALIE, compte: '775', libelle: 'Produits des cessions d\'éléments d\'actif', montant: produitCession, motif: 'prix de cession enregistré mais aucune immobilisation sortie (classe 2 au crédit) ni valeur nette comptable (675)' });
  if (sorties > 0 && !vnc && !produitCession) res.push({ gravite: A_VERIFIER, compte: '675', libelle: 'Valeurs comptables des éléments d\'actif cédés', montant: sorties, motif: 'immobilisations sorties sans 675 ni 775 : mise au rebut ou cession non comptabilisée ?' });
  return {
    id: 'mouvements-immo', famille: 'immobilisations', titre: 'Acquisitions et cessions de l\'exercice',
    explication: 'Mouvements des comptes d\'immobilisations (classe 2) sur la période, et cohérence des cessions (775 / 675 / sortie du bien).',
    colonnes: [['date', 'Date', 'date'], ['journal', 'Jnl'], ['num', 'N° écriture'], ['piece', 'Pièce'], ['compte', 'Compte'], ['libelle', 'Libellé'], ['montant', 'Montant', 'euros'], ['motif', 'Piste']],
    lignes: res,
  };
}

// =====================================================================
// 3. TVA ET TIERS
// =====================================================================
const estTvaDed = (c) => c.startsWith('4456') && !c.startsWith('44567');
const estTvaCol = (c) => c.startsWith('4457');
const SANS_TVA = ['616', '6712', '671', '63', '64', '66', '68', '69'];
const TAUX = [20, 10, 8.5, 5.5, 2.1, 13, 0.9];
// Carburant d'un véhicule de tourisme : TVA récupérable à 80 %, les 20 % restants vont dans la charge
// → TVA / base = 16 / 104 = 15,38 % (taux « effectif » accepté, signalé seulement par le libellé du compte)
const TAUX_EFFECTIFS = [{ taux: 1600 / 104, reel: 20, note: 'TVA récupérable à 80 % (carburant)' }];
// Hors base : charges sans TVA, et frais bancaires (en partie exonérés : base mixte)
const HORS_BASE = ['63', '64', '616', '627', '66', '67', '68', '69'];
const CARBURANT = /\b(carburants?|gazole|gasoil|essence|sp95|sp98|fioul|gnr)\b/;

function controleTvaSansFacture(fec) {
  const res = [];
  for (const e of fec.ecritures) {
    if (e.an) continue;
    const tva = e.lignes.filter((l) => estTvaDed(l.compte)).reduce((t, l) => t + l.debit - l.credit, 0);
    if (tva <= 0) continue;
    if (e.lignes.some((l) => estFournisseur(l.compte) || l.compte.startsWith('4457') || l.compte.startsWith('4455'))) continue;
    const tresorerie = e.lignes.find((l) => /^5[13]/.test(l.compte));
    const charge = e.lignes.find((l) => /^[26]/.test(l.compte));
    res.push({
      gravite: A_VERIFIER, date: e.date, journal: e.journal, num: e.num, piece: e.piece, libelle: e.libelle,
      compte: charge ? `${charge.compte} ${charge.compteLib}`.trim() : '', montant: tva,
      motif: tresorerie ? 'TVA déductible passée directement en banque / caisse : la déduction exige une facture au nom de l\'entreprise' : 'TVA déductible sans compte fournisseur : vérifier la facture',
    });
  }
  return {
    id: 'tva-sans-facture', famille: 'tva-tiers', titre: 'TVA déductible sans facture fournisseur',
    explication: 'Écritures avec de la TVA déductible (4456) mais sans compte fournisseur (401…408) : achats saisis depuis la banque ou la caisse, souvent sans facture.',
    colonnes: [['date', 'Date', 'date'], ['journal', 'Jnl'], ['num', 'N° écriture'], ['piece', 'Pièce'], ['libelle', 'Libellé'], ['compte', 'Charge'], ['montant', 'TVA', 'euros'], ['motif', 'Piste']],
    lignes: res,
  };
}

function tauxDansLibelle(lib) {
  const m = texte(lib).match(/\b(20|10|8 5|5 5|2 1|13|0 9)\s*%?/);
  return m ? Number(m[1].replace(' ', '.')) : null;
}

function controleTauxTva(fec) {
  const res = [];
  for (const e of fec.ecritures) {
    if (e.an) continue;
    const lignesTva = e.lignes.filter((l) => estTvaDed(l.compte) || estTvaCol(l.compte));
    if (lignesTva.length !== 1) continue;
    const lt = lignesTva[0];
    const collectee = estTvaCol(lt.compte);
    const tva = collectee ? lt.credit - lt.debit : lt.debit - lt.credit;
    if (tva <= 0) continue;
    const lignesBase = e.lignes.filter((l) => (collectee ? l.compte[0] === '7' : /^[26]/.test(l.compte)) && !commence(l.compte, HORS_BASE));
    const base = lignesBase.reduce((t, l) => t + (collectee ? l.credit - l.debit : l.debit - l.credit), 0);
    if (base <= 0) continue;
    const taux = (tva / base) * 100;
    // Carburant : TVA récupérable à 80 % ou 100 % selon le véhicule et le carburant → taux effectif inférieur à 20 % normal
    if (!collectee && taux < 20 && lignesBase.every((l) => CARBURANT.test(texte(`${l.compteLib} ${l.libelle}`)))) continue;
    const tolere = (t) => Math.abs(tva - (base * t) / 100) <= Math.max(2, tva * 0.005);
    const effectif = TAUX_EFFECTIFS.find((x) => tolere(x.taux));
    const proche = TAUX.find(tolere) ?? (effectif && effectif.reel);
    const annonce = tauxDansLibelle(lt.compteLib);
    let motif = null;
    if (!proche) motif = `taux calculé ${taux.toFixed(2).replace('.', ',')} % : aucun taux légal (base ${(base / 100).toFixed(2).replace('.', ',')} €). Facture à plusieurs taux, ou base / TVA erronée ?`;
    else if (annonce && Math.abs(annonce - proche) > 0.01) motif = `TVA à ${String(proche).replace('.', ',')} % passée sur un compte « ${lt.compteLib} » (${String(annonce).replace('.', ',')} %)`;
    if (!motif) continue;
    res.push({ gravite: A_VERIFIER, date: e.date, journal: e.journal, num: e.num, piece: e.piece, libelle: e.libelle, compte: `${lt.compte} ${lt.compteLib}`.trim(), montant: tva, motif });
  }
  return {
    id: 'taux-tva', famille: 'tva-tiers', titre: 'Taux de TVA incohérents',
    explication: 'Écritures avec un seul compte de TVA dont le montant ne correspond à aucun taux légal (20 / 10 / 5,5 / 2,1 %, DOM et Corse) appliqué à la base HT, ou dont le taux ne correspond pas à celui du compte.',
    colonnes: [['date', 'Date', 'date'], ['journal', 'Jnl'], ['num', 'N° écriture'], ['piece', 'Pièce'], ['libelle', 'Libellé'], ['compte', 'Compte de TVA'], ['montant', 'TVA', 'euros'], ['motif', 'Piste']],
    lignes: res,
  };
}

function controleTvaNonRecuperable(fec) {
  const res = [];
  for (const e of fec.ecritures) {
    if (e.an) continue;
    const tva = e.lignes.filter((l) => estTvaDed(l.compte)).reduce((t, l) => t + l.debit - l.credit, 0);
    if (tva <= 0) continue;
    const charges = e.lignes.filter((l) => /^6/.test(l.compte) && l.debit > 0);
    if (!charges.length || !charges.every((l) => commence(l.compte, SANS_TVA))) continue;
    res.push({
      gravite: A_VERIFIER, date: e.date, journal: e.journal, num: e.num, piece: e.piece, libelle: e.libelle,
      compte: charges.map((l) => `${l.compte} ${l.compteLib}`.trim()).join(', '), montant: tva,
      motif: 'TVA déduite sur une dépense normalement sans TVA ou non récupérable (assurance, amende, impôt, personnel, intérêts…)',
    });
  }
  return {
    id: 'tva-non-recuperable', famille: 'tva-tiers', titre: 'TVA sur dépenses sans TVA',
    explication: 'TVA déductible passée sur des charges qui n\'en comportent pas ou dont la TVA n\'est pas récupérable (616 assurances, 6712 amendes, 63 impôts, 64 personnel, 66 intérêts…).',
    colonnes: [['date', 'Date', 'date'], ['journal', 'Jnl'], ['num', 'N° écriture'], ['piece', 'Pièce'], ['libelle', 'Libellé'], ['compte', 'Charge'], ['montant', 'TVA', 'euros'], ['motif', 'Piste']],
    lignes: res,
  };
}

function controleAttente(fec, opt) {
  const attente = (c) => /^(47[1-5]|4718|58)/.test(c);
  const res = soldes(fec.lignes.filter((l) => attente(l.compte)))
    .filter((s) => Math.abs(s.solde) >= opt.seuilSolde)
    .map((s) => ({
      gravite: ANOMALIE, compte: s.compte, libelle: s.libelle, solde: s.solde, nb: s.nb,
      motif: s.compte.startsWith('58') ? 'virements internes non soldés : contrepartie manquante dans l\'autre banque / caisse' : 'compte d\'attente à justifier et à solder avant la clôture',
    }));
  return {
    id: 'attente', famille: 'tva-tiers', titre: 'Comptes d\'attente non soldés',
    explication: 'Comptes d\'attente (471 à 475) et de virements internes (58) dont le solde n\'est pas nul en fin de période.',
    colonnes: [['compte', 'Compte'], ['libelle', 'Libellé'], ['solde', 'Solde', 'euros'], ['nb', 'Lignes', 'nombre'], ['motif', 'Piste']],
    lignes: res,
  };
}

function controleLettrage(fec, opt) {
  const lignesTiers = fec.lignes.filter((l) => estTiers(l.compte));
  const lettrageUtilise = lignesTiers.some((l) => l.lettrage);
  const base = {
    id: 'lettrage', famille: 'tva-tiers', titre: 'Tiers non lettrés anciens',
    explication: `Factures et règlements de tiers (401…408, 411…418) non lettrés, datés de plus de ${opt.delaiLettrage} jours avant la fin de la période, dont le total n'est pas nul.`,
    colonnes: [['compte', 'Tiers'], ['libelle', 'Nom'], ['nb', 'Lignes', 'nombre'], ['depuis', 'Plus ancienne', 'date'], ['solde', 'Non lettré', 'euros'], ['motif', 'Piste']],
    lignes: [],
  };
  if (!lettrageUtilise) return { ...base, info: 'Aucun lettrage dans ce FEC (colonne EcritureLet vide sur tous les comptes de tiers) : contrôle impossible. Les soldes anormaux des tiers restent contrôlés.' };
  const limite = jourAvant(fec.fin, opt.delaiLettrage);
  const parTiers = new Map();
  for (const l of lignesTiers) {
    if (l.lettrage || l.date > limite) continue;
    const k = cleTiers(l);
    if (!parTiers.has(k)) parTiers.set(k, { compte: k.replace('|', ' / '), libelle: nomTiers(l), nb: 0, solde: 0, depuis: l.date, fournisseur: estFournisseur(l.compte) });
    const t = parTiers.get(k);
    t.nb++; t.solde += l.debit - l.credit;
    if (l.date < t.depuis) t.depuis = l.date;
  }
  base.lignes = [...parTiers.values()].filter((t) => Math.abs(t.solde) >= opt.seuilSolde).map((t) => ({
    gravite: A_VERIFIER, compte: t.compte, libelle: t.libelle, nb: t.nb, depuis: t.depuis, solde: t.solde,
    motif: t.fournisseur
      ? (t.solde < 0 ? 'facture fournisseur ancienne non réglée (ou règlement non lettré)' : 'règlement fournisseur ancien sans facture lettrée')
      : (t.solde > 0 ? 'créance client ancienne : relance ou dépréciation (491) ?' : 'encaissement client ancien sans facture lettrée'),
  })).sort((a, b) => Math.abs(b.solde) - Math.abs(a.solde));
  return base;
}

function controleDoublons(fec) {
  const factures = [];
  for (const e of fec.ecritures) {
    if (e.an || e.lignes.some((l) => /^5[13]/.test(l.compte))) continue;
    const parTiers = new Map();
    for (const l of e.lignes) {
      if (!estTiers(l.compte)) continue;
      const montant = estFournisseur(l.compte) ? l.credit - l.debit : l.debit - l.credit;
      if (montant <= 0) continue;
      const k = cleTiers(l);
      if (!parTiers.has(k)) parTiers.set(k, { tiers: k, nom: nomTiers(l), montant: 0 });
      parTiers.get(k).montant += montant;
    }
    for (const t of parTiers.values()) factures.push({ ...t, e, pieceN: normaliser(e.piece) });
  }
  const res = [];
  const dejaVu = new Set();
  const grouper = (cle, motif, gravite) => {
    const g = new Map();
    for (const f of factures) {
      const k = cle(f);
      if (!k) continue;
      if (!g.has(k)) g.set(k, []);
      g.get(k).push(f);
    }
    for (const liste of g.values()) {
      let ecr = [...new Map(liste.map((f) => [f.e.cle, f])).values()];
      // Même date mais n° de pièce différents et renseignés : deux factures distinctes, pas un doublon
      if (gravite !== ANOMALIE && new Set(ecr.map((f) => f.pieceN)).size === ecr.length && ecr.every((f) => f.pieceN)) continue;
      if (ecr.length < 2) continue;
      const id = ecr.map((f) => f.e.cle).sort().join('#');
      if (dejaVu.has(id)) continue;
      dejaVu.add(id);
      for (const f of ecr) {
        res.push({
          gravite, groupe: dejaVu.size, date: f.e.date, journal: f.e.journal, num: f.e.num, piece: f.e.piece,
          compte: f.tiers.replace('|', ' / '), libelle: f.e.libelle || f.nom, montant: f.montant, motif,
        });
      }
    }
  };
  grouper((f) => (f.pieceN ? `${f.tiers}|${f.montant}|${f.pieceN}` : null), 'même tiers, même montant, même n° de pièce : doublon probable', ANOMALIE);
  grouper((f) => `${f.tiers}|${f.montant}|${f.e.date}`, 'même tiers, même montant, même date : doublon possible', A_VERIFIER);
  return {
    id: 'doublons', famille: 'tva-tiers', titre: 'Doublons de factures',
    explication: 'Factures (hors journaux de banque et de caisse) enregistrées deux fois pour le même tiers et le même montant, avec le même n° de pièce ou à la même date. Les lignes d\'un même groupe portent le même n° de groupe.',
    colonnes: [['groupe', 'Groupe', 'nombre'], ['date', 'Date', 'date'], ['journal', 'Jnl'], ['num', 'N° écriture'], ['piece', 'Pièce'], ['compte', 'Tiers'], ['libelle', 'Libellé'], ['montant', 'Montant TTC', 'euros'], ['motif', 'Piste']],
    lignes: res,
  };
}

// =====================================================================
const FAMILLES = {
  classement: 'Classement des comptes',
  immobilisations: 'Immobilisations',
  'tva-tiers': 'TVA et tiers',
};
const CONTROLES = [
  controleSoldes, controleLibelles,
  controleChargesImmo, controleAmortissements, controleMouvementsImmo,
  controleTvaSansFacture, controleTauxTva, controleTvaNonRecuperable, controleAttente, controleLettrage, controleDoublons,
];

function analyser(fec, options = {}) {
  const opt = { ...OPTIONS_DEFAUT };
  for (const k of Object.keys(OPTIONS_DEFAUT)) {
    const v = Number(options[k]);
    if (Number.isFinite(v) && v >= 0) opt[k] = Math.round(v);
  }
  const controles = CONTROLES.map((f) => f(fec, opt));
  const compter = (g) => controles.reduce((t, c) => t + c.lignes.filter((l) => l.gravite === g).length, 0);
  return {
    options: opt,
    synthese: {
      debut: fec.debut, fin: fec.fin, lignes: fec.lignes.length, ecritures: fec.ecritures.length,
      totalDebit: fec.totalDebit, totalCredit: fec.totalCredit,
      journaux: fec.journaux, alertes: fec.alertes,
      anomalies: compter(ANOMALIE), aVerifier: compter(A_VERIFIER),
    },
    familles: FAMILLES,
    controles,
  };
}

module.exports = { analyser, OPTIONS_DEFAUT, FAMILLES, REGLES_LIBELLES, texte };
