'use strict';
/**
 * Brique « Analyse du FEC » dans le portail : accès réservé, tuile, CSRF, analyse, Excel,
 * fichier refusé, journal d'activité sans nom de dossier, de fichier ni contenu.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const FEC = fs.readFileSync(path.join(__dirname, '..', 'src', 'modules', 'fec', 'test', 'fixtures', 'fec-exemple-fictif.txt'));
let base, srv, cookie = '', csrf = '';
const journal = [];
const sauve = { log: console.log, error: console.error, warn: console.warn };

test.before(async () => {
  console.log = (...a) => { journal.push(a.join(' ')); };
  console.error = (...a) => { journal.push(a.join(' ')); };
  console.warn = (...a) => { journal.push(a.join(' ')); };
  Object.assign(process.env, { DEMO: '1', APP_PASSWORD: 'mdp-test' });
  for (const k of ['AZURE_TENANT_ID', 'AZURE_CLIENT_ID', 'AZURE_CLIENT_SECRET', 'APP_BASE_URL']) delete process.env[k];
  const app = require('../src/server');
  srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  base = `http://127.0.0.1:${srv.address().port}`;
});
test.after(() => { Object.assign(console, sauve); srv.close(); });

function garderCookie(r) {
  for (const c of r.headers.getSetCookie()) {
    const [kv] = c.split(';');
    const [k, ...v] = kv.split('=');
    cookie = [...cookie.split('; ').filter((x) => x && !x.startsWith(k + '=')), `${k}=${v.join('=')}`].join('; ');
  }
}
const poster = (chemin, corps, entetes = {}) => fetch(base + chemin, {
  method: 'POST', body: corps, headers: { Cookie: cookie, 'X-CSRF': csrf, 'Content-Type': 'application/octet-stream', ...entetes },
});

test('accès réservé, tuile sur l\'accueil, page', async () => {
  assert.strictEqual((await fetch(base + '/fec', { redirect: 'manual' })).status, 302);
  assert.strictEqual((await fetch(base + '/fec/api/analyser', { method: 'POST', body: FEC })).status, 401);
  const l = await fetch(base + '/login?next=/fec', {
    method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'password=mdp-test',
  });
  garderCookie(l);
  const accueil = await (await fetch(base + '/durand-godeau', { headers: { Cookie: cookie } })).text();
  assert.match(accueil, /href="\/fec"/);
  assert.match(accueil, /Analyse du FEC/);
  const page = await fetch(base + '/fec', { headers: { Cookie: cookie } });
  garderCookie(page);
  const html = await page.text();
  csrf = html.match(/FEC_CSRF = "([^"]+)"/)[1];
  assert.match(html, /\/static\/fec\/app\.js/);
});

test('jeton anti-CSRF obligatoire', async () => {
  const r = await fetch(base + '/fec/api/analyser', { method: 'POST', body: FEC, headers: { Cookie: cookie } });
  assert.strictEqual(r.status, 403);
});

test('analyse : synthèse, familles et réglages repris de l\'adresse', async () => {
  const r = await poster('/fec/api/analyser?seuilImmo=500&delaiLettrage=90&seuilSolde=1', FEC);
  assert.strictEqual(r.status, 200);
  const j = await r.json();
  assert.strictEqual(j.synthese.anomalies, 8);
  assert.deepStrictEqual(Object.keys(j.familles), ['classement', 'immobilisations', 'tva-tiers']);
  assert.strictEqual(j.options.seuilImmo, 50000);
  assert.ok(j.controles.every((c) => typeof c.total === 'number'));
  const r2 = await (await poster('/fec/api/analyser?seuilImmo=2000', FEC)).json();
  assert.strictEqual(r2.controles.find((c) => c.id === 'charges-immo').total, 0);
});

test('Excel téléchargé', async () => {
  const r = await poster('/fec/api/excel', FEC, { 'X-Dossier': encodeURIComponent('SARL CONFIDENTIELLE'), 'X-Nom-Fichier': encodeURIComponent('FEC_CONFIDENTIEL.txt') });
  assert.strictEqual(r.status, 200);
  assert.match(r.headers.get('content-type'), /spreadsheetml/);
  assert.match(r.headers.get('content-disposition'), /Analyse FEC 2026-12-31\.xlsx/);
  const buf = Buffer.from(await r.arrayBuffer());
  assert.strictEqual(buf.subarray(0, 2).toString(), 'PK');
});

test('rapport PDF téléchargé', async () => {
  const r = await poster('/fec/api/pdf', FEC, { 'X-Dossier': encodeURIComponent('SARL CONFIDENTIELLE') });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.headers.get('content-type'), 'application/pdf');
  assert.match(r.headers.get('content-disposition'), /Rapport FEC 2026-12-31\.pdf/);
  assert.strictEqual(Buffer.from(await r.arrayBuffer()).subarray(0, 5).toString(), '%PDF-');
});

test('fichier qui n\'est pas un FEC : 422 avec explication ; fichier vide : 400', async () => {
  const r = await poster('/fec/api/analyser', 'Date;Montant\n01/01/2026;3\n');
  assert.strictEqual(r.status, 422);
  assert.match((await r.json()).erreur, /FEC illisible : ce fichier n'est pas un FEC/);
  assert.strictEqual((await poster('/fec/api/analyser', '')).status, 400);
});

test('journal d\'activité : des nombres, jamais le dossier, le fichier ni le contenu', () => {
  const lignes = journal.filter((l) => l.includes('"outil":"fec"'));
  assert.ok(lignes.some((l) => l.includes('"journal":"analyse"')));
  assert.ok(lignes.some((l) => l.includes('"journal":"export_excel"')));
  assert.ok(lignes.some((l) => l.includes('"journal":"export_pdf"')));
  const tout = journal.join('\n');
  for (const secret of ['CONFIDENTIEL', 'BUREAUTIC', 'CLIENT BRAVO', 'Ordinateur']) assert.ok(!tout.includes(secret), secret);
});
