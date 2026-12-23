'use strict';
/**
 * Connexion Microsoft avec deux annuaires (Durand Godeau + Agora Experts, application multilocataire)
 * et espaces visibles selon l'annuaire : Agora → espace Agora seul, sauf ACCES_TOUS_CABINETS.
 */
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const crypto = require('node:crypto');

const TENANT_DG = '11111111-2222-3333-4444-555555555555';
const TENANT_AGORA = '77777777-8888-9999-aaaa-bbbbbbbbbbbb';
const CLIENT = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const codes = new Map();
let idp, HOTE, srv, BASE;

function demarrerIdp() {
  idp = http.createServer((req, res) => {
    let corps = '';
    req.on('data', (c) => (corps += c));
    req.on('end', () => {
      if (req.method === 'POST' && req.url === '/organizations/oauth2/v2.0/token') {
        const p = new URLSearchParams(corps);
        const e = codes.get(p.get('code'));
        const ok = e && crypto.createHash('sha256').update(p.get('code_verifier') || '').digest('base64url') === e.challenge;
        if (!ok || p.get('client_secret') !== 'secret-test') { res.writeHead(400); return res.end('{"error":"invalid_grant"}'); }
        const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ id_token: `${b64({ alg: 'RS256' })}.${b64(e.claims)}.sig` }));
      }
      res.writeHead(404).end();
    });
  });
  return new Promise((r) => idp.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${idp.address().port}`)));
}

test.before(async () => {
  HOTE = await demarrerIdp();
  Object.assign(process.env, {
    DEMO: '1', AZURE_AUTHORITY_HOST: HOTE, AZURE_TENANT_ID: TENANT_DG, AZURE_TENANT_ID_AGORA: TENANT_AGORA,
    AZURE_CLIENT_ID: CLIENT, AZURE_CLIENT_SECRET: 'secret-test', APP_BASE_URL: 'http://localhost',
    ALLOWED_DOMAINS: 'cabinet-dg.fr, agoraexperts.com', ACCES_TOUS_CABINETS: 'Chef@AgoraExperts.com',
  });
  const app = require('../src/server');
  srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  BASE = `http://127.0.0.1:${srv.address().port}`;
});
test.after(() => { srv.close(); idp.close(); });

function navigateur() {
  const jar = {};
  return async (chemin) => {
    const r = await fetch(chemin.startsWith('http') ? chemin : BASE + chemin, {
      redirect: 'manual', headers: { Cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ') },
    });
    for (const c of r.headers.getSetCookie()) { const [kv] = c.split(';'); const [k, ...v] = kv.split('='); jar[k.trim()] = v.join('='); }
    return r;
  };
}

async function connexion(nav, tid, email) {
  const r1 = await nav('/auth/microsoft?next=/');
  const u = new URL(r1.headers.get('location'));
  assert.equal(u.pathname, '/organizations/oauth2/v2.0/authorize'); // multilocataire
  const code = crypto.randomBytes(8).toString('hex');
  codes.set(code, {
    challenge: u.searchParams.get('code_challenge'),
    claims: { iss: `${HOTE}/${tid}/v2.0`, aud: CLIENT, tid, nonce: u.searchParams.get('nonce'), exp: Math.floor(Date.now() / 1000) + 3600, name: email, preferred_username: email, oid: email },
  });
  return nav(`/auth/callback?code=${code}&state=${encodeURIComponent(u.searchParams.get('state'))}`);
}

test('compte Durand Godeau : les deux espaces', async () => {
  const nav = navigateur();
  assert.equal((await connexion(nav, TENANT_DG, 'florian@cabinet-dg.fr')).status, 302);
  const accueil = await (await nav('/')).text();
  assert.match(accueil, /href="\/durand-godeau"/);
  assert.match(accueil, /href="\/agora-experts"/);
  assert.equal((await nav('/471')).status, 200);
  assert.equal((await nav('/agora-experts/471')).status, 200);
});

test('compte Agora Experts : espace Agora seul, Durand Godeau refusé', async () => {
  const nav = navigateur();
  assert.equal((await connexion(nav, TENANT_AGORA, 'marie@agoraexperts.com')).status, 302);
  const accueil = await nav('/');
  assert.equal(accueil.status, 302);
  assert.equal(accueil.headers.get('location'), '/agora-experts'); // un seul espace : redirection directe
  const agora = await (await nav('/agora-experts')).text();
  assert.match(agora, /href="\/agora-experts\/471"/);
  assert.doesNotMatch(agora, /Tous les cabinets/);
  assert.equal((await nav('/agora-experts/tvs')).status, 200);
  for (const chemin of ['/durand-godeau', '/471', '/tvs', '/caisse', '/rimport', '/fec', '/caisse/api/societes']) {
    assert.equal((await nav(chemin)).status, 403, chemin);
  }
});

test('compte Agora Experts de la liste ACCES_TOUS_CABINETS : les deux espaces', async () => {
  const nav = navigateur();
  assert.equal((await connexion(nav, TENANT_AGORA, 'chef@agoraexperts.com')).status, 302);
  assert.equal((await nav('/')).status, 200);
  assert.equal((await nav('/471')).status, 200);
});

test('refus : autre annuaire Microsoft, ou émetteur qui ne correspond pas à l\'annuaire', async () => {
  assert.equal((await connexion(navigateur(), '99999999-9999-9999-9999-999999999999', 'x@agoraexperts.com')).status, 403);
  const nav = navigateur();
  const r1 = await nav('/auth/microsoft?next=/');
  const u = new URL(r1.headers.get('location'));
  const code = 'emetteur-faux';
  codes.set(code, { challenge: u.searchParams.get('code_challenge'), claims: { iss: `${HOTE}/${TENANT_DG}/v2.0`, aud: CLIENT, tid: TENANT_AGORA, nonce: u.searchParams.get('nonce'), exp: Math.floor(Date.now() / 1000) + 3600, preferred_username: 'y@agoraexperts.com' } });
  assert.equal((await nav(`/auth/callback?code=${code}&state=${encodeURIComponent(u.searchParams.get('state'))}`)).status, 403);
});

test('retour du lien de consentement administrateur : message de confirmation', async () => {
  const r = await navigateur()(`/auth/callback?admin_consent=True&tenant=${TENANT_AGORA}`);
  assert.equal(r.status, 200);
  assert.match(await r.text(), /Consentement administrateur enregistré/);
});
