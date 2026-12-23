'use strict';
/**
 * Brique « Assistant 471 » : comptes d'attente 4716 / 4717 Pennylane, et paiements fournisseurs (401*)
 * passés en banque sans facture d'achat lettrée.
 * Montée sous /471 par le portail (voir src/modules/index.js).
 *
 * Variables d'environnement propres à cette brique :
 *   PENNYLANE_TOKEN     jeton API cabinet Durand Godeau (lecture seule) - obligatoire hors démo
 *   PENNYLANE_TOKEN_AGORA  jeton API cabinet Agora Experts (espace /agora-experts/471)
 *   CABINET_SIGNATURE   signature ajoutée au mail (\n = retour à la ligne) - vide par défaut
 *   CABINET_EXPEDITEUR  adresse « De » du brouillon (facultatif)
 *   SEUIL               montant minimum retenu, en euros (défaut 0)
 */
const express = require('express');

const { Pennylane, Demo, PennylaneError } = require('../pennylane');
const { totaux, nomFichier, nbFournisseurs } = require('../retraitement');
const {
  TYPES, operationsDe, objetMail, nomExcel, nomExcelFournisseurs, texteAvant, texteApres, tableauxHtml, excelBuffer,
  excelFournisseursBuffer, emlBuffer,
} = require('../documents');

const SEUIL = Number(String(process.env.SEUIL || '0').replace(',', '.')) || 0;

/**
 * @param {object} ctx  outils communs fournis par le portail :
 *   { DEMO, connexionRequise, verifierCsrf, journal, HttpError, telechargement }
 */
