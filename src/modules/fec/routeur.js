'use strict';
/**
 * Brique « Analyse du FEC » : dépôt d'un FEC, contrôles (classement des comptes, immobilisations, TVA et tiers),
 * résultat à l'écran, en Excel et en rapport PDF par cycle comptable. Montée sous /fec.
 *
 * Garde-fous :
 *   - aucune connexion à Pennylane, aucune clé : l'analyse se fait uniquement sur le fichier déposé ;
 *   - fichier traité en mémoire (60 Mo max), jamais stocké ; rien n'est écrit nulle part ;
 *   - journal d'activité sans nom de dossier, sans nom de fichier ni contenu (seulement des nombres) ;
 *   - connexion au portail obligatoire, jeton anti-CSRF sur les POST, 120 requêtes / 10 min par IP.
 */
const crypto = require('node:crypto');
const express = require('express');
const { lireFec } = require('./lecture');
const { analyser, OPTIONS_DEFAUT } = require('./controles');
const { classeur } = require('./excel');
const { creerPdf } = require('./rapport-pdf');

const TAILLE_MAX = '60mb';
const LIGNES_ECRAN = 300; // par contrôle à l'écran ; l'Excel contient tout

class ErreurHttp extends Error {
  constructor(statut, message) { super(message); this.statut = statut; }
}

const LIMITE = { fenetreMs: 10 * 60 * 1000, max: 120 };
const compteurs = new Map();
function limiter(ip) {
  const now = Date.now();
  const t = (compteurs.get(ip) || []).filter((x) => now - x < LIMITE.fenetreMs);
  t.push(now);
  compteurs.set(ip, t);
  if (compteurs.size > 5000) for (const [k, v] of compteurs) if (!v.some((x) => now - x < LIMITE.fenetreMs)) compteurs.delete(k);
  return t.length <= LIMITE.max;
}

/** Réglages saisis à l'écran (en euros et en jours) → centimes. */
function optionsDepuis(q) {
  const n = (v) => (v === undefined || v === '' ? NaN : Number(String(v).replace(',', '.')));
  const o = {};
  if (Number.isFinite(n(q.seuilImmo))) o.seuilImmo = Math.round(n(q.seuilImmo) * 100);
  if (Number.isFinite(n(q.seuilSolde))) o.seuilSolde = Math.round(n(q.seuilSolde) * 100);
  if (Number.isFinite(n(q.delaiLettrage))) o.delaiLettrage = Math.round(n(q.delaiLettrage));
  return o;
}
const enTete = (req, nom) => { try { return decodeURIComponent(String(req.headers[nom] || '')).slice(0, 120); } catch { return ''; } };

module.exports = function creerRouteur(ctx) {
  const { journal } = ctx;
  const r = express.Router();

  r.use((req, res, next) => {
    if (req.session.user) return next();
    if (req.path.startsWith('/api/')) return res.status(401).json({ erreur: 'Session expirée : rechargez la page pour vous reconnecter.' });
    return res.redirect(`/login?next=${encodeURIComponent(req.originalUrl)}`);
  });

  r.use('/api', (req, res, next) => {
    if (!limiter(req.ip || req.socket.remoteAddress)) return res.status(429).json({ erreur: 'Trop de requêtes, réessayez dans quelques minutes' });
    if (req.method === 'POST') {
      const a = Buffer.from(String(req.headers['x-csrf'] || '')), b = Buffer.from(String(req.session.csrf || ''));
      if (!b.length || a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.status(403).json({ erreur: 'Page expirée : rechargez la page.' });
    }
    next();
  });

  const corpsBrut = express.raw({ type: () => true, limit: TAILLE_MAX });

  function analyse(req) {
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw new ErreurHttp(400, 'Fichier vide');
    let fec;
    try { fec = lireFec(req.body); }
    catch (e) { throw new ErreurHttp(422, `FEC illisible : ${e.message}`); }
    return { fec, rapport: analyser(fec, optionsDepuis(req.query)) };
  }

  r.get('/', (req, res) => {
    journal(req, 'consultation', { outil: 'fec' });
    res.render('fec/index', { defaut: { seuilImmo: OPTIONS_DEFAUT.seuilImmo / 100, seuilSolde: OPTIONS_DEFAUT.seuilSolde / 100, delaiLettrage: OPTIONS_DEFAUT.delaiLettrage } });
  });

  r.post('/api/analyser', corpsBrut, (req, res) => {
    const { rapport } = analyse(req);
    const s = rapport.synthese;
    journal(req, 'analyse', { outil: 'fec', lignes: s.lignes, ecritures: s.ecritures, anomalies: s.anomalies, a_verifier: s.aVerifier });
    res.json({
      ...rapport,
      controles: rapport.controles.map((c) => ({ ...c, total: c.lignes.length, lignes: c.lignes.slice(0, LIGNES_ECRAN) })),
    });
  });

  r.post('/api/excel', corpsBrut, async (req, res) => {
    const { rapport } = analyse(req);
    const buf = await classeur(rapport, { dossier: enTete(req, 'x-dossier'), fichier: enTete(req, 'x-nom-fichier') });
    journal(req, 'export_excel', { outil: 'fec', lignes: rapport.synthese.lignes, anomalies: rapport.synthese.anomalies, a_verifier: rapport.synthese.aVerifier });
    const nom = `Analyse FEC ${rapport.synthese.fin || ''}.xlsx`;
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${nom}"`,
    }).send(Buffer.from(buf));
  });

  // Rapport PDF par cycle comptable (balances âgées et délais de paiement clients / fournisseurs)
  r.post('/api/pdf', corpsBrut, async (req, res) => {
    const { fec, rapport } = analyse(req);
    const buf = await creerPdf(rapport, fec, { dossier: enTete(req, 'x-dossier'), fichier: enTete(req, 'x-nom-fichier') });
    journal(req, 'export_pdf', { outil: 'fec', lignes: rapport.synthese.lignes, anomalies: rapport.synthese.anomalies, a_verifier: rapport.synthese.aVerifier });
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="Rapport FEC ${rapport.synthese.fin || ''}.pdf"` }).send(buf);
  });

  r.use('/api', (req, res) => res.status(404).json({ erreur: 'Introuvable' }));

  // eslint-disable-next-line no-unused-vars
  r.use((err, req, res, next) => {
    if (!req.path.startsWith('/api/')) return next(err);
    let statut = err.statut || err.status || 500;
    if (err.type === 'entity.too.large') statut = 413;
    if (!(statut >= 400 && statut < 600)) statut = 500;
    const message = statut === 413 ? 'Fichier trop volumineux (60 Mo maximum)' : statut === 500 ? 'Erreur interne' : err.message;
    if (statut === 500) console.error('[fec] Erreur interne :', String(err.stack || err).split('\n').slice(0, 3).join(' | '));
    res.status(statut).json({ erreur: message });
  });

  return r;
};
