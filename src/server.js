'use strict';
/**
 * Portail « Assistant comptable DG » - Cabinet Durand Godeau & Associés (Node.js / Express).
 *
 * Le portail fournit le socle commun (connexion Microsoft 365, sessions, sécurité, journal,
 * habillage) et héberge des briques indépendantes déclarées dans src/modules/index.js :
 *   /471  Assistant 471 (comptes d'attente Pennylane)
 *   /tvs  TVS 2026 (à venir)
 *
 * Variables d'environnement communes :
 *   AZURE_TENANT_ID, AZURE_CLIENT_ID, AZURE_CLIENT_SECRET, APP_BASE_URL, ALLOWED_DOMAINS
 *                       connexion individuelle avec les comptes Microsoft 365 (voir src/auth.js)
 *   APP_PASSWORD        mot de passe commun : utilisé seulement si Microsoft n'est pas configuré
 *   SECRET_KEY          clé de signature des sessions - obligatoire (longue chaîne aléatoire)
 *   PORTAIL_POLE        libellé du pôle affiché sur l'accueil (défaut « Pôle comptable »)
 *   DEMO=1              données fictives, aucun appel externe
 *   PORT                port d'écoute (défaut 8000)
 * Variables propres à chaque brique : voir l'en-tête de son fichier dans src/modules/.
 */
const crypto = require('node:crypto');
const path = require('node:path');
const express = require('express');
const cookieSession = require('cookie-session');

const { PennylaneError } = require('./pennylane');
const auth = require('./auth');
const { euros, dateFr } = require('./retraitement');
const MODULES = require('./modules');
const ESPACES = require('./espaces');

const DEMO = process.env.DEMO === '1';
const SECRET = process.env.SECRET_KEY || crypto.randomBytes(32).toString('hex');
const POLE = process.env.PORTAIL_POLE || 'Pôle comptable';
const MICROSOFT = auth.config().actif;
// Le mot de passe commun ne sert que tant que la connexion Microsoft n'est pas configurée.
const PASSWORD = MICROSOFT ? '' : process.env.APP_PASSWORD || (DEMO ? 'demo' : '');

console.log(MICROSOFT ? 'Connexion : comptes Microsoft 365' : 'Connexion : mot de passe commun (Microsoft non configuré)');
if (!MICROSOFT && !PASSWORD) console.warn('⚠ Ni Microsoft ni APP_PASSWORD configurés : personne ne pourra se connecter');

/** Journal d'activité : visible dans Render > Logs (une ligne JSON par action). */
const journal = (req, action, details = {}) =>
  console.log(JSON.stringify({
    journal: action, date: new Date().toISOString(), utilisateur: req.session?.user?.email || req.session?.user?.nom || null, ...details,
  }));

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const app = express();
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, '..', 'views'));
app.set('trust proxy', 1); // derrière le proxy HTTPS de l'hébergeur
app.disable('x-powered-by');

// Version des fichiers statiques : change à chaque déploiement (redémarrage), ajoutée aux adresses des scripts
// (?v=…) pour que les navigateurs prennent tout de suite la nouvelle version malgré le cache d'une journée.
const VERSION_STATIQUES = Date.now().toString(36);

// Logos, images et scripts (mis en cache par le navigateur une journée)
app.use('/static', express.static(path.join(__dirname, '..', 'public'), { maxAge: '1d', index: false }));

app.use(express.urlencoded({ extended: false, limit: '200kb' }));
app.use(cookieSession({
  name: 'a471',
  keys: [SECRET],
  maxAge: 8 * 3600 * 1000,
  httpOnly: true,
  sameSite: 'lax',
  secure: !DEMO && process.env.NODE_ENV === 'production',
}));

app.use((req, res, next) => {
  res.set({
    'X-Frame-Options': 'DENY',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'no-store',
  });
  if (req.session.user && !req.session.csrf) req.session.csrf = crypto.randomBytes(24).toString('base64url');
  Object.assign(res.locals, {
    DEMO, MICROSOFT, POLE, motDePasse: Boolean(PASSWORD), utilisateur: req.session.user || null,
    connecte: Boolean(req.session.user), csrf: req.session.csrf || '', euros, dateFr, flash: null,
    module: null, espace: null, base: '', v: VERSION_STATIQUES,
  });
  next();
});

