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
    if (p === '/ledger_accounts' && req.method === 'GET') return json(200, { items: comptes, has_more: false });
    if (p === '/ledger_entries' && req.method === 'GET') {
      const f = JSON.parse(url.searchParams.get('filter') || '[]');
      const jid = Number((f.find((x) => x.field === 'journal_id') || {}).value);
      return json(200, { items: ecritures.filter((e) => e.journal_id === jid), has_more: false });
    }
    if (p === '/ledger_accounts' && req.method === 'POST') {
      if (process.env.FAUX_REFUS_COMPTES === '1') return json(403, { error: 'Access to this resource requires scope "ledger".' });
      const c = JSON.parse(corps);
      const cree = { id: 900 + comptes.length, number: c.number, label: c.label };
      comptes.push(cree);
      return json(201, cree);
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
  fs.writeFileSync(path.join(dossier, 'test-creation.json'), JSON.stringify({
    id: 'test-creation', nom: 'SARL TEST CREATION', format: 'fec', journaux: { VT: 'VE', AC: 'HA' },
    comptesTiers: 'auxiliaire', creationComptes: { prefixes: ['411'], majuscules: true },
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
  const accueil = await (await fetch(base + '/durand-godeau', { headers: { Cookie: cookie } })).text();
  assert.match(accueil, /href="\/rimport"/);
  const page = await fetch(base + '/rimport', { headers: { Cookie: cookie } });
  garderCookie(page);
  const html = await page.text();
  csrf = html.match(/CAISSE_CSRF = "([^"]+)"/)[1];
  assert.match(html, /Rimport · Reprise d'écritures Ciel \/ Sage/);
  assert.match(html, /\/static\/rimport\/app\.js/);
  const c = await appel('/rimport/api/societes');
  assert.deepStrictEqual(c.json.map((x) => [x.id, x.journal]), [['test-creation', 'VE, HA'], ['test-fec', 'VE, HA']]);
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
  assert.deepStrictEqual(r.json.pieces[0].ca, { ht: 10000, tva: 2000, ttc: 12000 }); // facture : 100 HT + 20 TVA
  assert.deepStrictEqual(r.json.pieces[1].ca, { ht: 0, tva: 0, ttc: 0 }); // achat : hors CA
});

test('envoi sur deux journaux (sélection de 2 000 pièces dans le corps), puis doublons reconnus', async () => {
  // Sélection en tête du corps : un en-tête de cette taille (~70 Ko) était refusé par l'hébergeur (erreur 400)
  const fausses = Array.from({ length: 2000 }, (_, i) => `VE|F${i}|2026-10-05`);
  const selJson = Buffer.from(JSON.stringify(['VE|VT1|2026-10-05', 'HA|AC7|2026-10-06', 'OD|OD9|2026-10-31', ...fausses]));
  assert.ok(selJson.length > 40000);
  const r = await appel('/rimport/api/envoyer?societe=test-fec', { methode: 'POST', cle: CLE, corps: Buffer.concat([selJson, Buffer.from(FEC)]), entetes: { ...entetesFichier, 'X-Selection-Octets': String(selJson.length) } });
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

// Même fichier avec comptes clients auxiliaires : 411DUPONT n'existe pas dans Pennylane
const FEC_AUX = FEC.replace('\t411000\tClients\t\t\tF001', '\t411000\tClients\t411DUPONT\tDupont Jean\tF001').replace(/F001/g, 'F101').replace(/\t1\t20261005/g, '\t101\t20261005');

test('compte client absent : refus si la clé n\'a pas le droit de créer des comptes', async () => {
  process.env.FAUX_REFUS_COMPTES = '1';
  const an = await appel('/rimport/api/analyser?societe=test-creation', { methode: 'POST', cle: CLE, corps: FEC_AUX, entetes: entetesFichier });
  assert.deepStrictEqual(an.json.comptesACreer, [{ number: '411DUPONT', label: 'DUPONT JEAN', ecritures: 1 }]);
  assert.strictEqual(an.json.pieces[0].statut, 'prête');
  const sel = encodeURIComponent(JSON.stringify(['VE|VT101|2026-10-05']));
  const r = await appel('/rimport/api/envoyer?societe=test-creation', { methode: 'POST', cle: CLE, corps: FEC_AUX, entetes: { ...entetesFichier, 'X-Selection': sel } });
  assert.strictEqual(r.statut, 200);
  assert.deepStrictEqual(r.json.comptesCrees, []);
  assert.match(r.json.comptesEnEchec[0].message, /droit/);
  assert.deepStrictEqual(r.json.resultats.map((x) => [x.piece, x.ok]), [['VT101', false]]);
  assert.ok(!ecritures.some((e) => e.piece_number === 'VT101'));
  delete process.env.FAUX_REFUS_COMPTES;
});

test('compte client absent : créé à l\'envoi, puis l\'écriture part sur ce compte', async () => {
  const sel = encodeURIComponent(JSON.stringify(['VE|VT101|2026-10-05']));
  const r = await appel('/rimport/api/envoyer?societe=test-creation', { methode: 'POST', cle: CLE, corps: FEC_AUX, entetes: { ...entetesFichier, 'X-Selection': sel } });
  assert.strictEqual(r.statut, 200, JSON.stringify(r.json));
  assert.deepStrictEqual(r.json.comptesCrees.map((c) => [c.number, c.label]), [['411DUPONT', 'DUPONT JEAN']]);
  assert.deepStrictEqual(r.json.resultats.map((x) => [x.piece, x.ok]), [['VT101', true]]);
  const postCompte = recus.filter((x) => x.methode === 'POST' && x.chemin.endsWith('/ledger_accounts')).pop();
  assert.deepStrictEqual(JSON.parse(postCompte.corps), { number: '411DUPONT', label: 'DUPONT JEAN' });
  const ecr = JSON.parse(recus.filter((x) => x.methode === 'POST' && x.chemin.endsWith('/ledger_entries')).pop().corps);
  const nouveau = comptes.find((c) => c.number === '411DUPONT');
  assert.strictEqual(ecr.ledger_entry_lines[0].ledger_account_id, nouveau.id);
  // analyse suivante : plus rien à créer
  const an = await appel('/rimport/api/analyser?societe=test-creation', { methode: 'POST', cle: CLE, corps: FEC_AUX, entetes: entetesFichier });
  assert.deepStrictEqual(an.json.comptesACreer, []);
  const l = journal.filter((x) => x.startsWith('{"journal"')).map((x) => JSON.parse(x)).filter((x) => x.journal === 'envoi_pennylane').pop();
  assert.strictEqual(l.comptes_crees, 1);
  assert.ok(!journal.some((x) => x.includes('411DUPONT')), 'pas de nom de client dans le journal');
});
