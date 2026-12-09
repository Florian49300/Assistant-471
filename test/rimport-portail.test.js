'use strict';
/**
 * Brique Rimport dans le portail : parcours complet contre un faux Pennylane local, avec une fiche client fictive (FEC).
 * Connexion portail + CSRF, liste des clients, connexion Pennylane (journaux), analyse, envoi multi-journaux,
 * doublon au second envoi, clé absente des journaux.
 */
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const CLE = 'cle-rimport-test-123456';
const recus = [];
const ecritures = [];
const comptes = ['411000', '706000', '445710', '607000', '401000'].map((number, i) => ({ id: 200 + i, number, label: number }));
const JOURNAUX = [{ id: 21, code: 'VE', label: 'Ventes' }, { id: 22, code: 'HA', label: 'Achats' }];

const faux = http.createServer((req, res) => {
  let corps = '';
  req.on('data', (c) => { corps += c; });
  req.on('end', () => {
    const url = new URL(req.url, 'http://x');
    recus.push({ methode: req.method, chemin: url.pathname, corps });
    const json = (s, o) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (req.headers.authorization !== `Bearer ${CLE}`) return json(401, { error: 'unauthorized' });
    const p = url.pathname.replace('/api/external/v2', '');
    if (p === '/me') return json(200, { company: { id: 7, name: 'SARL TEST REPRISE' } });
    if (p === '/journals') return json(200, { items: JOURNAUX, has_more: false });
    if (p === '/ledger_accounts') return json(200, { items: comptes, has_more: false });
    if (p === '/ledger_entries' && req.method === 'GET') {
      const f = JSON.parse(url.searchParams.get('filter') || '[]');
      const jid = Number((f.find((x) => x.field === 'journal_id') || {}).value);
      return json(200, { items: ecritures.filter((e) => e.journal_id === jid), has_more: false });
    }
    if (p === '/ledger_entries' && req.method === 'POST') {
      const e = JSON.parse(corps);
      const cree = { id: 5000 + ecritures.length, date: e.date, label: e.label, piece_number: e.piece_number, journal_id: e.journal_id };
      ecritures.push(cree);
      return json(201, cree);
    }
    json(404, {});
  });
});

const FEC = [
  'JournalCode\tJournalLib\tEcritureNum\tEcritureDate\tCompteNum\tCompteLib\tCompAuxNum\tCompAuxLib\tPieceRef\tPieceDate\tEcritureLib\tDebit\tCredit\tEcritureLet\tDateLet\tValidDate\tMontantdevise\tIdevise',
  'VT\tVentes\t1\t20261005\t411000\tClients\t\t\tF001\t20261005\tFacture Dupont\t120,00\t0,00\t\t\t\t\t',
  'VT\tVentes\t1\t20261005\t706000\tVentes\t\t\tF001\t20261005\tFacture Dupont\t0,00\t100,00\t\t\t\t\t',
  'VT\tVentes\t1\t20261005\t445710\tTVA\t\t\tF001\t20261005\tFacture Dupont\t0,00\t20,00\t\t\t\t\t',
  'AC\tAchats\t7\t20261006\t607000\tAchats\t\t\tA77\t20261006\tAchat marchandises\t50,00\t0,00\t\t\t\t\t',
  'AC\tAchats\t7\t20261006\t401000\tFournisseurs\t\t\tA77\t20261006\tAchat marchandises\t0,00\t50,00\t\t\t\t\t',
  'OD\tOD\t9\t20261031\t607000\tAchats\t\t\tO9\t20261031\tJournal non prévu\t10,00\t0,00\t\t\t\t\t',
  'OD\tOD\t9\t20261031\t401000\tFournisseurs\t\t\tO9\t20261031\tJournal non prévu\t0,00\t10,00\t\t\t\t\t',
].join('\r\n');

let base, srv, cookie = '', csrf = '';
const journal = [];
const sauve = { log: console.log, error: console.error, warn: console.warn };

test.before(async () => {
  console.log = (...a) => { journal.push(a.join(' ')); };
  console.error = (...a) => { journal.push(a.join(' ')); };
  console.warn = (...a) => { journal.push(a.join(' ')); };
  await new Promise((r) => faux.listen(0, '127.0.0.1', r));
  const dossier = fs.mkdtempSync(path.join(os.tmpdir(), 'rimport-clients-'));
  fs.writeFileSync(path.join(dossier, 'test-fec.json'), JSON.stringify({
    id: 'test-fec', nom: 'SARL TEST REPRISE', logiciel: 'Sage 100', format: 'fec', journaux: { VT: 'VE', AC: 'HA' }, nomPennylane: 'SARL TEST REPRISE',
  }));
  Object.assign(process.env, {
    DEMO: '1', APP_PASSWORD: 'mdp-test', RIMPORT_CLIENTS_DIR: dossier,
    PENNYLANE_BASE_URL: `http://127.0.0.1:${faux.address().port}/api/external/v2`,
  });
  for (const k of ['AZURE_TENANT_ID', 'AZURE_CLIENT_ID', 'AZURE_CLIENT_SECRET', 'APP_BASE_URL']) delete process.env[k];
  const app = require('../src/server');
  srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  base = `http://127.0.0.1:${srv.address().port}`;
});
test.after(() => { Object.assign(console, sauve); srv.close(); faux.close(); });