// --------------------------------------------------------------------------
// Outils communs, transmis aux briques
// --------------------------------------------------------------------------
function egal(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

const connexionRequise = (req, res, next) =>
  req.session.user ? next() : res.redirect(`/login?next=${encodeURIComponent(req.originalUrl)}`);

const suiteSure = (v) => {
  const s = String(v || '');
  return s.startsWith('/') && !s.startsWith('//') && !s.startsWith('/\\') ? s : '/';
};

const verifierCsrf = (req, res, next) =>
  req.session.csrf && egal(req.body?.csrf || '', req.session.csrf)
    ? next()
    : next(new HttpError(400, 'Formulaire expiré, rechargez la page.'));

const telechargement = (res, nom, type, buf) =>
  res.set({ 'Content-Type': type, 'Content-Disposition': `attachment; filename="${nom}"` }).send(buf);

const ctx = { DEMO, connexionRequise, verifierCsrf, journal, HttpError, telechargement };

// --------------------------------------------------------------------------
// Connexion
// --------------------------------------------------------------------------
app.get('/sante', (req, res) => res.json({ ok: true }));

app.get('/login', (req, res) => {
  if (req.session.user) return res.redirect('/');
  res.render('login', { suite: suiteSure(req.query.next) });
});

app.get('/auth/microsoft', (req, res) => {
  if (!MICROSOFT) return res.redirect('/login');
  const { url, etat } = auth.urlConnexion(suiteSure(req.query.next));
  req.session = { auth: etat };
  res.redirect(url);
});

app.get('/auth/callback', async (req, res) => {
  if (!MICROSOFT) return res.redirect('/login');
  // Retour du lien de consentement administrateur (annuaire Agora Experts) : pas de connexion, juste une confirmation
  if (String(req.query.admin_consent || '').toLowerCase() === 'true') {
    console.log(JSON.stringify({ journal: 'consentement_admin', date: new Date().toISOString(), annuaire: String(req.query.tenant || '').slice(0, 40) }));
    return res.render('login', { flash: "Consentement administrateur enregistré pour votre annuaire Microsoft 365. Les collaborateurs affectés à l'application peuvent maintenant se connecter.", suite: '/' });
  }
  const etat = req.session.auth;
  try {
    const user = await auth.traiterRetour(req.query, etat);
    req.session = { user };
    journal(req, 'connexion', { methode: 'microsoft' });
    res.redirect(suiteSure(etat && etat.suite));
  } catch (e) {
    if (!(e instanceof auth.AuthError)) throw e;
    req.session = null;
    console.warn(JSON.stringify({ journal: 'connexion_refusee', date: new Date().toISOString(), motif: e.message }));
    res.status(403).render('login', { flash: e.message, suite: '/' });
  }
});

// Mot de passe commun (secours, uniquement si Microsoft n'est pas configuré)
app.post('/login', async (req, res) => {
  if (PASSWORD && egal(req.body.password || '', PASSWORD)) {
    req.session = { user: { nom: 'Accès commun', email: '' } };
    journal(req, 'connexion', { methode: 'mot_de_passe' });
    return res.redirect(suiteSure(req.query.next));
  }
  await new Promise((r) => setTimeout(r, 1500)); // ralentit les essais de mot de passe
  res.status(401).render('login', { flash: PASSWORD ? 'Mot de passe incorrect.' : 'Connexion par mot de passe désactivée.', suite: '/' });
});

app.get('/logout', (req, res) => {
  journal(req, 'deconnexion');
  req.session = null;
  res.redirect('/login?deconnecte=1');
});

// --------------------------------------------------------------------------
// Accueil du portail + briques
// --------------------------------------------------------------------------
// Accueil : une tuile par cabinet (Durand Godeau, Agora Experts) ; page du cabinet : ses outils.
// Une brique peut être dans plusieurs cabinets (`cabinets`) : adresse d'origine chez Durand Godeau (/471),
// adresse préfixée par l'espace ailleurs (/agora-experts/471), avec une instance de routeur par cabinet.
const cabinetsDe = (m) => [].concat(m.cabinets || m.cabinet || 'dg');
// Espaces visibles par la personne connectée (session.user.cabinets absent = tous ; voir src/auth.js)
const voitEspace = (req, e) => !req.session.user || !Array.isArray(req.session.user.cabinets) || req.session.user.cabinets.includes(e.id);
const espacesVisibles = (req) => ESPACES.filter((e) => voitEspace(req, e));
function accesEspace(e) {
  return (req, res, next) => {
    if (!req.session.user || voitEspace(req, e)) return next();
    journal(req, 'acces_refuse', { espace: e.id, chemin: req.originalUrl.slice(0, 120) });
    const message = `L'espace ${e.titre} n'est pas ouvert à votre compte.`;
    if (req.path.startsWith('/api/') || (req.get('accept') || '').includes('application/json')) return res.status(403).json({ erreur: message });
    res.status(403).render('erreur', { message });
  };
}
const cheminDans = (m, e) => (e.id === 'dg' ? m.chemin : e.chemin + m.chemin);
const outilsDe = (e) => MODULES.filter((m) => cabinetsDe(m).includes(e.id)).map((m) => ({ ...m, lien: cheminDans(m, e) }));
app.get('/', connexionRequise, (req, res) => {
  const visibles = espacesVisibles(req);
  if (visibles.length === 1) return res.redirect(visibles[0].chemin); // un seul cabinet : on y va directement
  res.render('portail', { vue: 'accueil', espaces: visibles.map((e) => ({ ...e, nbOutils: outilsDe(e).filter((m) => m.routeur).length })) });
});
for (const e of ESPACES) {
  app.get(e.chemin, connexionRequise, accesEspace(e), (req, res) => {
    res.locals.espace = e;
    res.render('portail', { vue: 'espace', espace: e, modules: outilsDe(e), plusieursEspaces: espacesVisibles(req).length > 1 });
  });
}

for (const m of MODULES) {
  for (const id of cabinetsDe(m)) {
    const espace = ESPACES.find((e) => e.id === id);
    if (!espace) throw new Error(`Brique ${m.id} : cabinet « ${id} » inconnu (src/espaces.js)`);
    const chemin = cheminDans(m, espace);
    if (m.routeur) {
      app.use(
        chemin,
        accesEspace(espace),
        (req, res, next) => { res.locals.module = m; res.locals.espace = espace; res.locals.base = req.baseUrl; next(); },
        m.routeur({ ...ctx, cabinet: espace }),
      );
    } else {
      app.get(chemin, connexionRequise, accesEspace(espace), (req, res) => {
        res.locals.module = m;
        res.locals.espace = espace;
        res.render('bientot', { m });
      });
    }
  }
}

// Anciennes adresses de l'Assistant 471 (avant le portail) : redirection permanente
app.get(/^\/dossier\/.+/, (req, res) => res.redirect(301, `/471${req.originalUrl}`));

// --------------------------------------------------------------------------
// Erreurs
// --------------------------------------------------------------------------
app.use((req, res) => res.status(404).render('erreur', { message: 'Page introuvable.' }));

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  const status = err instanceof PennylaneError ? 502 : err.status || 500;
  // Erreur Pennylane ou de configuration (jeton absent, refusé…) : une ligne de journal, sans pile d'appels
  if (err instanceof PennylaneError) console.warn(JSON.stringify({ journal: 'erreur_pennylane', date: new Date().toISOString(), chemin: req.path, message: err.message }));
  else if (status >= 500) console.error(err);
  const message = err instanceof PennylaneError || err instanceof HttpError ? err.message : 'Erreur interne du serveur.';
  res.status(status).render('erreur', { message });
});

if (require.main === module) {
  const port = Number(process.env.PORT) || 8000;
  app.listen(port, () => console.log(`Portail sur http://localhost:${port}${DEMO && PASSWORD ? ' (démo, mot de passe « demo »)' : ''}`));
}

module.exports = app;
