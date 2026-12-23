'use strict';
// Lecteur .xls (Excel 97-2003, BIFF8) sans dépendance : fichier composé OLE2, puis enregistrements BIFF8.
// Seules les valeurs des cellules sont lues (textes, nombres, résultats de formules) ; ni styles ni formats.
// Interface proche de lib/xlsx.js : ouvrirClasseurXls(buffer) -> { feuilles: [noms], lireFeuille(nom) -> { lignes: [[...]] } }

const FIN_CHAINE = 0xfffffffe;
const LIBRE = 0xffffffff;

// ---------- Fichier composé OLE2 ----------
function lireOle(buf) {
  if (buf.length < 512 || buf.readUInt32LE(0) !== 0xe011cfd0 || buf.readUInt32LE(4) !== 0xe11ab1a1) {
    throw new Error("ce n'est pas un fichier Excel .xls (format 97-2003)");
  }
  const tailleSecteur = 1 << buf.readUInt16LE(0x1e);
  const tailleMini = 1 << buf.readUInt16LE(0x20);
  const debutRepertoire = buf.readUInt32LE(0x30);
  const seuilMini = buf.readUInt32LE(0x38);
  const debutMiniFat = buf.readUInt32LE(0x3c);
  let secteurDifat = buf.readUInt32LE(0x44);
  const nbDifat = buf.readUInt32LE(0x48);
  const secteur = (n) => {
    const o = (n + 1) * tailleSecteur;
    if (o + tailleSecteur > buf.length) throw new Error('fichier .xls tronqué');
    return buf.subarray(o, o + tailleSecteur);
  };

  // Table d'allocation (FAT) : 109 premiers secteurs dans l'en-tête, la suite dans les secteurs DIFAT
  const secteursFat = [];
  for (let i = 0; i < 109; i++) { const s = buf.readUInt32LE(0x4c + i * 4); if (s !== LIBRE) secteursFat.push(s); }
  for (let k = 0; k < nbDifat && secteurDifat !== FIN_CHAINE && secteurDifat !== LIBRE; k++) {
    const d = secteur(secteurDifat);
    const n = tailleSecteur / 4 - 1;
    for (let i = 0; i < n; i++) { const s = d.readUInt32LE(i * 4); if (s !== LIBRE) secteursFat.push(s); }
    secteurDifat = d.readUInt32LE(n * 4);
  }
  const fat = [];
  for (const s of secteursFat) { const d = secteur(s); for (let i = 0; i < tailleSecteur / 4; i++) fat.push(d.readUInt32LE(i * 4)); }

  const chaine = (debut, table) => {
    const res = [];
    const vus = new Set();
    for (let s = debut; s !== FIN_CHAINE && s !== LIBRE && s < table.length; s = table[s]) {
      if (vus.has(s)) throw new Error('fichier .xls corrompu (chaîne de secteurs en boucle)');
      vus.add(s); res.push(s);
    }
    return res;
  };
  const lireFlux = (debut, taille) => Buffer.concat(chaine(debut, fat).map(secteur)).subarray(0, taille);

  // Répertoire
  const rep = lireFlux(debutRepertoire, Infinity);
  const entrees = [];
  for (let o = 0; o + 128 <= rep.length; o += 128) {
    const lg = rep.readUInt16LE(o + 0x40);
    const type = rep[o + 0x42];
    if (!type) continue;
    entrees.push({
      nom: rep.subarray(o, o + Math.max(0, lg - 2)).toString('utf16le'),
      type, debut: rep.readUInt32LE(o + 0x74), taille: rep.readUInt32LE(o + 0x78),
    });
  }
  const racine = entrees.find((e) => e.type === 5);
  const flux = entrees.find((e) => e.type === 2 && /^(workbook|book)$/i.test(e.nom));
  if (!flux) throw new Error('flux « Workbook » introuvable dans le fichier .xls');

  if (flux.taille >= seuilMini || !racine) return lireFlux(flux.debut, flux.taille);
  // Petit flux : stocké dans le mini-flux de la racine
  const miniFlux = lireFlux(racine.debut, racine.taille);
  const miniFat = [];
  for (const s of chaine(debutMiniFat, fat)) { const d = secteur(s); for (let i = 0; i < tailleSecteur / 4; i++) miniFat.push(d.readUInt32LE(i * 4)); }
  return Buffer.concat(chaine(flux.debut, miniFat).map((s) => miniFlux.subarray(s * tailleMini, (s + 1) * tailleMini))).subarray(0, flux.taille);
}

// ---------- BIFF8 ----------
function enregistrements(wb, debut = 0) {
  const res = [];
  for (let o = debut; o + 4 <= wb.length;) {
    const type = wb.readUInt16LE(o), lg = wb.readUInt16LE(o + 2);
    res.push({ type, pos: o, donnees: wb.subarray(o + 4, o + 4 + lg) });
    o += 4 + lg;
    if (type === 0x000a && debut) break; // EOF de la feuille
  }
  return res;
}

// Valeur RK (nombre compressé)
function rk(v) {
  let n;
  if (v & 0x02) n = v >> 2;
  else { const b = Buffer.alloc(8); b.writeUInt32LE((v & 0xfffffffc) >>> 0, 4); n = b.readDoubleLE(0); }
  return v & 0x01 ? n / 100 : n;
}

// Chaîne Unicode BIFF8 (cch sur 1 ou 2 octets) -> { texte, fin }
function chaineUnicode(d, o, cch16 = true) {
  const cch = cch16 ? d.readUInt16LE(o) : d[o];
  o += cch16 ? 2 : 1;
  const opt = d[o++];
  let runs = 0, ext = 0;
  if (opt & 0x08) { runs = d.readUInt16LE(o); o += 2; }
  if (opt & 0x04) { ext = d.readUInt32LE(o); o += 4; }
  const lg = opt & 0x01 ? cch * 2 : cch;
  const texte = opt & 0x01 ? d.subarray(o, o + lg).toString('utf16le') : d.subarray(o, o + lg).toString('latin1');
  return { texte, fin: o + lg + runs * 4 + ext };
}

