'use strict';
// Analyse du FEC — dépôt du fichier, analyse, affichage par famille de contrôles, export Excel et rapport PDF.
// Le fichier reste dans l'onglet (variable) ; il est renvoyé au serveur pour l'Excel, jamais stocké.
(() => {
  const $ = id => document.getElementById(id);
  const etat = { fichier: null, rapport: null };
  const BASE = window.FEC_BASE || '/fec';

  const euros = c => (c / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
  const dateFr = d => (d ? d.split('-').reverse().join('/') : '');
  const nombre = n => Number(n).toLocaleString('fr-FR');
  const echapper = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function message(type, html) {
    const el = $('etat');
    el.className = `etat ${type}`;
    el.innerHTML = html;
    el.hidden = !html;
  }

  function parametres() {
    const p = new URLSearchParams();
    for (const k of ['seuilImmo', 'delaiLettrage', 'seuilSolde']) if ($(k).value !== '') p.set(k, $(k).value);
    return p.toString();
  }

  async function envoyer(chemin) {
    const rep = await fetch(`${BASE}${chemin}?${parametres()}`, {
      method: 'POST', body: etat.fichier, credentials: 'same-origin',
      headers: {
        'X-CSRF': window.FEC_CSRF || '',
        'X-Nom-Fichier': encodeURIComponent(etat.fichier.name || ''),
        'X-Dossier': encodeURIComponent($('dossier').value.trim()),
      },
    });
    if (!rep.ok) {
      let json = null;
      try { json = await rep.json(); } catch { /* vide */ }
      throw new Error(json?.erreur || `Erreur ${rep.status} : la requête a été refusée par le serveur avant d'atteindre l'outil`);
    }
    return rep;
  }

  // ---------- Fichier ----------
  function choisirFichier(f) {
    if (!f) return;
    etat.fichier = f;
    etat.rapport = null;
    $('nom-fichier').textContent = `${f.name} (${(f.size / 1024 / 1024).toFixed(1).replace('.', ',')} Mo)`;
    $('resultat').hidden = true;
    $('btn-excel').disabled = true;
    $('btn-pdf').disabled = true;
    message('', '');
    $('btn-analyser').disabled = false;
  }
  $('fichier').addEventListener('change', e => choisirFichier(e.target.files[0]));
  const depot = $('depot');
  ['dragenter', 'dragover'].forEach(t => depot.addEventListener(t, e => { e.preventDefault(); depot.classList.add('survol'); }));
  ['dragleave', 'drop'].forEach(t => depot.addEventListener(t, e => { e.preventDefault(); depot.classList.remove('survol'); }));
  depot.addEventListener('drop', e => choisirFichier(e.dataTransfer.files[0]));
  // Un réglage modifié : l'analyse affichée n'est plus à jour
  ['seuilImmo', 'delaiLettrage', 'seuilSolde'].forEach(k => $(k).addEventListener('change', () => {
    if (etat.rapport) message('info', 'Réglage modifié : relancez l’analyse (l’Excel reprend toujours les réglages affichés).');
  }));

  // ---------- Analyse ----------
  $('btn-analyser').addEventListener('click', async () => {
    if (!etat.fichier) return;
    $('btn-analyser').disabled = true;
    $('btn-analyser').textContent = 'Analyse en cours…';
    message('', '');
    try {
      etat.rapport = await (await envoyer('/api/analyser')).json();
      afficher();
      $('btn-excel').disabled = false;
      $('btn-pdf').disabled = false;
    } catch (e) {
      $('resultat').hidden = true;
      message('ko', echapper(e.message));
    } finally {
      $('btn-analyser').disabled = false;
      $('btn-analyser').textContent = 'Analyser';
    }
  });

  // Téléchargement d'un fichier produit par le serveur (Excel ou PDF), nommé avec le dossier s'il est saisi
  async function telecharger(bouton, chemin, ext, libelle) {
    $(bouton).disabled = true;
    $(bouton).textContent = 'Préparation…';
    try {
      const rep = await envoyer(chemin);
      const blob = await rep.blob();
      const nom = (/filename="([^"]+)"/.exec(rep.headers.get('Content-Disposition') || '') || [])[1] || `Analyse FEC.${ext}`;
      const dossier = $('dossier').value.trim().replace(/[\\/:*?"<>|]/g, ' ');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = dossier ? `${nom.slice(0, -(ext.length + 1))} ${dossier}.${ext}` : nom;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    } catch (e) {
      message('ko', echapper(e.message));
    } finally {
      $(bouton).disabled = false;
      $(bouton).textContent = libelle;
    }
  }
  $('btn-excel').addEventListener('click', () => telecharger('btn-excel', '/api/excel', 'xlsx', 'Télécharger l’Excel'));
  $('btn-pdf').addEventListener('click', () => telecharger('btn-pdf', '/api/pdf', 'pdf', 'Rapport PDF'));

  $('anomalies-seules').addEventListener('change', () => etat.rapport && afficher());

  // ---------- Affichage ----------
  function cellule(l, [cle, , type]) {
    const v = l[cle];
    if (type === 'euros') return `<td class="n${v < 0 ? ' neg' : ''}">${typeof v === 'number' ? euros(v) : ''}</td>`;
    if (type === 'date') return `<td class="n">${dateFr(v)}</td>`;
    if (type === 'nombre') return `<td class="n">${v ?? ''}</td>`;
    return `<td${cle === 'motif' ? ' class="motif"' : ''}>${echapper(v)}</td>`;
  }

  function afficher() {
    const r = etat.rapport, s = r.synthese;
    const seules = $('anomalies-seules').checked;
    $('alertes').innerHTML = s.alertes.map(a => `<div class="etat info">${echapper(a)}</div>`).join('');
    $('chiffres').innerHTML = [
      ['', `${dateFr(s.debut)} – ${dateFr(s.fin)}`, 'Période'],
      ['', nombre(s.ecritures), `écritures (${nombre(s.lignes)} lignes)`],
      ['', s.journaux.map(j => j.code).join(' · '), 'Journaux'],
      [s.anomalies ? 'ko' : 'vert', nombre(s.anomalies), 'anomalie(s)'],
      ['', nombre(s.aVerifier), 'point(s) à vérifier'],
    ].map(([c, v, t]) => `<div class="chiffre ${c}"><b>${echapper(v)}</b><span>${echapper(t)}</span></div>`).join('');

    let html = '';
    for (const [famille, titre] of Object.entries(r.familles)) {
      html += `<h3>${echapper(titre)}</h3>`;
      for (const c of r.controles.filter(x => x.famille === famille)) {
        const lignes = seules ? c.lignes.filter(l => l.gravite === 'anomalie') : c.lignes;
        const nbA = c.lignes.filter(l => l.gravite === 'anomalie').length;
        const nbV = c.lignes.length - nbA;
        const badges = c.info ? '<span class="badge av">non contrôlé</span>'
          : !c.total ? '<span class="badge ok">RAS</span>'
            : `${nbA ? `<span class="badge ko">${nbA} anomalie${nbA > 1 ? 's' : ''}</span>` : ''}${nbV ? ` <span class="badge av">${nbV} à vérifier</span>` : ''}`;
        const tronque = c.total > c.lignes.length ? `<p><b>${c.lignes.length} premières lignes sur ${nombre(c.total)}</b> : la liste complète est dans l'Excel.</p>` : '';
        const tableau = lignes.length
          ? `<div class="table-defile"><table><thead><tr><th>Gravité</th>${c.colonnes.map(([, t, type]) => `<th${['euros', 'date', 'nombre'].includes(type) ? ' class="n"' : ''}>${echapper(t)}</th>`).join('')}</tr></thead>
             <tbody>${lignes.map(l => `<tr class="${l.gravite === 'anomalie' ? 'anomalie' : ''}"><td>${echapper(l.gravite)}</td>${c.colonnes.map(col => cellule(l, col)).join('')}</tr>`).join('')}</tbody></table></div>`
          : '';
        html += `<details class="controle"${c.total && nbA ? ' open' : ''}>
          <summary><span class="titre-ctl">${echapper(c.titre)}</span>${badges}</summary>
          <div class="corps"><p>${echapper(c.info || c.explication)}</p>${tronque}${tableau || (c.info ? '' : c.total ? '<p>Aucune anomalie (points à vérifier masqués).</p>' : '<p>Rien à signaler.</p>')}</div></details>`;
      }
    }
    $('familles').innerHTML = html;
    $('resultat').hidden = false;
  }
})();
