'use strict';
/**
 * Brique « Rimport » : reprise des écritures exportées de Ciel / Sage (FEC ou export texte paramétré)
 * dans le dossier Pennylane du client. Montée sous /rimport.
 *
 * Même fonctionnement et mêmes garde-fous que l'Import caisse, dont elle réutilise le client API Pennylane,
 * la correspondance des comptes et l'envoi (src/modules/caisse/lib) :
 *   - client choisi dans une liste (fiches clients/*.json), clé API Pennylane du client collée à chaque usage,
 *     jamais stockée ni journalisée ;
 *   - fichier traité en mémoire (20 Mo max) ; 200 requêtes / 10 min par IP ;
 *   - écritures réparties sur plusieurs journaux (correspondance de la fiche) ; doublons par n° de pièce + date ;
 *   - le fichier est ré-analysé au moment de l'envoi et seules les écritures « prêtes » partent.
 */
const crypto = require('node:crypto');
const express = require('express');

const { chargerClients } = require('./clients');
const importeur = require('./importeur');
const { preparer } = require('./preparer');
const { controler } = require('../caisse/lib/controles');
const { client, nomSociete, ErreurPennylane } = require('../caisse/lib/pennylane');
const { referentiel, envoyer } = require('../caisse/lib/sync');

const TAILLE_MAX = '20mb';

class ErreurHttp extends Error {
  constructor(statut, message) { super(message); this.statut = statut; }
}

// ---------- Limite de requêtes par IP (fenêtre glissante, en mémoire) ----------
const LIMITE = { fenetreMs: 10 * 60 * 1000, max: 200 };
const compteurs = new Map();
function limiter(ip) {
  const now = Date.now();
  const t = (compteurs.get(ip) || []).filter((x) => now - x < LIMITE.fenetreMs);
  t.push(now);
  compteurs.set(ip, t);
  if (compteurs.size > 5000) for (const [k, v] of compteurs) if (!v.some((x) => now - x < LIMITE.fenetreMs)) compteurs.delete(k);
  return t.length <= LIMITE.max;
}

const cleDepuis = (req) => (req.headers['x-pennylane-key'] || '').toString().trim();
const nomFichierDepuis = (req) => { try { return decodeURIComponent(req.headers['x-nom-fichier'] || ''); } catch { return ''; } };

// Ce qui part vers le navigateur (pas de données internes inutiles) — repris de server.js
const publier = (p) => ({
  cle: p.cle, journal: p.journal, journalSource: p.journalSource, piece: p.piece, date: p.date, libelle: p.libelle,
  statut: p.statut, raisons: p.raisons || [], alertes: p.alertes || [], comptesACreer: p.comptesACreer || [],
  totalDebit: p.totalDebit, totalCredit: p.totalCredit, ca: p.ca || { ht: 0, tva: 0, ttc: 0 },
  lignes: (p.lignesPennylane || p.lignes).map((l) => ({
    compte: l.numeroPennylane || l.compte, libelle: l.libelleCompte, debit: l.debit, credit: l.credit,
  })),
});

/**
 * @param {object} ctx  outils communs du portail : { journal }
 * @param {object} [options]  { clients } pour les tests
 */