// Table des chaînes partagées (SST + CONTINUE) : une chaîne peut être coupée entre deux enregistrements ;
// la suite commence alors par un octet d'options (compression).
function lireSst(morceaux) {
  const d = Buffer.concat(morceaux);
  const bornes = [];
  let cumul = 0;
  for (const m of morceaux) { cumul += m.length; bornes.push(cumul); }
  const prochaineBorne = (p) => bornes.find((b) => b > p) ?? d.length;
  const nb = d.readUInt32LE(4);
  const chaines = [];
  let p = 8;
  for (let i = 0; i < nb && p < d.length; i++) {
    const cch = d.readUInt16LE(p); p += 2;
    let opt = d[p++];
    let runs = 0, ext = 0;
    if (opt & 0x08) { runs = d.readUInt16LE(p); p += 2; }
    if (opt & 0x04) { ext = d.readUInt32LE(p); p += 4; }
    let reste = cch, texte = '';
    while (reste > 0) {
      const dispo = prochaineBorne(p) - p;
      const large = opt & 0x01;
      const n = Math.min(reste, large ? Math.floor(dispo / 2) : dispo);
      texte += large ? d.subarray(p, p + n * 2).toString('utf16le') : d.subarray(p, p + n).toString('latin1');
      p += large ? n * 2 : n;
      reste -= n;
      if (reste > 0) opt = d[p++]; // début d'un CONTINUE : nouvel octet d'options
    }
    p += runs * 4 + ext;
    chaines.push(texte);
  }
  return chaines;
}

function ouvrirClasseurXls(buffer) {
  const wb = lireOle(buffer);
  const globaux = enregistrements(wb);
  const bof = globaux[0];
  if (!bof || bof.type !== 0x0809 || bof.donnees.readUInt16LE(0) !== 0x0600) {
    throw new Error('version de fichier .xls non prise en charge (Excel 97-2003 / BIFF8 attendu)');
  }
  const feuilles = [];
  let sst = [];
  for (let i = 0; i < globaux.length; i++) {
    const r = globaux[i];
    if (r.type === 0x0085) {
      const pos = r.donnees.readUInt32LE(0);
      const typeFeuille = r.donnees[5];
      const { texte } = chaineUnicode(r.donnees, 6, false);
      if (typeFeuille === 0) feuilles.push({ nom: texte, pos });
    } else if (r.type === 0x00fc) {
      const morceaux = [r.donnees];
      for (let j = i + 1; j < globaux.length && globaux[j].type === 0x003c; j++) morceaux.push(globaux[j].donnees);
      sst = lireSst(morceaux);
    } else if (r.type === 0x000a) break; // fin des données globales
  }

  function lireFeuille(nom) {
    const f = feuilles.find((x) => x.nom === nom) || feuilles[0];
    if (!f) throw new Error('aucune feuille dans le classeur');
    const lignes = [];
    const erreurs = [];                    // cellules en erreur (#REF!, #DIV/0!…) : [ligne, colonne], valeur rendue vide
    const poser = (l, c, v) => { (lignes[l] = lignes[l] || [])[c] = v; };
    let formuleChaine = null;
    for (const r of enregistrements(wb, f.pos)) {
      const d = r.donnees;
      switch (r.type) {
        case 0x00fd: poser(d.readUInt16LE(0), d.readUInt16LE(2), sst[d.readUInt32LE(6)] ?? ''); break; // LABELSST
        case 0x0204: poser(d.readUInt16LE(0), d.readUInt16LE(2), chaineUnicode(d, 6).texte); break;     // LABEL
        case 0x0203: poser(d.readUInt16LE(0), d.readUInt16LE(2), d.readDoubleLE(6)); break;             // NUMBER
        case 0x027e: poser(d.readUInt16LE(0), d.readUInt16LE(2), rk(d.readInt32LE(6))); break;          // RK
        case 0x00bd: {                                                                                  // MULRK
          const l = d.readUInt16LE(0), c0 = d.readUInt16LE(2), n = (d.length - 6) / 6;
          for (let k = 0; k < n; k++) poser(l, c0 + k, rk(d.readInt32LE(4 + k * 6 + 2)));
          break;
        }
        case 0x0006: {                                                                                  // FORMULA
          const l = d.readUInt16LE(0), c = d.readUInt16LE(2);
          if (d.readUInt16LE(12) === 0xffff) {
            if (d[6] === 0) formuleChaine = { l, c };           // texte : dans l'enregistrement STRING suivant
            else if (d[6] === 1) poser(l, c, Boolean(d[8]));
            else { poser(l, c, ''); if (d[6] === 2) erreurs.push([l, c]); }
          } else poser(l, c, d.readDoubleLE(6));
          break;
        }
        case 0x0205: if (d[7] === 1) erreurs.push([d.readUInt16LE(0), d.readUInt16LE(2)]); break;       // BOOLERR
        case 0x0207:                                                                                    // STRING
          if (formuleChaine) { poser(formuleChaine.l, formuleChaine.c, chaineUnicode(d, 0).texte); formuleChaine = null; }
          break;
        default:
      }
    }
    for (let l = 0; l < lignes.length; l++) if (!lignes[l]) lignes[l] = [];
    return { nom: f.nom, lignes, erreurs };
  }

  return { feuilles: feuilles.map((f) => f.nom), lireFeuille };
}

module.exports = { ouvrirClasseurXls, rk };