module.exports = function creerRouteur(ctx) {
  const { DEMO, connexionRequise, verifierCsrf, journal, HttpError, telechargement } = ctx;
  // Un cabinet = un compte cabinet Pennylane : jeton, signature et expéditeur propres à l'espace.
  // Durand Godeau : PENNYLANE_TOKEN, CABINET_SIGNATURE, CABINET_EXPEDITEUR.
  // Agora Experts : PENNYLANE_TOKEN_AGORA, CABINET_SIGNATURE_AGORA, CABINET_EXPEDITEUR_AGORA.
  const suffixe = ctx.cabinet && ctx.cabinet.id !== 'dg' ? `_${String(ctx.cabinet.id).toUpperCase()}` : '';
  const NOM_JETON = `PENNYLANE_TOKEN${suffixe}`;
  const JETON = process.env[NOM_JETON] || '';
  const SIGNATURE = (process.env[`CABINET_SIGNATURE${suffixe}`] || '').replace(/\\n/g, '\n');
  const EXPEDITEUR = process.env[`CABINET_EXPEDITEUR${suffixe}`] || '';
  const CABINET = ctx.cabinet ? ctx.cabinet.id : 'dg';
  if (!DEMO && !JETON) console.warn(`⚠ [471${suffixe ? ' ' + CABINET : ''}] ${NOM_JETON} non défini`);

  const r = express.Router();
  r.use(connexionRequise);

  function client() {
    if (DEMO) return new Demo();
    if (!JETON) throw new PennylaneError(`Le jeton Pennylane de ce cabinet (${NOM_JETON}) n'est pas configuré sur le serveur (Render > Environment).`);
    return new Pennylane(JETON);
  }

  const cache = { t: 0, dossiers: [] };
  async function listeDossiers(force = false) {
    if (force || !cache.dossiers.length || Date.now() - cache.t > 10 * 60 * 1000) {
      cache.dossiers = await client().dossiers();
      cache.t = Date.now();
    }
    return cache.dossiers;
  }

  async function dossierParId(id) {
    const d = (await listeDossiers()).find((x) => x.id === id);
    if (!d) throw new HttpError(404, 'Dossier inconnu.');
    return d;
  }

  /**
   * Période d'analyse. Par défaut (aucune date dans la demande) : le premier exercice ouvert après le dernier exercice clôturé du dossier dans Pennylane.
   * Dès que la demande contient les champs « depuis » / « jusqu » (même vides), ce sont eux qui comptent :
   * vides = toutes les opérations en attente.
   */
  const exercices = new Map(); // companyId -> { t, valeur } (cache 10 min)
  async function exerciceDe(companyId) {
    const c = exercices.get(companyId);
    if (c && Date.now() - c.t < 10 * 60 * 1000) return c.valeur;
    const valeur = await client().exerciceOuvert(companyId);
    if (!(valeur && valeur.erreur)) exercices.set(companyId, { t: Date.now(), valeur });
    return valeur;
  }

  async function periode(req, companyId) {
    const src = { ...req.query, ...(req.body || {}) };
    const ok = (v) => !v || (/^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)));
    if ('depuis' in src || 'jusqu' in src) {
      const depuis = String(src.depuis || '');
      const jusqu = String(src.jusqu || '');
      if (!ok(depuis) || !ok(jusqu)) throw new HttpError(400, 'Date invalide.');
      return { depuis: depuis || null, jusqu: jusqu || null, origine: 'saisie' };
    }
    const ex = await exerciceDe(companyId);
    if (ex && ex.debut) return { depuis: ex.debut, jusqu: ex.fin, origine: 'exercice' };
    return { depuis: null, jusqu: null, origine: ex && ex.erreur === 'permission' ? 'sans-permission' : 'sans-exercice' };
  }

  async function extraire(req) {
    const info = await dossierParId(req.params.id);
    const p = await periode(req, info.id);
    const d = await client().extraire(info.id, info.nom, { depuis: p.depuis, jusqu: p.jusqu, seuil: SEUIL });
    return { d, p };
  }

  r.get('/', async (req, res) => {
    const dossiers = await listeDossiers(req.query.rafraichir === '1');
    res.render('471/index', { dossiers });
  });

  r.get('/dossier/:id', async (req, res) => {
    const { d, p } = await extraire(req);
    const { depuis, jusqu } = p;
    journal(req, 'consultation', { outil: '471', cabinet: CABINET, dossier: d.nom, dossier_id: d.companyId, operations: d.operations.length, paiements_fournisseurs: nbFournisseurs(d) });
    res.render('471/dossier', {
      d,
      info: await dossierParId(req.params.id),
      t: totaux(d.operations),
      depenses: operationsDe(d, 'depenses'),
      recettes: operationsDe(d, 'recettes'),
      fournisseurs: (d.fournisseurs || []).filter((f) => f.operations.length),
      nbFournisseurs: nbFournisseurs(d),
      depuis: depuis || '',
      jusqu: jusqu || '',
      origine: p.origine,
      objet: objetMail(d),
      avant: texteAvant(d),
      apres: texteApres(d),
      tableaux: d.operations.length || nbFournisseurs(d) ? tableauxHtml(d) : '',
      signature: SIGNATURE,
    });
  });

  r.post('/dossier/:id/eml', verifierCsrf, async (req, res) => {
    const { d } = await extraire(req);
    if (!d.operations.length && !nbFournisseurs(d)) throw new HttpError(400, 'Aucune opération à justifier pour ce dossier.');
    const destinataire = String(req.body.destinataire || '').replace(/[\r\n]/g, '').trim();
    const texte = (champ) => String(req.body[champ] || '').replace(/\r\n/g, '\n').trim() || null;
    const buf = await emlBuffer(d, {
      destinataire, expediteur: EXPEDITEUR, signature: SIGNATURE, avant: texte('avant'), apres: texte('apres'),
    });
    const jour = new Date().toISOString().slice(0, 10);
    journal(req, 'mail_eml', {
      outil: '471', cabinet: CABINET, dossier: d.nom, dossier_id: d.companyId, operations: d.operations.length,
      paiements_fournisseurs: nbFournisseurs(d), destinataire: destinataire || null,
    });
    telechargement(res, `${nomFichier(d.nom)}_mail_${jour}.eml`, 'message/rfc822', buf);
  });

  r.post('/dossier/:id/excel/fournisseurs', verifierCsrf, async (req, res) => {
    const { d } = await extraire(req);
    if (!nbFournisseurs(d)) throw new HttpError(400, 'Aucun paiement fournisseur sans facture pour ce dossier.');
    journal(req, 'excel', { outil: '471', cabinet: CABINET, type: 'fournisseurs', dossier: d.nom, dossier_id: d.companyId });
    telechargement(res, nomExcelFournisseurs(d), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', await excelFournisseursBuffer(d));
  });

  r.post('/dossier/:id/excel/:type', verifierCsrf, async (req, res) => {
    const type = req.params.type;
    if (!TYPES[type]) throw new HttpError(404, 'Fichier inconnu.');
    const { d } = await extraire(req);
    journal(req, 'excel', { outil: '471', cabinet: CABINET, type, dossier: d.nom, dossier_id: d.companyId });
    telechargement(res, nomExcel(d, type), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', await excelBuffer(d, type));
  });

  return r;
};