module.exports = function creerRouteur(ctx, options = {}) {
  const { journal } = ctx;
  // RIMPORT_CLIENTS_DIR : dossier de fiches alternatif (tests)
  const societes = options.clients || chargerClients(process.env.RIMPORT_CLIENTS_DIR || undefined);
  const r = express.Router();

  // Connexion obligatoire : page -> redirection vers la connexion ; API -> 401 JSON
  r.use((req, res, next) => {
    if (req.session.user) return next();
    if (req.path.startsWith('/api/')) return res.status(401).json({ erreur: 'Session expirée : rechargez la page pour vous reconnecter.' });
    return res.redirect(`/login?next=${encodeURIComponent(req.originalUrl)}`);
  });

  // API : limite de requêtes + jeton anti-CSRF (en-tête X-CSRF) sur les POST
  r.use('/api', (req, res, next) => {
    const ip = req.ip || req.socket.remoteAddress;
    if (!limiter(ip)) return res.status(429).json({ erreur: 'Trop de requêtes, réessayez dans quelques minutes' });
    if (req.method === 'POST') {
      const a = Buffer.from(String(req.headers['x-csrf'] || '')), b = Buffer.from(String(req.session.csrf || ''));
      if (!b.length || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        return res.status(403).json({ erreur: 'Page expirée : rechargez la page.' });
      }
    }
    next();
  });

  const corpsBrut = express.raw({ type: () => true, limit: TAILLE_MAX });

  function societeDepuis(req) {
    const s = societes[String(req.query.societe || '')];
    if (!s) throw new ErreurHttp(400, 'Client inconnu');
    return s;
  }

  // Analyse d'un fichier : transformation + contrôles hors ligne, puis contrôles Pennylane si une clé est fournie
  async function analyser(societe, buffer, nomFichier, cle, { forcerReferentiel = false } = {}) {
    if (!buffer || !buffer.length) throw new ErreurHttp(400, 'Fichier vide');
    let res;
    try { res = importeur.importer(buffer, societe, { nomFichier }); }
    catch (e) { throw new ErreurHttp(422, `Fichier illisible pour ${societe.nom} (${societe.format === 'fec' ? 'FEC' : 'export paramétré'}) : ${e.message}`); }
    controler(res.pieces);
    let pennylane = null;
    if (cle) {
      const api = client(cle, { companyId: societe.pennylaneCompanyId });
      const ref = await referentiel(api, cle, { id: `rimport:${societe.id}` }, { forcer: forcerReferentiel });
      pennylane = await preparer(res.pieces, societe, ref, api);
      pennylane.api = api;
    }
    return { ...res, pennylane };
  }

  // ---------- Page ----------
  r.get('/', (req, res) => {
    journal(req, 'consultation', { outil: 'rimport' });
    res.render('rimport/index');
  });

  // ---------- API (reprise de server.js) ----------
  r.get('/api/societes', (req, res) => {
    res.json(Object.values(societes).map((s) => ({
      id: s.id, nom: s.nom, logiciel: s.logiciel || '',
      format: s.format === 'fec' ? 'FEC (fichier des écritures comptables)' : `export d'écritures ${s.logiciel || ''} paramétré`.replace(/\s+/g, ' '),
      journal: [...new Set(Object.values(s.journaux))].join(', '),
      accept: importeur.accept,
    })).sort((a, b) => a.nom.localeCompare(b.nom, 'fr')));
  });

  r.post('/api/connexion', async (req, res) => {
    const societe = societeDepuis(req);
    const cle = cleDepuis(req);
    if (!cle) throw new ErreurHttp(400, 'Clé API manquante');
    const api = client(cle, { companyId: societe.pennylaneCompanyId });
    const me = await api.moi();
    const ref = await referentiel(api, cle, { id: `rimport:${societe.id}` }, { forcer: true });
    const nom = nomSociete(me);
    const alertes = [];
    if (societe.nomPennylane && nom && nom.trim().toUpperCase() !== societe.nomPennylane.trim().toUpperCase()) {
      alertes.push(`Cette clé ouvre le dossier « ${nom} », alors que « ${societe.nom} » attend « ${societe.nomPennylane} ». Vérifiez la clé avant d'aller plus loin.`);
    }
    const codes = [...new Set(Object.values(societe.journaux).map(String))];
    const trouves = codes.filter((c) => ref.journaux.some((j) => String(j.code).toUpperCase() === c.toUpperCase()));
    const absents = codes.filter((c) => !trouves.includes(c));
    if (absents.length) alertes.push(`Journal(aux) absent(s) de ce dossier Pennylane : ${absents.join(', ')}. Leurs écritures seront bloquées.`);
    journal(req, 'connexion_pennylane', { outil: 'rimport', client: societe.id, dossier_pennylane: nom || null, alertes: alertes.length });
    res.json({
      societePennylane: nom || '(nom non communiqué par Pennylane)',
      journal: trouves.length ? trouves.join(', ') : null,
      nbJournaux: ref.journaux.length, nbComptes: ref.comptes.length, alertes,
    });
  });

  r.post('/api/analyser', corpsBrut, async (req, res) => {
    const societe = societeDepuis(req);
    const nomFichier = nomFichierDepuis(req);
    const a = await analyser(societe, req.body, nomFichier, cleDepuis(req));
    const compte = (st) => a.pieces.filter((p) => p.statut === st).length;
    journal(req, 'analyse', {
      outil: 'rimport', client: societe.id, fichier: nomFichier.slice(0, 150) || null, mode: a.pennylane ? 'pennylane' : 'hors-ligne',
      pieces: a.pieces.length, pretes: compte('prête'), bloquees: compte('bloquée'), deja_envoyees: compte('déjà envoyée'),
      comptes_a_creer: a.pennylane ? a.pennylane.comptesACreer.length : 0,
    });
    res.json({
      mode: a.pennylane ? 'pennylane' : 'hors-ligne',
      resume: a.resume,
      alertesGlobales: (a.pennylane && a.pennylane.alertesGlobales) || [],
      comptesACreer: a.pennylane ? a.pennylane.comptesACreer : [],
      pieces: a.pieces.map(publier),
    });
  });

  r.post('/api/envoyer', corpsBrut, async (req, res) => {
    const societe = societeDepuis(req);
    const cle = cleDepuis(req);
    if (!cle) throw new ErreurHttp(400, 'Clé API manquante');
    let selection;
    // Sélection en tête du corps (« X-Selection-Octets » = sa taille), car un en-tête est limité à quelques Ko :
    // au-delà de quelques centaines de pièces, l'hébergeur refusait la requête (erreur 400 sans message).
    // L'ancien en-tête « X-Selection » reste accepté.
    try {
      const n = Number(req.headers['x-selection-octets']);
      if (Number.isInteger(n) && n > 0 && Buffer.isBuffer(req.body) && n <= req.body.length) {
        selection = new Set(JSON.parse(req.body.subarray(0, n).toString('utf8')));
        req.body = req.body.subarray(n);
      } else selection = new Set(JSON.parse(decodeURIComponent(req.headers['x-selection'] || '[]')));
    }
    catch { throw new ErreurHttp(400, 'Sélection illisible'); }
    if (!selection.size) throw new ErreurHttp(400, 'Aucune pièce sélectionnée');
    const nomFichier = nomFichierDepuis(req);
    // Le fichier est ré-analysé et re-contrôlé côté serveur : on n'envoie que des pièces « prêtes » à cet instant
    let a = await analyser(societe, req.body, nomFichier, cle, { forcerReferentiel: true });

    // 1. Comptes absents à créer (option creationComptes de la fiche), seulement ceux des écritures sélectionnées
    const besoin = new Set();
    a.pieces.filter((p) => selection.has(p.cle) && p.statut === 'prête').forEach((p) => (p.comptesACreer || []).forEach((n) => besoin.add(n)));
    const comptesCrees = [], comptesEnEchec = [];
    for (const c of a.pennylane.comptesACreer.filter((x) => besoin.has(x.number))) {
      try {
        const cree = await a.pennylane.api.creerCompte({ number: c.number, label: c.label });
        comptesCrees.push({ number: c.number, ...(c.source ? { source: c.source } : {}), label: c.label, id: cree && cree.id });
      } catch (e) {
        const msg = e.statut === 403
          ? "la clé API n'a pas le droit de créer des comptes (droit « ledger_accounts » en écriture à ajouter sur la clé)"
          : e instanceof ErreurPennylane
            ? (/standard account/i.test(e.message)
              ? `${e.message} → numéro réservé par Pennylane : ajouter ${c.source || c.number} dans la table de correspondance de la fiche (rubrique "comptes") avec le compte à utiliser`
              : e.message)
            : 'erreur inattendue';
        comptesEnEchec.push({ number: c.source || c.number, message: msg });
        if (e.statut === 401 || e.statut === 403) {
          besoin.forEach((n) => { if (n !== c.number && !comptesCrees.some((x) => x.number === n) && !comptesEnEchec.some((x) => x.number === n)) comptesEnEchec.push({ number: n, message: msg }); });
          break;
        }
      }
    }
    // 2. Après création : nouvelle analyse avec le plan comptable à jour
    if (comptesCrees.length) a = await analyser(societe, req.body, nomFichier, cle, { forcerReferentiel: true });

    const enEchec = new Map(comptesEnEchec.map((x) => [x.number, x.message]));
    const aEnvoyer = a.pieces.filter((p) => selection.has(p.cle) && p.statut === 'prête' && !(p.comptesACreer || []).length);
    const sansCompte = a.pieces.filter((p) => selection.has(p.cle) && p.statut === 'prête' && (p.comptesACreer || []).length)
      .map((p) => ({ cle: p.cle, piece: p.piece, ok: false, message: `non envoyée : compte ${p.comptesACreer.join(', ')} non créé – ${p.comptesACreer.map((n) => enEchec.get(n) || 'création non faite').join(' ; ')}` }));
    const ignorees = a.pieces.filter((p) => selection.has(p.cle) && p.statut !== 'prête')
      .map((p) => ({ cle: p.cle, piece: p.piece, ok: false, message: `non envoyée : ${p.statut}${p.raisons && p.raisons.length ? ' – ' + p.raisons.join(' ; ') : ''}` }));
    let resultats;
    try {
      resultats = await envoyer(aEnvoyer, a.pennylane.api);
    } finally {
      const ok = (resultats || []).filter((x) => x.ok);
      const montant = aEnvoyer.filter((p) => ok.some((x) => x.cle === p.cle)).reduce((s, p) => s + (p.totalDebit || 0), 0);
      journal(req, 'envoi_pennylane', {
        outil: 'rimport', client: societe.id, fichier: nomFichier.slice(0, 150) || null,
        comptes_crees: comptesCrees.length, comptes_en_echec: comptesEnEchec.length,
        demandees: selection.size, envoyees: ok.length, echecs: (resultats ? resultats.length - ok.length : aEnvoyer.length) + ignorees.length + sansCompte.length,
        pieces: ok.map((x) => x.piece).slice(0, 60), montant_debit_euros: Math.round(montant) / 100,
        interrompu: !resultats,
      });
    }
    res.json({ resultats: [...resultats, ...sansCompte, ...ignorees], comptesCrees, comptesEnEchec });
  });

  r.use('/api', (req, res) => res.status(404).json({ erreur: 'Introuvable' }));

  // Erreurs de l'API : toujours en JSON, jamais la clé ni le contenu du fichier
  // eslint-disable-next-line no-unused-vars
  r.use((err, req, res, next) => {
    if (!req.path.startsWith('/api/')) return next(err);
    let statut = err.statut || err.status || (err instanceof ErreurPennylane ? err.statut : 500);
    if (err.type === 'entity.too.large') statut = 413;
    if (!(statut >= 400 && statut < 600)) statut = 500;
    const message = statut === 413 ? 'Fichier trop volumineux (20 Mo maximum)' : statut === 500 ? 'Erreur interne' : err.message;
    if (statut === 500) console.error('[rimport] Erreur interne :', String(err.stack || err).split('\n').slice(0, 3).join(' | '));
    res.status(statut).json({ erreur: message });
  });

  return r;
};
