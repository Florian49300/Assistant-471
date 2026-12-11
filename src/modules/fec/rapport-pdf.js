'use strict';
/**
 * Analyse du FEC – rapport PDF par cycle comptable, aux couleurs du cabinet.
 *
 * Page de synthèse (chiffres clés, points relevés par cycle), puis un chapitre par cycle : chiffres clés,
 * points relevés par les contrôles ; pour les ventes et les achats : chiffre d'affaires mensuel, balance âgée
 * et délais de paiement. Méthode et limites en fin de rapport, mentions légales en dernière page.
 *
 * Charte : vert #62A44D (titres, filets, en-têtes de tableau), anthracite #585B62 (texte), gris clair #C4C4C4,
 * lignes alternées #EEF5EB, rouge #C20E1A pour les alertes ; Montserrat (titres) et Open Sans (texte).
 */
const fs = require('node:fs');
const path = require('node:path');
const PDFDocument = require('pdfkit');
const { parCycles } = require('./cycles');

const VERT = '#62A44D', ANTHRACITE = '#585B62', GRIS = '#C4C4C4', VERT_CLAIR = '#EEF5EB', GRIS_CLAIR = '#F4F4F5', ROUGE = '#C20E1A';
const IMG = path.join(__dirname, '..', '..', '..', 'public', 'img');
const MENTIONS = 'Cabinet Durand Godeau SAS – SAS au capital de 721 050,00 € – 7 rue de Tours, 49300 Cholet – RCS Angers 505 092 064';

function police(paquet, fichier) {
  return path.join(path.dirname(require.resolve(`@fontsource/${paquet}/package.json`)), 'files', fichier);
}
const POLICES = {
  texte: police('open-sans', 'open-sans-latin-400-normal.woff'),
  texteGras: police('open-sans', 'open-sans-latin-600-normal.woff'),
  titre: police('montserrat', 'montserrat-latin-600-normal.woff'),
  titreGras: police('montserrat', 'montserrat-latin-700-normal.woff'),
};

// Caractères absents des polices (sous-ensemble latin)
const propre = (s) => String(s ?? '').replace(/[\u202F\u2009]/g, '\u00A0').replace(/≥/g, '>=').replace(/≤/g, '<=').replace(/→/g, '->').replace(/[^\u0000-ɏ -⁯€™− ]/g, '');
const euros = (c, dec = true) => {
  const v = Math.abs(c) < 1 ? 0 : c / 100;
  return `${v.toLocaleString('fr-FR', { minimumFractionDigits: dec ? 2 : 0, maximumFractionDigits: dec ? 2 : 0 }).replace(/[\u202F\u2009]/g, '\u00A0')}\u00A0€`;
};
const keuros = (c) => euros(Math.round((Math.abs(c) < 1 ? 0 : c) / 100) * 100, false);
const dateFr = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
const pct = (x) => `${(x * 100).toLocaleString('fr-FR', { maximumFractionDigits: 1 })}\u00A0%`;
const MOIS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
const moisCourt = (m) => `${MOIS[Number(m.slice(5, 7)) - 1]} ${m.slice(2, 4)}`;