function garderCookie(r) {
  for (const c of r.headers.getSetCookie()) {
    const [kv] = c.split(';');
    const [k, ...v] = kv.split('=');
    cookie = [...cookie.split('; ').filter((x) => x && !x.startsWith(k + '=')), `${k}=${v.join('=')}`].join('; ');
  }
}
const appel = async (chemin, { methode = 'GET', cle, corps, entetes = {} } = {}) => {
  const r = await fetch(base + chemin, {
    method: methode, body: corps, redirect: 'manual',
    headers: { Cookie: cookie, 'X-CSRF': csrf, ...(cle ? { 'X-Pennylane-Key': cle } : {}), ...entetes },
  });
  garderCookie(r);
  return { statut: r.status, json: await r.json().catch(() => null) };
};
const entetesFichier = { 'X-Nom-Fichier': encodeURIComponent('FEC_test.txt'), 'Content-Type': 'application/octet-stream' };

test('accès réservé, tuile sur l\'accueil, liste des clients', async () => {
  assert.strictEqual((await fetch(base + '/rimport', { redirect: 'manual' })).status, 302);
  const l = await fetch(base + '/login?next=/rimport', {
    method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'password=mdp-test',
  });
  garderCookie(l);
  const accueil = await (await fetch(base + '/', { headers: { Cookie: cookie } })).text();
  assert.match(accueil, /href="\/rimport"/);
  const page = await fetch(base + '/rimport', { headers: { Cookie: cookie } });
  garderCookie(page);
  const html = await page.text();
  csrf = html.match(/CAISSE_CSRF = "([^"]+)"/)[1];
  assert.match(html, /Rimport · Reprise d'écritures Ciel \/ Sage/);
  assert.match(html, /\/static\/rimport\/app\.js/);
  const c = await appel('/rimport/api/societes');
  assert.deepStrictEqual(c.json.map((x) => [x.id, x.journal]), [['test-fec', 'VE, HA']]);
});

test('connexion Pennylane : dossier et journaux contrôlés', async () => {
  assert.strictEqual((await appel('/rimport/api/connexion?societe=test-fec', { methode: 'POST', cle: 'mauvaise-cle-0000' })).statut, 401);
  const ok = await appel('/rimport/api/connexion?societe=test-fec', { methode: 'POST', cle: CLE });
  assert.strictEqual(ok.statut, 200);
  assert.strictEqual(ok.json.societePennylane, 'SARL TEST REPRISE');
  assert.strictEqual(ok.json.journal, 'VE, HA');
  assert.deepStrictEqual(ok.json.alertes, []);
});

test('analyse : 3 écritures, journal OD sans correspondance bloqué', async () => {
  const r = await appel('/rimport/api/analyser?societe=test-fec', { methode: 'POST', cle: CLE, corps: FEC, entetes: entetesFichier });
  assert.strictEqual(r.statut, 200, JSON.stringify(r.json));
  assert.strictEqual(r.json.mode, 'pennylane');
  assert.deepStrictEqual(r.json.pieces.map((p) => [p.journal, p.piece, p.statut]),
    [['VE', 'VT1', 'prête'], ['HA', 'AC7', 'prête'], ['OD', 'OD9', 'bloquée']]);
  assert.match(r.json.pieces[2].raisons.join(), /journal « OD » sans correspondance/);
});

test('envoi sur deux journaux, puis doublons reconnus', async () => {
  const sel = encodeURIComponent(JSON.stringify(['VE|VT1|2026-10-05', 'HA|AC7|2026-10-06', 'OD|OD9|2026-10-31']));
  const r = await appel('/rimport/api/envoyer?societe=test-fec', { methode: 'POST', cle: CLE, corps: FEC, entetes: { ...entetesFichier, 'X-Selection': sel } });
  assert.strictEqual(r.statut, 200);
  assert.deepStrictEqual(r.json.resultats.map((x) => [x.piece, x.ok]), [['VT1', true], ['AC7', true], ['OD9', false]]);
  const posts = recus.filter((x) => x.methode === 'POST' && x.chemin.endsWith('/ledger_entries')).map((x) => JSON.parse(x.corps));
  assert.deepStrictEqual(posts.map((p) => [p.journal_id, p.piece_number, p.date, p.label]),
    [[21, 'VT1', '2026-10-05', 'Facture Dupont'], [22, 'AC7', '2026-10-06', 'Achat marchandises']]);
  assert.deepStrictEqual(posts[0].ledger_entry_lines.map((l) => [l.ledger_account_id, l.debit, l.credit]),
    [[200, '120.00', '0.00'], [201, '0.00', '100.00'], [202, '0.00', '20.00']]);
  const r2 = await appel('/rimport/api/analyser?societe=test-fec', { methode: 'POST', cle: CLE, corps: FEC, entetes: entetesFichier });
  assert.deepStrictEqual(r2.json.pieces.slice(0, 2).map((p) => p.statut), ['déjà envoyée', 'déjà envoyée']);
});

test('journal d\'activité nominatif, sans la clé', () => {
  const lignes = journal.filter((l) => l.startsWith('{"journal"')).map((l) => JSON.parse(l));
  const envoi = lignes.find((l) => l.journal === 'envoi_pennylane' && l.outil === 'rimport');
  assert.ok(envoi);
  assert.strictEqual(envoi.client, 'test-fec');
  assert.strictEqual(envoi.envoyees, 2);
  assert.strictEqual(envoi.montant_debit_euros, 170);
  assert.ok(!journal.some((l) => l.includes(CLE)));
});