function creerPdf(rapport, fec, { dossier = '', fichier = '' } = {}) {
  const vue = parCycles(fec, rapport);
  const doc = new PDFDocument({
    size: 'A4', bufferPages: true, margins: { top: 56, bottom: 64, left: 50, right: 50 },
    info: { Title: `Analyse du FEC${dossier ? ` – ${dossier}` : ''}`, Author: 'Cabinet Durand Godeau', Creator: 'Mes outils de gestion – Analyse du FEC' },
  });
  for (const [nom, f] of Object.entries(POLICES)) doc.registerFont(nom, f);
  const L = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  const X = doc.page.margins.left;
  const bas = () => doc.page.height - doc.page.margins.bottom;
  const place = (h) => { if (doc.y + h > bas()) doc.addPage(); };

  // ---------- Éléments de mise en page ----------
  function titre1(t, { nouvellePage = false } = {}) {
    if (nouvellePage && doc.y > doc.page.margins.top + 5) doc.addPage();
    else place(120);
    doc.moveDown(0.6);
    doc.font('titreGras').fontSize(16).fillColor(VERT).text(propre(t), X, doc.y, { width: L });
    const y = doc.y + 3;
    doc.moveTo(X, y).lineTo(X + L, y).lineWidth(0.8).strokeColor(VERT).stroke();
    doc.y = y + 10;
  }
  function titre2(t) {
    place(70);
    doc.moveDown(0.5);
    doc.font('titre').fontSize(11.5).fillColor(ANTHRACITE).text(propre(t), X, doc.y, { width: L });
    doc.moveDown(0.3);
  }
  function paragraphe(t, { taille = 9.5, couleur = ANTHRACITE, gras = false } = {}) {
    doc.font(gras ? 'texteGras' : 'texte').fontSize(taille).fillColor(couleur).text(propre(t), X, doc.y, { width: L, lineGap: 2 });
    doc.moveDown(0.4);
  }

  /** Tableau : colonnes [{ titre, largeur (fraction), align, valeur(l), couleur(l), barre(l) }] */
  function tableau(colonnes, lignes, { taille = 8.5, vide = 'Rien à signaler.' } = {}) {
    if (!lignes.length) { paragraphe(vide, { taille: 9 }); return; }
    const larg = colonnes.map((c) => c.largeur * L);
    const pad = 4;
    const enTete = () => {
      doc.font('texteGras').fontSize(taille);
      const h = Math.max(...colonnes.map((c, i) => doc.heightOfString(propre(c.titre), { width: larg[i] - 2 * pad }))) + 2 * pad;
      place(h + 20);
      const y = doc.y;
      doc.rect(X, y, L, h).fill(VERT);
      let x = X;
      colonnes.forEach((c, i) => {
        doc.fillColor('#FFFFFF').text(propre(c.titre), x + pad, y + pad, { width: larg[i] - 2 * pad, align: c.align || 'left' });
        x += larg[i];
      });
      doc.y = y + h;
    };
    enTete();
    lignes.forEach((l, n) => {
      doc.font('texte').fontSize(taille);
      const textes = colonnes.map((c) => propre(c.valeur(l)));
      const h = Math.max(...textes.map((t, i) => doc.heightOfString(t || ' ', { width: larg[i] - 2 * pad }))) + 2 * pad;
      if (doc.y + h > bas()) { doc.addPage(); enTete(); doc.font('texte').fontSize(taille); }
      const y = doc.y;
      if (n % 2) doc.rect(X, y, L, h).fill(VERT_CLAIR);
      let x = X;
      colonnes.forEach((c, i) => {
        if (c.barre) {
          const r = Math.max(0, Math.min(1, c.barre(l)));
          if (r > 0) doc.rect(x + pad, y + pad + 1, (larg[i] - 2 * pad) * r, h - 2 * pad - 2).fill(c.couleurBarre ? c.couleurBarre(l) : VERT);
        } else {
          doc.font(c.gras && c.gras(l) ? 'texteGras' : 'texte').fontSize(taille)
            .fillColor(c.couleur ? c.couleur(l) : ANTHRACITE).text(textes[i], x + pad, y + pad, { width: larg[i] - 2 * pad, align: c.align || 'left' });
        }
        x += larg[i];
      });
      doc.moveTo(X, y + h).lineTo(X + L, y + h).lineWidth(0.4).strokeColor(GRIS).stroke();
      doc.y = y + h;
    });
    doc.moveDown(0.6);
  }

  /** Chiffres clés en tuiles (2 à 4 par ligne). */
  function tuiles(items) {
    const n = items.length, ecart = 8, w = (L - ecart * (n - 1)) / n, h = 60;
    place(h + 10);
    const y = doc.y;
    items.forEach(([valeur, libelle, alerte], i) => {
      const x = X + i * (w + ecart);
      doc.rect(x, y, w, h).fill(GRIS_CLAIR);
      doc.rect(x, y, 3, h).fill(alerte ? ROUGE : VERT);
      doc.font('titreGras').fontSize(13).fillColor(alerte ? ROUGE : VERT).text(propre(valeur), x + 10, y + 9, { width: w - 16, lineBreak: false, ellipsis: true });
      doc.font('texte').fontSize(7.8).fillColor(ANTHRACITE).text(propre(libelle), x + 10, y + 29, { width: w - 16, height: 26, ellipsis: true, lineGap: 0 });
    });
    doc.y = y + h + 12;
  }

  /** Liste « libellé : montant » sur deux colonnes. */
  function chiffresCles(items) {
    const lignes = [];
    for (let i = 0; i < items.length; i += 2) lignes.push([items[i], items[i + 1]]);
    tableau([
      { titre: 'Poste', largeur: 0.32, valeur: (l) => l[0][0] },
      { titre: 'Montant', largeur: 0.18, align: 'right', valeur: (l) => l[0][1], couleur: (l) => (l[0][2] ? ROUGE : ANTHRACITE) },
      { titre: 'Poste', largeur: 0.32, valeur: (l) => (l[1] ? l[1][0] : '') },
      { titre: 'Montant', largeur: 0.18, align: 'right', valeur: (l) => (l[1] ? l[1][1] : ''), couleur: (l) => (l[1] && l[1][2] ? ROUGE : ANTHRACITE) },
    ], lignes, { taille: 8.8 });
  }

  /** Histogramme vertical (chiffre d'affaires mensuel). */
  function histogramme(points, { hauteur = 120 } = {}) {
    if (!points.length) return;
    place(hauteur + 40);
    const y0 = doc.y + 8, max = Math.max(...points.map((p) => p.montant), 1);
    const w = L / points.length, barre = Math.min(28, w * 0.62);
    doc.moveTo(X, y0 + hauteur).lineTo(X + L, y0 + hauteur).lineWidth(0.5).strokeColor(GRIS).stroke();
    points.forEach((p, i) => {
      const h = Math.max(0, (p.montant / max) * (hauteur - 14));
      const x = X + i * w + (w - barre) / 2;
      doc.rect(x, y0 + hauteur - h, barre, h).fill(p.montant < 0 ? ROUGE : VERT);
      doc.font('texte').fontSize(6.5).fillColor(ANTHRACITE)
        .text(keuros(p.montant).replace('\u00A0€', ''), X + i * w, y0 + hauteur - h - 9, { width: w, align: 'center', lineBreak: false })
        .text(moisCourt(p.mois), X + i * w, y0 + hauteur + 3, { width: w, align: 'center', lineBreak: false });
    });
    doc.y = y0 + hauteur + 18;
    doc.font('texte').fontSize(7.5).fillColor(ANTHRACITE).text('Montants HT en euros (comptes 70).', X, doc.y, { width: L, align: 'right' });
    doc.moveDown(0.6);
  }

  function pointsReleves(points) {
    titre2('Points relevés');
    const MAX = 15;
    tableau([
      { titre: 'Gravité', largeur: 0.11, valeur: (l) => l.gravite, couleur: (l) => (l.gravite === 'anomalie' ? ROUGE : ANTHRACITE), gras: (l) => l.gravite === 'anomalie' },
      { titre: 'Contrôle', largeur: 0.17, valeur: (l) => l.controle },
      { titre: 'Compte / pièce', largeur: 0.2, valeur: (l) => [l.compte, l.date ? dateFr(l.date) : '', l.piece ? `pièce ${l.piece}` : ''].filter(Boolean).join('\n') },
      { titre: 'Constat', largeur: 0.38, valeur: (l) => [l.libelle && l.libelle !== l.compte ? l.libelle : '', l.motif].filter(Boolean).join(' – ') },
      { titre: 'Montant', largeur: 0.14, align: 'right', valeur: (l) => { const m = l.montant ?? l.solde; return typeof m === 'number' ? euros(m) : ''; } },
    ], points.slice(0, MAX), { taille: 7.8, vide: 'Aucun point relevé par les contrôles sur ce cycle.' });
    if (points.length > MAX) paragraphe(`… et ${points.length - MAX} autre(s) point(s) : liste complète dans l'Excel d'analyse.`, { taille: 8.5 });
  }

  function balanceAgee(b, type) {
    titre2(`Balance âgée ${type === 'clients' ? 'clients' : 'fournisseurs'} au ${dateFr(fec.fin)}`);
    paragraphe(`${b.nbTiers} ${type} avec un solde ${type === 'clients' ? 'débiteur' : 'créditeur'}, pour ${euros(b.total)}. Âge calculé depuis la date de facture (méthode : ${b.methode}).`, { taille: 8.5 });
    if (!b.total && !b.inverse) return;
    tableau([
      { titre: 'Ancienneté', largeur: 0.22, valeur: (l) => l.libelle },
      { titre: 'Montant', largeur: 0.2, align: 'right', valeur: (l) => euros(l.montant), gras: (l) => l.total },
      { titre: 'Part', largeur: 0.12, align: 'right', valeur: (l) => (b.total ? pct(l.montant / b.total) : '') },
      { titre: '', largeur: 0.46, valeur: () => '', barre: (l) => (l.total || !b.total ? 0 : l.montant / b.total), couleurBarre: (l) => (l.rang >= 2 ? ROUGE : VERT) },
    ], [
      ...b.tranches.map((t, i) => ({ libelle: t, montant: b.totaux[i], rang: i })),
      { libelle: 'Total', montant: b.total, total: true },
    ], { taille: 8.5 });
    if (b.inverse) paragraphe(`Soldes ${type === 'clients' ? 'créditeurs (clients)' : 'débiteurs (fournisseurs)'} non compris dans le total : ${euros(b.inverse)}.`, { taille: 8.5, couleur: ROUGE });
    const top = b.tiers.filter((t) => t.solde > 0).slice(0, 10);
    if (top.length) {
      titre2(`Principaux soldes ${type} (10 premiers)`);
      tableau([
        { titre: type === 'clients' ? 'Client' : 'Fournisseur', largeur: 0.26, valeur: (t) => `${t.nom}\n${t.compte}` },
        { titre: 'Solde', largeur: 0.14, align: 'right', valeur: (t) => euros(t.solde), gras: () => true },
        ...b.tranches.map((tr, i) => ({ titre: tr, largeur: 0.12, align: 'right', valeur: (t) => (t.tranches[i] ? euros(t.tranches[i], false) : '–'), couleur: (t) => (i >= 2 && t.tranches[i] ? ROUGE : ANTHRACITE) })),
      ], top, { taille: 7.8 });
    }
  }

  function delais(d, type) {
    titre2(`Délais de paiement ${type === 'clients' ? 'clients' : 'fournisseurs'}`);
    const items = [];
    items.push([d.comptable === null ? 'n.c.' : `${d.comptable} j`, 'délai comptable (solde / facturation TTC)']);
    if (d.reel) {
      items.push([`${d.reel.moyen} j`, `délai réel moyen (${d.reel.factures} factures lettrées)`]);
      items.push([pct(d.reel.auDela60), 'des montants réglés au-delà de 60 jours', d.reel.auDela60 > 0.05]);
    }
    items.push([keuros(d.facturation), `facturation TTC de la période`]);
    tuiles(items);
    if (!d.reel) {
      paragraphe('Délai réel non calculé : les comptes de tiers ne sont pas lettrés dans ce FEC. Le délai comptable reste une estimation à partir du solde de fin de période.', { taille: 8.5 });
      return;
    }
    tableau([
      { titre: 'Délai entre facture et règlement', largeur: 0.32, valeur: (l) => l.libelle },
      { titre: 'Montant réglé', largeur: 0.2, align: 'right', valeur: (l) => euros(l.montant) },
      { titre: 'Part', largeur: 0.12, align: 'right', valeur: (l) => pct(l.part) },
      { titre: '', largeur: 0.36, valeur: () => '', barre: (l) => l.part, couleurBarre: (l) => (l.libelle === 'plus de 60 j' ? ROUGE : VERT) },
    ], d.reel.repartition, { taille: 8.5 });
    const top = d.reel.tiers.slice(0, 10);
    tableau([
      { titre: type === 'clients' ? 'Client (10 plus gros volumes réglés)' : 'Fournisseur (10 plus gros volumes réglés)', largeur: 0.46, valeur: (t) => t.nom },
      { titre: 'Factures', largeur: 0.12, align: 'right', valeur: (t) => String(t.factures) },
      { titre: 'Montant réglé', largeur: 0.22, align: 'right', valeur: (t) => euros(t.montant) },
      { titre: 'Délai moyen', largeur: 0.2, align: 'right', valeur: (t) => `${t.delai} j`, couleur: (t) => (t.delai > 60 ? ROUGE : ANTHRACITE), gras: (t) => t.delai > 60 },
    ], top, { taille: 8 });
  }

  // ======================= PAGE DE SYNTHÈSE =======================
  const logoDg = path.join(IMG, 'logo-dg.jpg');
  if (fs.existsSync(logoDg)) doc.image(logoDg, X, 30, { width: 190 });
  doc.y = 70;
  doc.moveTo(X, doc.y).lineTo(X + L, doc.y).lineWidth(0.8).strokeColor(VERT).stroke();
  doc.y += 26;
  doc.font('titreGras').fontSize(22).fillColor(ANTHRACITE).text('Rapport d\'analyse du FEC', X, doc.y, { width: L });
  if (dossier) doc.font('titre').fontSize(15).fillColor(VERT).text(propre(dossier), X, doc.y + 2, { width: L });
  doc.moveDown(0.6);
  const s = rapport.synthese;
  doc.font('texte').fontSize(9.5).fillColor(ANTHRACITE)
    .text(propre(`Période du ${dateFr(s.debut)} au ${dateFr(s.fin)} – ${s.ecritures.toLocaleString('fr-FR')} écritures, ${s.lignes.toLocaleString('fr-FR')} lignes – journaux ${s.journaux.map((j) => j.code).join(', ')}`), X, doc.y, { width: L })
    .text(propre(`${fichier ? `Fichier ${fichier} – ` : ''}édité le ${new Date().toLocaleDateString('fr-FR')}`), { width: L });
  doc.moveDown(1);
  for (const a of s.alertes) paragraphe(`Attention : ${a}`, { couleur: ROUGE, taille: 9 });

  const c = vue.chiffres;
  tuiles([
    [keuros(c.ca), 'chiffre d\'affaires HT'],
    [keuros(c.resultat), 'résultat de la période (avant inventaire)', c.resultat < 0],
    [keuros(c.tresorerie.banques + c.tresorerie.caisse), 'trésorerie en fin de période', c.tresorerie.banques + c.tresorerie.caisse < 0],
  ]);
  tuiles([
    [String(s.anomalies), 'anomalie(s) à corriger', s.anomalies > 0],
    [String(s.aVerifier), 'point(s) à vérifier'],
    [vue.clients.delais.reel ? `${vue.clients.delais.reel.moyen} j` : (vue.clients.delais.comptable !== null ? `${vue.clients.delais.comptable} j` : 'n.c.'), 'délai de paiement clients'],
    [vue.fournisseurs.delais.reel ? `${vue.fournisseurs.delais.reel.moyen} j` : (vue.fournisseurs.delais.comptable !== null ? `${vue.fournisseurs.delais.comptable} j` : 'n.c.'), 'délai de paiement fournisseurs'],
  ]);

  titre2('Points relevés par cycle');
  tableau([
    { titre: 'Cycle', largeur: 0.3, valeur: (x) => x.titre, gras: () => true },
    { titre: 'Anomalies', largeur: 0.12, align: 'right', valeur: (x) => String(x.anomalies), couleur: (x) => (x.anomalies ? ROUGE : ANTHRACITE), gras: (x) => x.anomalies > 0 },
    { titre: 'À vérifier', largeur: 0.12, align: 'right', valeur: (x) => String(x.aVerifier) },
    { titre: 'Principal point', largeur: 0.46, valeur: (x) => (x.points[0] ? `${x.points[0].controle} : ${x.points[0].motif}` : 'Rien à signaler') },
  ], vue.cycles.filter((x) => x.id !== 'autres' || x.points.length), { taille: 8.3 });
  paragraphe('« Anomalie » : point à corriger. « À vérifier » : point à regarder, qui peut être normal. Les contrôles signalent, ils ne corrigent rien. Le résultat de la période est celui des écritures du FEC : il ne tient compte des écritures d\'inventaire (amortissements, stocks, charges à payer…) que si elles ont été passées.', { taille: 8 });

  // ======================= CYCLES =======================
  const cycle = (id) => vue.cycles.find((x) => x.id === id);
  const t = c.tresorerie;
  titre1('1. Trésorerie', { nouvellePage: true });
  chiffresCles([
    ['Banques (51) en fin de période', euros(t.banques), t.banques < 0], ['Caisse (53)', euros(t.caisse), t.caisse < 0],
    ['Encaissements de la période', euros(t.encaissements)], ['Décaissements de la période', euros(t.decaissements)],
    ['Virements internes (58) non soldés', euros(t.virements), Math.abs(t.virements) >= 100], ['Comptes d\'attente (471 à 475)', euros(t.attente), Math.abs(t.attente) >= 100],
  ]);
  pointsReleves(cycle('tresorerie').points);

  const v = c.ventes;
  titre1('2. Ventes – Clients', { nouvellePage: true });
  chiffresCles([
    ['Chiffre d\'affaires HT (70)', euros(v.ca)], ['Autres produits (71 à 75)', euros(v.autresProduits)],
    ['Clients (411 à 418) en fin de période', euros(v.clients)], ['Avances reçues (419)', euros(v.avancesRecues)],
  ]);
  titre2('Chiffre d\'affaires mensuel');
  histogramme(c.caMensuel);
  balanceAgee(vue.clients.balance, 'clients');
  delais(vue.clients.delais, 'clients');
  pointsReleves(cycle('ventes').points);

  const a = c.achats;
  titre1('3. Achats – Fournisseurs', { nouvellePage: true });
  chiffresCles([
    ['Achats (60)', euros(a.achats)], ['Charges externes (61 et 62)', euros(a.externes)],
    ['Fournisseurs (401 à 408) en fin de période', euros(a.fournisseurs)], ['Avances versées (409)', euros(a.avancesVersees)],
    ['Stocks (classe 3)', euros(a.stocks)],
  ]);
  balanceAgee(vue.fournisseurs.balance, 'fournisseurs');
  delais(vue.fournisseurs.delais, 'fournisseurs');
  pointsReleves(cycle('achats').points);

  const im = c.immobilisations;
  titre1('4. Immobilisations', { nouvellePage: true });
  chiffresCles([
    ['Valeur brute (20 à 27)', euros(im.brut)], ['Amortissements et dépréciations (28, 29)', euros(im.amortissements)],
    ['Valeur nette', euros(im.brut - im.amortissements)], ['Acquisitions de la période', euros(im.acquisitions)],
    ['Dotations (68)', euros(im.dotations)],
  ]);
  pointsReleves(cycle('immobilisations').points);

  const pe = c.personnel;
  titre1('5. Personnel');
  chiffresCles([
    ['Salaires (641, 644)', euros(pe.salaires)], ['Charges sociales (645 à 648)', euros(pe.charges)],
    ['Dettes sociales (42, 43) en fin de période', euros(pe.dettes)],
  ]);
  pointsReleves(cycle('personnel').points);

  const fi = c.fiscal;
  titre1('6. Fiscal – TVA');
  chiffresCles([
    ['TVA collectée de la période', euros(fi.collectee)], ['TVA déductible de la période', euros(fi.deductible)],
    ['Solde des comptes de TVA (445) à payer', euros(fi.soldeTva)], ['Crédit de TVA (44567)', euros(fi.creditTva)],
    ['Impôts et taxes (63)', euros(fi.impots)], ['Impôt sur les bénéfices (69)', euros(fi.is)],
  ]);
  pointsReleves(cycle('fiscal').points);

  const ca = c.capitaux;
  titre1('7. Capitaux propres et financement');
  chiffresCles([
    ['Capital (101 à 104)', euros(ca.capital)], ['Compte de l\'exploitant (108)', euros(ca.exploitant)],
    ['Réserves et report à nouveau (106, 11, 12)', euros(ca.reserves)], ['Emprunts (16)', euros(ca.emprunts)],
    ['Comptes courants d\'associés (455)', euros(ca.associes), ca.associes < 0], ['Charges financières (66)', euros(ca.interets)],
  ]);
  pointsReleves(cycle('capitaux').points);

  if (cycle('autres').points.length) {
    titre1('8. Autres opérations');
    pointsReleves(cycle('autres').points);
  }

  // ======================= MÉTHODE =======================
  titre1('Méthode et limites');
  [
    'Le rapport est établi uniquement à partir du FEC déposé, sans accès au dossier Pennylane ni aux pièces justificatives. Les journaux d\'à-nouveaux comptent dans les soldes mais pas dans les contrôles d\'opérations.',
    `Réglages : immobilisations signalées à partir de ${euros(rapport.options.seuilImmo, false)} HT ; lettrage ancien au-delà de ${rapport.options.delaiLettrage} jours ; soldes anormaux à partir de ${euros(rapport.options.seuilSolde, false)}.`,
    'Balance âgée : le solde de chaque tiers en fin de période est affecté à ses factures les plus récentes (si le FEC est lettré, seules les lignes non lettrées comptent). L\'âge part de la date de facture, car le FEC ne donne pas l\'échéance.',
    'Délai comptable : solde en fin de période divisé par la facturation TTC de la période (factures hors écritures de banque et de caisse), multiplié par le nombre de jours de la période. Délai réel : pour chaque facture lettrée, nombre de jours jusqu\'au règlement, moyenne pondérée par les montants.',
    'Plafond légal entre professionnels (Code de commerce, art. L. 441-10) : 60 jours à compter de la date d\'émission de la facture, ou 45 jours fin de mois si le contrat le prévoit ; 30 jours après la réception des marchandises ou l\'exécution de la prestation à défaut d\'accord. Les ventes aux particuliers ne sont pas concernées.',
    'Les points relevés sont rangés par cycle d\'après le compte concerné. La liste complète, avec une colonne de commentaire, est dans l\'Excel d\'analyse.',
  ].forEach((p) => paragraphe(p, { taille: 8.8 }));

  // ======================= PIEDS DE PAGE =======================
  const pages = doc.bufferedPageRange();
  const logoCo = path.join(IMG, 'logo-cohortis.png');
  for (let i = 0; i < pages.count; i++) {
    doc.switchToPage(i);
    const marge = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    const y = doc.page.height - 44;
    doc.moveTo(X, y).lineTo(X + L, y).lineWidth(0.6).strokeColor(VERT).stroke();
    doc.font('texte').fontSize(7.5).fillColor(ANTHRACITE)
      .text(propre(`Analyse du FEC${dossier ? ` – ${dossier}` : ''} – du ${dateFr(s.debut)} au ${dateFr(s.fin)}`), X, y + 7, { width: L * 0.58, lineBreak: false, ellipsis: true });
    if (fs.existsSync(logoCo)) {
      doc.font('texte').fontSize(7).fillColor(ANTHRACITE).text('Membre de', X + L * 0.6, y + 7.5, { width: L * 0.08, align: 'right', lineBreak: false });
      doc.image(logoCo, X + L * 0.69, y + 5, { height: 11 });
    }
    doc.font('texte').fontSize(7.5).fillColor(GRIS).text(`${i + 1} / ${pages.count}`, X, y + 7, { width: L, align: 'right', lineBreak: false });
    if (i === pages.count - 1) {
      doc.font('texte').fontSize(7).fillColor(ANTHRACITE).text(MENTIONS, X, y + 22, { width: L, align: 'center', lineBreak: false });
    }
    doc.page.margins.bottom = marge;
  }

  return new Promise((resolve, reject) => {
    const morceaux = [];
    doc.on('data', (b) => morceaux.push(b));
    doc.on('end', () => resolve(Buffer.concat(morceaux)));
    doc.on('error', reject);
    doc.end();
  });
}

module.exports = { creerPdf };
