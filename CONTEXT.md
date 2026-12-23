# Contexte du projet – Assistant 471 (Cabinet DG)

> Ce fichier résume le projet pour toute personne (ou assistant IA) qui reprend le travail.
> Il est à tenir à jour à chaque évolution importante.

## 1. Objectif

Le Cabinet DG est un cabinet d'expertise comptable qui tient les dossiers de ses clients dans **Pennylane**.
Les opérations bancaires sans justificatif sont passées sur les comptes d'attente **4716** et **4717**, avec des sous-comptes possibles (47160000, 47160001, 47170000…).

L'**Assistant 471** est un site web interne qui, pour un dossier client :

1. lit dans Pennylane les lignes **non lettrées** des comptes 4716* et 4717* ;
2. les présente au client en **Dépenses / Recettes**, sans vocabulaire comptable (pas de débit ni de crédit) ;
3. génère **deux Excel** à compléter par le client, l'un pour les Dépenses et l'autre pour les Recettes ;
4. prépare un **brouillon de mail .eml en HTML**, avec les deux Excel en pièces jointes, que le collaborateur ouvre dans Outlook, signe et envoie.

Depuis la V5, le site est un **portail multi-outils**, « Mes outils de gestion ».

- Il reprend la charte de l'espace « Pôle social » réalisé par une collaboratrice : logos Durand Godeau / Agora Experts / Cohortis Alliance, vert `#6ebc5a` / `#345829`, polices Sora et DM Sans, accueil en « livret » avec tuiles.
- Briques en service : **Assistant 471** (`/471`), **TVS 2026** (`/tvs`), **Import caisse** (`/caisse`, ex-Pennylane DG) et **Rimport** (`/rimport`, reprise d'écritures Ciel / Sage) et **Analyse du FEC** (`/fec`). D'autres suivront.
- Toutes les briques partagent la connexion Microsoft 365, le journal d'activité et l'habillage.
- **Depuis le 21/12/2026 (V9.4), l'accueil présente une tuile par cabinet** (`src/espaces.js`) : **Durand Godeau & Associés** (`/durand-godeau`, toutes les briques actuelles) et **Agora Experts** (`/agora-experts`) : depuis le 23/12/2026, **Assistant 471** (`/agora-experts/471`), **TVS 2026** (`/agora-experts/tvs`) et **Import caisse** (`/agora-experts/caisse`, il ne liste que les fiches société marquées `"cabinet": "agora"` : **STYL'MOD** depuis la V9.11 ; les fiches sans rubrique restent chez Durand Godeau). Une brique présente dans plusieurs espaces porte `cabinets: ['dg', 'agora']` : adresse d'origine chez Durand Godeau, adresse préfixée par l'espace ailleurs, une instance par cabinet (fil d'Ariane, logo et titre d'onglet du cabinet). Chaque brique porte `cabinet: 'dg'` ou `'agora'` dans `src/modules/index.js`. Les adresses des briques ne changent pas (`/471`, `/tvs`…) ; le fil d'Ariane devient « Mes outils › Durand Godeau › Assistant 471 ».

## 2. Règles métier (Assistant 471)

| Règle | Détail |
|---|---|
| Comptes lus | tous les comptes dont le numéro commence par `4716` ou `4717` (filtre `start_with`) |
| Lignes retenues | seulement les lignes **non lettrées**. Une ligne est lettrée si `lettered_ledger_entry_lines.ids` contient un autre id que le sien |
| Dépense / Recette | selon le **sens de l'opération**, pas selon le compte : débit du 471 = **Dépense** (argent sorti de la banque), crédit = **Recette** (argent reçu). Un crédit sur un 4716 va donc en Recettes |
| Consolidation | tous les sous-comptes 4716* et 4717* sont regroupés dans le tableau Dépenses et le tableau Recettes |
| Libellé | souvent vide sur la ligne 471. Il est complété dans cet ordre : libellé de l'écriture (`ledger_entries.label`), puis libellé d'une autre ligne de la même écriture (en général la 512) |
| Seuil | variable `SEUIL` en euros : les montants inférieurs sont ignorés (0 par défaut) |
| Période | **par défaut, le premier exercice ouvert après le dernier exercice clôturé** (`GET /v2/fiscal_years` ; ex. 2024 clôturé, 2025 et 2026 ouverts → 2025 ; sans aucune clôture : le plus ancien ouvert ; mis en cache 10 min). Modifiable avec les champs Du / Au ; dates vides = toutes les opérations en attente. Sans la permission `fiscal_years:readonly` ou sans exercice ouvert : toutes les opérations, avec un message sur la page |
| Montants | traités en **centimes entiers** pour éviter les erreurs d'arrondi |
| Paiements fournisseurs sans facture (V9.2) | lignes des comptes **401*** non lettrées dont l'écriture mouvemente un compte de **banque 51*** (règlement sans facture d'achat rapprochée). Débit = paiement, crédit = remboursement reçu (montant négatif). Regroupées **par fournisseur** (libellé du compte 401). Lecture : comptes 401 et 51 (`ledger_accounts`), lignes 401 de la période, puis lignes des écritures concernées (filtre `ledger_entry_id`, repli écriture par écriture si refusé). Aucune permission supplémentaire sur le jeton. Le seuil `SEUIL` s'applique aussi |
| 3e Excel | « Paiements fournisseurs sans facture » : **un seul fichier**, une partie par fournisseur (en-tête, paiements, sous-total), total général, onglet Récapitulatif (fournisseur, compte, nombre, montant) et onglet Comment remplir ; colonnes jaunes Nature de l'achat / Facture jointe ? / Commentaire. Joint au .eml, avec un 3e tableau dans le mail et une phrase dédiée dans les textes avant / après |

## 2 bis. Brique TVS 2026 (`/tvs`)

Cette brique vérifie le montant des taxes sur l'affectation des véhicules de tourisme dû pour **2026**, c'est-à-dire la taxe CO₂ et la taxe polluants, puis le compare au montant déclaré par le client (3310-A-SD / 3517).
La référence complète est **`docs/TVS_2026_contexte.md`** : barèmes, algorithme, cas de test et hors champ.

**Fonctionnement**

- **Calcul** : il est fait **dans le navigateur** par `public/tvs/calcul.js`. C'est exactement le même fichier qui est testé côté serveur dans `test/tvs.test.js`, avec les 8 cas de référence du contexte.
- **Données** : aucune donnée de parc n'est envoyée ni stockée sur le serveur.
  - Le parc est enregistré et rouvert en **fichier JSON**, au format du contexte §8, avec un champ `client` en plus.
  - Il s'exporte en **CSV** (séparateur `;`, UTF-8 avec BOM).
  - Un **brouillon** est gardé automatiquement dans le navigateur du poste (localStorage).
- **Journal** : le serveur ne reçoit qu'une trace d'activité (consultation, export_csv, enregistrer_json, ouvrir_json), avec le nom du client saisi et le nombre de véhicules.

**Saisie**

- Par véhicule : immatriculation, 1re immatriculation, énergie, barème (automatique ou forcé), CO₂ ou CV, norme Euro, périodes d'affectation, exonérations et montant déclaré.
- Pour tout le parc : le nom du client. **Tarif polluants** (depuis le 21/12/2026, plus d'option) : **tarif 2025 du 01/01 au 28/02, tarif 2026 du 01/03 au 31/12**, au prorata des jours d'affectation (un seul arrondi) ; la taxe CO₂ reste au barème 2026 toute l'année.

**Affichage**

- Par véhicule : le total dû, le détail par tranche, le prorata et l'arrondi, le statut **Conforme / Écart** (tolérance de 1 €) et les alertes (jours avant immatriculation, CO₂ ou CV manquant).
- Le détail de la taxe polluants : jours du 01/01 au 28/02 au tarif 2025, jours du 01/03 au 31/12 au tarif 2026.
- Un récapitulatif du parc. L'écart du parc n'est calculé que sur les véhicules qui ont un montant déclaré.

**Mise à jour annuelle** (TVS 2027…) : dupliquer la brique, puis adapter `BAREMES`, `POLLUANTS`, `ANNEE` et `NB_JOURS` dans `calcul.js`, ainsi que les cas de test.

## 2 ter. Brique Import caisse (`/caisse`)

C'est l'ancien site **Pennylane DG** (pennylane-dg.onrender.com), intégré au portail le 26/11/2026.
Il transforme les fichiers de ventes des clients (caisses Jalia, exports d'écritures, tableau Excel SOLAU, factures HHM) en écritures, puis les crée dans leur dossier Pennylane.
La référence métier complète est **`docs/Pennylane_DG_contexte.md`** : sociétés, comptes, règles des écarts 658 / 758 / 471, doublons et liste « À faire ».

**Le code**

- Le code métier est **repris sans modification** dans `src/modules/caisse/` (`importeurs/`, `lib/`, `societes/`, `outils/`, `test/`). Ses 62 tests tournent avec `npm test`, dont 4 tests sur vrais fichiers, à activer par variables d'environnement.
- `src/modules/caisse/routeur.js` remplace l'ancien `server.js`. Il garde les mêmes API (`/caisse/api/societes`, `connexion`, `analyser`, `envoyer`) et les mêmes garde-fous :
  - fichiers de 10 Mo maximum ;
  - 200 requêtes par tranche de 10 minutes et par IP ;
  - nouvelle analyse au moment de l'envoi, et envoi des seules pièces « prêtes » ;
  - arrêt sur erreur 401 ou 403.

**Ce qui s'ajoute avec le portail**

- La **connexion Microsoft 365 est obligatoire**. Une session expirée renvoie un 401 en JSON.
- Un **jeton anti-CSRF** (en-tête `X-CSRF`) est exigé sur toutes les requêtes POST.
- Le **journal** note, au nom de la personne : `connexion_pennylane` (avec le dossier ouvert), `analyse` (nombre de pièces prêtes, bloquées, déjà envoyées) et `envoi_pennylane` (pièces créées et montant).

**Clé API Pennylane**

- Pour **envoyer**, la clé du dossier doit avoir **Écritures comptables en lecture et écriture** (`ledger_entries:all`) ; en lecture seule, l'analyse passe mais l'envoi est refusé (403, message « clé en lecture seule », cas SOLAU du 21/12/2026). Journaux et Comptes en lecture suffisent (Comptes en écriture pour la création de comptes du Rimport).

- Il y a toujours **une clé par société**. Elle est collée dans la page et vidée au changement de société.
- Elle n'est jamais stockée ni journalisée : les tests le vérifient.
- La fiche société peut porter `pennylaneCompanyId` si l'on passe un jour à un jeton cabinet, mais ce passage n'a pas été décidé.

**Bascule depuis l'ancien site** : faire un premier envoi réel d'une journée depuis `/caisse`, puis suspendre le service `pennylane-dg` sur Render et archiver son dépôt GitHub.

## 2 quater. Brique Rimport (`/rimport`)

Cette brique **reprend dans Pennylane les écritures** exportées du logiciel du client (**Ciel, Sage**…), avec la **même interface que l'Import caisse** :

1. choisir le **client** dans la liste déroulante et coller **sa clé API Pennylane** (jamais enregistrée) ;
2. déposer l'export, puis cliquer sur Analyser ;
3. contrôler les totaux et les statuts ;
4. cocher les écritures, Envoyer, puis confirmer.

**Différences avec l'Import caisse**

- Les écritures sont reprises **telles quelles**, sans regroupement par jour. Elles sont réparties sur **plusieurs journaux**, selon la correspondance de la fiche client (exemple : `VT` → `VE`).
- Les **doublons** sont repérés par **n° de pièce + date** dans le journal Pennylane, et non par libellé, qui se répète trop souvent en reprise.
- Les fichiers peuvent faire jusqu'à **20 Mo**.
- **Contrôle du chiffre d'affaires**, comme dans l'Import caisse : la synthèse affiche le **CA HT** (comptes 7), la **TVA collectée** (comptes 4457) et le **total TTC** importés, nets des avoirs, calculés sur les comptes Pennylane après correspondance. Ces montants sont à rapprocher du journal des ventes du logiciel du client.

**Formats lus** (`src/modules/rimport/importeur.js`)

- `fec` : le **Fichier des Écritures Comptables**, au format légal, produit par Ciel comme par Sage.
  - Les colonnes sont reconnues automatiquement, avec les dates `AAAAMMJJ`.
  - Une écriture = un `EcritureNum`, et le n° de pièce Pennylane vaut `{journal}{EcritureNum}` (modifiable).
- `colonnes` : tout autre export texte (CSV / TXT). La fiche décrit le séparateur, l'encodage, les colonnes (nom d'en-tête ou position), le format de date, débit/crédit ou montant + sens, et le regroupement (par pièce, par pièce + date ou par n° d'écriture).
- **Rien n'est deviné**. Une écriture est bloquée, avec la raison affichée, dans chacun de ces cas :
  - colonne introuvable ;
  - date ou montant illisible ;
  - journal sans correspondance ;
  - compte absent de Pennylane ;
  - écriture déséquilibrée.
- Les montants négatifs passent de l'autre côté, et les lignes à zéro sont ignorées (leur nombre est affiché).

**Comptes** : on peut utiliser le compte général, ou le compte tiers quand il existe (`comptesTiers: "auxiliaire"`). La fiche peut aussi donner des correspondances exactes ou par préfixe. La recherche dans Pennylane est celle de l'Import caisse : forçage `comptesForces`, puis numéro exact, puis numéro sans les zéros de fin.

**Clients paramétrés**

| Client | Fiche | Fichier attendu | Journal | Correspondances | Validé sur |
|---|---|---|---|---|---|
| TECHNICAR 49 | `technicar-49.json` | export « Rimport » `.txt` à sections (`##Section Mvt`, `Tiers`, `Jnl`), tabulé, Windows-1252 ; seule la section **Mvt** est lue | VT → VT | 44571300 → **44571009** ; 70230000 et 706100 → **7061** ; comptes clients 411xxx repris tels quels (ils doivent exister dans Pennylane) | exemple fictif + extrait du fichier de nov. 2026 (lecture, sans envoi) |
| BENEDICTE ARNAUD | `benedicte-arnaud.json` | même export « Rimport » Ciel, 4 journaux : HA, B2 (banque), VT, OD ; oct. 2025 à sept. 2026 | HA, B2, VT, OD → **même code, à confirmer** | comptes repris tels quels ; 401 et 411 absents créés à l'envoi ; pièce = n° de facture en VT, sinon journal + n° d'écriture Ciel (HA75108) ; libellé = nom du tiers en HA et B2 (le fichier n'a qu'une référence), libellé du fichier en VT et OD | exemple fictif (lecture, sans envoi) |

**Création des comptes absents** (option `creationComptes` de la fiche, activée pour TECHNICAR 49 sur les comptes `411`) :

- À l'analyse, un compte client absent de Pennylane **ne bloque pas** l'écriture. La page liste « N compte(s) absent(s) seront créés à l'envoi », avec numéro, nom et nombre d'écritures.
- Le nom vient de la section **Tiers** du fichier (colonne 5, sinon 2), à défaut du libellé du compte ou de l'écriture. Il est mis en majuscules, comme « 411LITOU – LITOU JEAN PAUL ».
- À l'envoi, après confirmation (la boîte de confirmation cite les comptes), l'outil crée **seulement les comptes des écritures cochées** (`POST /ledger_accounts`). Pour un 411, Pennylane crée aussi la fiche client. L'outil relit ensuite le plan comptable et envoie les écritures.
- Si la clé n'a pas le **droit d'écriture sur les comptes** (`ledger_accounts`), rien n'est créé, les écritures concernées ne partent pas et la raison est affichée.
- Seuls les préfixes listés dans la fiche sont créés (411 pour TECHNICAR 49, 401 et 411 pour BENEDICTE ARNAUD). Un compte d'un autre préfixe (7061, 44571009…) ou ambigu bloque toujours.
- Pennylane refuse un numéro finissant par 0 : le compte est créé **sans ses zéros de fin** (4111410 → 411141, équivalent), puis retrouvé par la règle des zéros de fin. Un numéro « standard » réservé par Pennylane (ex. 4110625) ne peut pas être créé : il se met dans la **table de correspondance** de la fiche (`comptes`, compte du fichier → compte Pennylane) ; une valeur vide bloque l'écriture (« compte de remplacement à renseigner »).
- Le journal compte les comptes créés (`comptes_crees`) sans citer les noms de clients.

Pour TECHNICAR 49, une écriture correspond à un n° d'écriture (1re colonne). Elle porte le n° de facture (`F14487`) et le nom du client comme libellé, sur chaque ligne, comme dans l'écriture Pennylane d'exemple F14225.

**Ajouter un client** : **à partir d'un exemple de son export** (une période complète) et de la liste des journaux de son dossier Pennylane.

1. Copier `src/modules/rimport/clients/_modele.json` en `<id>.json` et remplir les rubriques (chaque rubrique est expliquée dans le modèle) : format, colonnes, `journaux`, correspondances de comptes, `nomPennylane`.
2. Lancer `npm test`, faire une analyse **sans clé**, puis une analyse **avec la clé** et vérifier les totaux du rapprochement.
3. Faire un premier envoi d'**une seule écriture** et la vérifier dans Pennylane.

Avec Claude : joindre ce fichier, le .zip du dépôt et l'export du client. Claude écrit la fiche et un test de référence.

**Code**

- `src/modules/rimport/` :
  - `routeur.js` (dérivé de celui de l'Import caisse) ;
  - `importeur.js` ;
  - `preparer.js` (contrôle Pennylane multi-journaux) ;
  - `clients/` (fiches) ;
  - `test/`.
- Page : `views/rimport/index.ejs` et `public/rimport/app.js`, dérivés de l'Import caisse.
- Le client API Pennylane, la correspondance des comptes et l'envoi sont **réutilisés** de `src/modules/caisse/lib/`.
- Journal d'activité : `connexion_pennylane`, `analyse` et `envoi_pennylane`, avec `outil: "rimport"` et `client`.

## 2 quinquies. Brique Analyse du FEC (`/fec`)

Créée le 11/12/2026. On dépose le FEC d'un client (Pennylane, Ciel, Sage, Quadra…) et l'outil sort une analyse à l'écran et en Excel. **Aucune connexion à Pennylane, aucune clé** : tout se fait sur le fichier, rien n'est écrit nulle part.

- Lecture (`src/modules/fec/lecture.js`) : en-têtes officiels du FEC, séparateur et encodage détectés, Débit / Crédit ou Montant + Sens, dates AAAAMMJJ ou JJ/MM/AAAA. Journal d'à-nouveaux (AN, RAN, libellé « nouveaux ») : compté dans les soldes, exclu des contrôles d'opérations. Alerte si des écritures sont déséquilibrées.
- Contrôles (`controles.js`), 3 familles choisies par le cabinet. Chaque ligne a une gravité : « anomalie » (à corriger) ou « à vérifier » (peut être normal).
  - **Classement des comptes** : soldes anormaux (fournisseur débiteur, client créditeur, tiers par tiers ; banque ou caisse créditrice ; 455 débiteur ; TVA dans le mauvais sens ; emprunt, capital, immobilisation, amortissement dans le mauvais sens ; charge créditrice, produit débiteur) ; libellés qui ne correspondent pas au compte (dictionnaire de mots : loyer → 613, assurance → 616, honoraires → 622, amende → 6712, dividendes, dépôt de garantie, échéance d'emprunt…).
  - **Immobilisations** : dépenses de classe 6 ≥ seuil (500 € HT par défaut) avec un libellé de bien durable (ordinateur, véhicule, travaux…, sauf entretien / location / pénalités) ou en 6063 / 6064 / 6068 / 615 ; dotations 6811 absentes alors qu'il y a des immobilisations amortissables ; amortissements supérieurs à la valeur brute ; acquisitions et sorties de l'exercice, 775 sans sortie du bien, sortie sans 675 / 775.
  - **TVA et tiers** : TVA déductible sans compte fournisseur (souvent saisie depuis la banque) ; taux incohérents (un seul compte de TVA, taux calculé hors 20 / 10 / 8,5 / 5,5 / 2,1 / 13 / 0,9 %, ou différent du taux du libellé du compte ; carburant à 80 % et frais bancaires mixtes acceptés) ; TVA sur dépenses sans TVA (616, 6712, 63, 64, 66…) ; comptes d'attente 471-475 et 58 non soldés ; tiers non lettrés depuis plus de 90 jours (contrôle signalé impossible si le FEC n'a aucun lettrage) ; doublons de factures (même tiers, même montant et même n° de pièce = probable ; même date sans n° de pièce distincts = possible ; hors écritures de banque / caisse).
- Réglages à l'écran : seuil immobilisations (500 € HT), ancienneté du lettrage (90 jours), seuil des soldes (1 €).
- Excel (`excel.js`) aux couleurs de la charte : onglet Synthèse (logo, période, journaux, nombre d'anomalies et de points à vérifier par contrôle, liens vers les onglets), puis un onglet par contrôle non vide avec filtre et une colonne « Commentaire » jaune à compléter.
- **Rapport PDF par cycle comptable** (`cycles.js` + `rapport-pdf.js`, pdfkit, polices Montserrat / Open Sans via `@fontsource`, ajouté le 11/12/2026) :
  - page de synthèse : chiffres clés (CA HT, résultat de la période, trésorerie, anomalies, délais clients et fournisseurs) et points relevés par cycle ;
  - un chapitre par cycle : Trésorerie, Ventes – Clients, Achats – Fournisseurs, Immobilisations, Personnel, Fiscal – TVA, Capitaux propres et financement (Autres opérations si besoin). Chaque chapitre : chiffres clés et 15 premiers points relevés, rangés d'après le contrôle ou le compte concerné ;
  - ventes : CA mensuel (histogramme) ; clients et fournisseurs : **balance âgée** à la fin de la période (0-30, 31-60, 61-90, 91-180, plus de 180 jours depuis la date de facture ; solde de chaque tiers affecté à ses factures les plus récentes, lignes non lettrées seulement si le FEC est lettré ; 10 plus gros soldes) et **délais de paiement** (délai comptable = solde / facturation TTC × jours de la période ; délai réel = moyenne pondérée facture → règlement sur les lignes lettrées hors à-nouveaux, répartition 0-30 / 31-45 / 46-60 / plus de 60 jours, 10 plus gros tiers ; plafond légal L. 441-10 rappelé) ;
  - méthode et limites, pied de page « Membre de Cohortis Alliance » et pagination, mentions légales en dernière page ;
  - route `POST /fec/api/pdf`, journal `export_pdf` (nombres seulement). Essai sur le vrai FEC de 7 664 lignes : 9 pages, 0,3 s.
- Écran : 300 lignes au plus par contrôle (la liste complète est dans l'Excel) ; case « Anomalies seulement ».
- Sécurité : 60 Mo maximum, traité en mémoire, jamais stocké ; journal `analyse` et `export_excel` avec `outil: "fec"` et des nombres seulement (ni nom de dossier, ni nom de fichier, ni contenu).
- Tests : FEC fictif `src/modules/fec/test/fixtures/fec-exemple-fictif.txt` (généré par `generer-fec-fictif.py`, une erreur de chaque sorte) ; test facultatif sur un vrai FEC `FICHIER_FEC=/chemin npm test` (jamais versionné). Essai sur un vrai FEC de 7 664 lignes : 180 ms.

## 3. Parcours utilisateur (Assistant 471)

1. Connexion individuelle avec le **compte Microsoft 365** du collaborateur (bouton « Se connecter avec Microsoft »). Le nom de la personne s'affiche ensuite en haut à droite. Le mot de passe commun `APP_PASSWORD` ne sert que tant que Microsoft n'est pas configuré.
2. Choix du dossier : la liste vient de Pennylane, avec une recherche par **nom** ou **code client** (accents ignorés, Entrée ouvre le premier résultat).
3. Page du dossier : période, puis tableau Dépenses, tableau Recettes (avec la colonne Compte pour le contrôle), puis la zone mail.
4. Zone mail : destinataire, « texte avant les tableaux », « texte après les tableaux », et aperçu en direct.
5. Téléchargements : **mail .eml**, qui contient les deux Excel, ou chaque Excel seul.
6. Dans Outlook : ouvrir le .eml, ajouter la signature (Insertion > Signature), puis envoyer.

## 4. Architecture technique

- **Node.js ≥ 20**, Express 5, modèles EJS, sessions par cookie signé (cookie-session).
- **exceljs** génère les Excel ; **nodemailer** (MailComposer) génère le .eml (HTML + texte, en-tête `X-Unsent: 1`).
- Aucune base de données : rien n'est stocké, tout est généré à la demande.
- La liste des dossiers est mise en cache 10 minutes en mémoire (lien « Recharger la liste depuis Pennylane »).

```
src/server.js        socle du portail : connexion, sessions, CSRF, journal, sécurité, accueil, montage des briques
src/modules/index.js registre des briques (tuiles) ; routeur: null = « Bientôt disponible »
src/modules/assistant471.js  brique Assistant 471 (routes /471/…)
src/modules/tvs.js   brique TVS 2026 (page /tvs + journal)
public/tvs/          calcul.js (moteur TVS, partagé navigateur/tests) et app.js (interface)
src/modules/caisse/  brique Import caisse : routeur.js + code Pennylane DG inchangé (importeurs, lib, societes, outils, test)
public/caisse/       app.js (page d'import)
src/modules/rimport/ brique Rimport : routeur.js, importeur.js (FEC + colonnes), preparer.js (multi-journaux), clients/*.json, test/
public/rimport/      app.js (page de reprise)
docs/                TVS_2026_contexte.md, Pennylane_DG_contexte.md (références métier)
public/img/          logos du cabinet (servis sous /static/img/)
src/auth.js          connexion Microsoft Entra ID (OpenID Connect + PKCE, sans bibliothèque)
src/pennylane.js     client API Pennylane (+ classe Demo : données fictives)
src/retraitement.js  lettrage, Dépense/Recette, centimes, formats français
src/documents.js     Excel Dépenses / Recettes, corps du mail HTML + texte, .eml
views/               portail.ejs (accueil), login.ejs, bientot.ejs, erreur.ejs, partials/ (haut, bas, couverture), 471/ (index, dossier)
test/                tests automatiques (npm test)
render.yaml          configuration Render (Blueprint)
```

### Routes

| Route | Rôle |
|---|---|
| `GET /login`, `POST /login`, `GET /logout` | connexion et déconnexion |
| `GET /auth/microsoft`, `GET /auth/callback` | connexion Microsoft 365 |
| `GET /` | accueil du portail : une tuile par cabinet |
| `GET /durand-godeau`, `GET /agora-experts` | espace d'un cabinet : ses outils |
| `/agora-experts/471/…`, `/agora-experts/tvs` | Assistant 471 et TVS 2026 dans l'espace Agora Experts (jeton `PENNYLANE_TOKEN_AGORA`) |
| `GET /471` | Assistant 471 : liste et recherche des dossiers (`?rafraichir=1` vide le cache) |
| `GET /471/dossier/:id?depuis=&jusqu=` | aperçu du dossier |
| `POST /471/dossier/:id/eml` | brouillon .eml (champs : destinataire, avant, apres, csrf) |
| `POST /471/dossier/:id/excel/depenses`, `/recettes` et `/fournisseurs` | Excel seul |
| `GET /tvs` | TVS 2026 : saisie et vérification du parc |
| `POST /tvs/journal` | trace d'un export / enregistrement TVS (action, client, nb véhicules ; CSRF) |
| `GET /static/tvs/calcul.js`, `app.js` | moteur de calcul et interface TVS |
| `GET /caisse` | Import caisse : page d'import |
| `GET /caisse/api/societes` | sociétés paramétrées |
| `POST /caisse/api/connexion`, `analyser`, `envoyer` | connexion Pennylane (clé en en-tête), analyse, envoi (CSRF en en-tête `X-CSRF`) |
| `GET /rimport` | Rimport : page de reprise d'écritures |
| `GET /rimport/api/societes` | clients paramétrés (fiches `clients/*.json`) |
| `POST /rimport/api/connexion`, `analyser`, `envoyer` | mêmes API que l'Import caisse, multi-journaux, 20 Mo |
| `GET /fec` | Analyse du FEC : page de dépôt et résultat |
| `POST /fec/api/analyser`, `excel`, `pdf` | analyse (JSON), classeur Excel, rapport PDF par cycle ; réglages en paramètres d'adresse (`seuilImmo`, `delaiLettrage`, `seuilSolde`), CSRF en en-tête, 60 Mo |
| `GET /dossier/…` | anciennes adresses, redirigées (301) vers `/471/dossier/…` |
| `GET /static/img/…` | logos |
| `GET /sante` | contrôle de santé pour l'hébergeur |

## 5. API Pennylane utilisée

Un **jeton cabinet** (Firm token), en **lecture seule**, est créé dans Pennylane > Paramètres du cabinet > Jetons du cabinet.
Les permissions nécessaires sont `companies:readonly`, `ledger_accounts:readonly`, `ledger_entries:readonly` et `fiscal_years:readonly` (exercice ouvert, depuis le 21/12/2026).

| Appel | Usage |
|---|---|
| `GET /api/external/firm/v1/companies?page=&per_page=` | liste des dossiers du cabinet (id, name, client_code) |
| `GET /api/external/v2/fiscal_years` | exercices du dossier : période par défaut = premier exercice ouvert après la dernière clôture |
| `GET /api/external/v2/ledger_accounts` + filtre `number start_with 4716 / 4717` | ids des comptes d'attente |
| `GET /api/external/v2/ledger_entry_lines` + filtres `ledger_account_id in`, `date gteq/lteq` | lignes 471 (pagination par curseur, limite 100) |
| `GET /api/external/v2/ledger_entries` + filtre `id in` | libellés des écritures |
| `GET /api/external/v2/ledger_entries/{id}/ledger_entry_lines` | libellé de secours (autre ligne de l'écriture) |

- Avec un jeton cabinet, chaque appel v2 doit porter l'en-tête **`X-Company-Id: <id du dossier>`**.
- En cas de réponse 429 (trop de requêtes), l'appel est relancé avec une attente.
- Les erreurs 401, 403 et 404 sont traduites en messages en français.
- Documentation : https://pennylane.readme.io et https://firm-pennylane.readme.io

## 6. Hébergement et déploiement

- **Code** : dépôt GitHub privé du cabinet. Les mises à jour se font par dépôt de fichiers dans GitHub.
- **Hébergement** : Render (région Francfort), service `assistant-471`, adresse https://assistant-471.onrender.com.
- Offre **gratuite** pour l'instant : mise en veille après inactivité, avec jusqu'à environ 50 s au premier chargement.
- Le service a été créé à la main, pas en Blueprint : les variables se saisissent dans **Render > Environment**.
- Chaque modification poussée sur GitHub déclenche un redéploiement automatique.

### Variables d'environnement

| Variable | Obligatoire | Rôle |
|---|---|---|
| `PENNYLANE_TOKEN` | oui | jeton cabinet Durand Godeau en lecture seule (Assistant 471 de l'espace Durand Godeau) |
| `PENNYLANE_TOKEN_AGORA` | pour l'Assistant 471 d'Agora | jeton du compte cabinet **Agora Experts** dans Pennylane, mêmes permissions en lecture (companies, ledger_accounts, ledger_entries, fiscal_years). Sans lui, `/agora-experts/471` affiche « jeton non configuré » |
| `CABINET_SIGNATURE_AGORA`, `CABINET_EXPEDITEUR_AGORA` | non | signature et expéditeur du mail pour l'espace Agora Experts |
| `AZURE_TENANT_ID` | oui | ID de l'annuaire Microsoft du cabinet |
| `AZURE_CLIENT_ID` | oui | ID de l'application « Assistant 471 » dans Entra |
| `AZURE_CLIENT_SECRET` | oui | secret client (expire : à renouveler, voir GUIDE_MICROSOFT.md) |
| `APP_BASE_URL` | oui | `https://assistant-471.onrender.com` (sert à l'URI de redirection) |
| `ALLOWED_DOMAINS` | non | domaines e-mail autorisés (défaut `cabinet-dg.fr` ; avec Agora : `cabinet-dg.fr,agoraexperts.com`) |
| `AZURE_TENANT_ID_AGORA` | pour Agora | ID de l'annuaire Microsoft 365 d'Agora Experts : application multilocataire (connexion via `/organizations`, seuls les deux annuaires acceptés) |
| `ACCES_TOUS_CABINETS` | non | adresses Agora (séparées par des virgules) qui voient aussi l'espace Durand Godeau ; les autres comptes Agora ne voient que l'espace Agora |
| `APP_PASSWORD` | non | mot de passe commun de secours, **ignoré** dès que Microsoft est configuré |
| `SECRET_KEY` | oui | signature des sessions ; sans elle, déconnexion à chaque redémarrage |
| `NODE_ENV` | conseillé | `production` (cookies sécurisés) |
| `CABINET_SIGNATURE` | non | signature ajoutée au mail ; vide par défaut, car on utilise la signature Outlook |
| `CABINET_EXPEDITEUR` | non | adresse « De » du brouillon |
| `SEUIL` | non | montant minimum retenu, en euros |
| `DEMO` | non | `1` = données fictives, sans appel à Pennylane |

### Essai en local

```bash
npm install
npm test
DEMO=1 npm start      # http://localhost:8000, mot de passe « demo »
```

## 7. Sécurité et RGPD

- Le jeton Pennylane reste côté serveur. Il n'est jamais dans GitHub ni dans le navigateur.
- Le jeton est en lecture seule : le site ne peut rien modifier dans Pennylane.
- Accès individuel par compte Microsoft 365 :
  - seul le locataire du cabinet est accepté ;
  - les contrôles portent sur l'émetteur, l'audience, le nonce, le state et le PKCE ;
  - seul le domaine @cabinet-dg.fr est accepté ;
  - la liste des personnes autorisées se gère dans Entra (« Affectation requise »).
- Pas de redirection ouverte après connexion.
- **Journal d'activité** dans les logs Render : une ligne JSON `journal` par connexion, consultation de dossier et téléchargement, avec l'adresse de la personne.
- Sessions de 8 h, protection CSRF sur les téléchargements, en-têtes `X-Frame-Options`, `nosniff` et `no-store`.
- Aucune donnée client n'est conservée sur le serveur.
- Les données transitent par Render, un sous-traitant situé dans l'UE : point à valider côté RGPD au cabinet.
- `npm audit` signale encore des alertes moyennes (minimatch, via ejs et exceljs) sans impact ici : aucune donnée utilisateur ne passe par ce module.

## 8. Historique

| Date | Évolution |
|---|---|
| 03/11/2026 | V0 : script Python en ligne de commande (abandonné) |
| 03/11/2026 | V1 : site web Python/Flask (abandonné au profit de Node.js) |
| 03/11/2026 | Site **Node.js** déployé sur Render, puis mise à jour des dépendances (faille nodemailer corrigée) |
| 03/11/2026 | V2 : libellés complétés depuis l'écriture ; consolidation des sous-comptes ; 2 Excel (Dépenses / Recettes) |
| 03/11/2026 | V3 : mail en **HTML** avec tableaux (signature Outlook possible), textes avant/après modifiables, aperçu en direct |
| 24/11/2026 | V4 : **connexion individuelle Microsoft 365** (Entra ID), nom affiché, journal d'activité ; guide `GUIDE_MICROSOFT.md` |
| 24/11/2026 | V5 : **portail multi-outils** aux couleurs du cabinet ; Assistant 471 déplacé sous `/471` ; tuile TVS 2026 « bientôt » |
| 25/11/2026 | V6 : **brique TVS 2026** (calcul CO₂ + polluants, parc, JSON/CSV), validée sur les 8 cas de référence |
| 26/11/2026 | V7 : **brique Import caisse** (ex-Pennylane DG) intégrée sous `/caisse` : connexion Microsoft, CSRF, journal nominatif ; 100 tests |
| 08/12/2026 | V8 : **brique Rimport** (reprise d'écritures Ciel / Sage : FEC + export paramétré, multi-journaux, doublons par pièce + date) ; aucun client paramétré pour l'instant ; 112 tests |
| 23/12/2026 | V9.12 : STYL'MOD, fiche mensuelle acceptée en **.xls** (Excel 97-2003, titre « JUILLET 26 »), .xlsx ou .ods ; une case en erreur (#REF!) bloque la journée ; 191 tests |
| 23/12/2026 | V9.11 : Import caisse, **société STYL'MOD** (1re société d'Agora Experts) : fiche mensuelle .ods, importeur `fiche-mensuelle`, lecteur `lib/ods.js`, espèces par 411CLIENTS puis 530 ; blocage si une écriture manuelle « RECETTES » existe à la même date ; 190 tests |
| 23/12/2026 | V9.10 : **Import caisse dans l'espace Agora Experts** (`/agora-experts/caisse`), vide : sociétés filtrées par la rubrique `cabinet` des fiches ; 181 tests |
| 23/12/2026 | V9.9 : **connexion Microsoft 365 d'Agora Experts** (deuxième annuaire, application multilocataire) ; comptes Agora limités à l'espace Agora (redirection directe, 403 ailleurs) sauf `ACCES_TOUS_CABINETS` ; retour du lien de consentement administrateur géré ; guide pas à pas dans `GUIDE_MICROSOFT.md` ; 181 tests |
| 23/12/2026 | V9.8 : **Assistant 471 et TVS 2026 dans l'espace Agora Experts** (`/agora-experts/471`, `/agora-experts/tvs`), jeton Pennylane propre au cabinet (`PENNYLANE_TOKEN_AGORA`), logo Agora dans l'en-tête ; 176 tests |
| 23/12/2026 | V9.7 : Import caisse, **société TEST AGORA** (journal VE, une écriture par jour) créée sans export : comptes à paramétrer, journées bloquées en attendant ; 176 tests |
| 21/12/2026 | V9.6 : TVS 2026, **taxe polluants au tarif 2025 du 01/01 au 28/02 et au tarif 2026 du 01/03 au 31/12** (règle unique, option supprimée) ; cas de référence mis à jour ; 174 tests |
| 21/12/2026 | V9.5 : Import caisse / Rimport, erreur 403 à l'envoi expliquée (clé en lecture seule, permission `ledger_entries:all`), affichée une seule fois ; 173 tests |
| 21/12/2026 | V9.4 : **accueil par cabinet** : tuile Durand Godeau (toutes les briques) et tuile Agora Experts (aucune brique pour l'instant) ; fil d'Ariane avec le cabinet ; 172 tests |
| 21/12/2026 | V9.3 : Assistant 471, période par défaut = **premier exercice ouvert après le dernier exercice clôturé** (permission `fiscal_years:readonly` à ajouter au jeton) ; 172 tests |
| 21/12/2026 | V9.2 : Assistant 471, **paiements fournisseurs sans facture** (401 passés en banque, non lettrés) : tableau par fournisseur sur la page, 3e Excel regroupé par fournisseur joint au mail ; 170 tests |
| 11/12/2026 | V9.1 : Analyse du FEC, **rapport PDF par cycle comptable** avec balances âgées et délais de paiement clients / fournisseurs ; dépendances pdfkit, @fontsource/open-sans, @fontsource/montserrat ; 166 tests |
| 11/12/2026 | V9 : **nouvelle brique Analyse du FEC** (`/fec`) : classement des comptes, immobilisations, TVA et tiers ; écran + Excel ; sans Pennylane ; 159 tests |
| 11/12/2026 | V8.12 : Rimport, comptes à créer finissant par 0 créés sans les zéros de fin ; table de correspondance BENEDICTE ARNAUD avec les 12 comptes 41106xx réservés par Pennylane (à renseigner, écritures bloquées en attendant) ; 142 tests |
| 11/12/2026 | V8.11 : JESSI'FAIM, compte de caisse 6580000 (charges payées par la caisse, journal CA) → 471000000 ; `journalCaisse` accepte une liste ; correction « selJson is not defined » à l'envoi ; 139 tests |
| 11/12/2026 | V8.10 : Import caisse et Rimport, la sélection des pièces part dans le corps de la requête (en-tête `X-Selection-Octets`) au lieu d'un en-tête : au-delà de quelques centaines de pièces, Render refusait l'envoi (« Erreur 400 ») |
| 11/12/2026 | V8.9 : Rimport, **client BENEDICTE ARNAUD** ; modèles de pièce et de libellé par journal, valeur de secours « {tiers|libelle} », libellé de l'écriture sur toutes les lignes ; 138 tests |
| 09/12/2026 | V8.8 : Import caisse, recherche des comptes « sans les zéros de fin » étendue aux comptes courts (530000000 = 53 / 530 dans l'API Pennylane) |
| 09/12/2026 | V8.7 : LE GUIZ' BAR, commission cash back 708231 → 708225000 |
| 09/12/2026 | V8.6 : Import caisse, **société LE GUIZ' BAR** (export EXPP, séparateur `|`, dates JJMMAAAA, comptes complétés à 9 caractères) ; 132 tests |
| 09/12/2026 | V8.5 : ROY FABRICE, chèques en 511200000 et colonne « Autre » en 471000000 : novembre entièrement prêt |
| 09/12/2026 | V8.4 : Import caisse, **société ROY FABRICE** (rapport Z 4Cloudoffice en .xls) ; lecteur .xls maison `lib/xls.js` ; 127 tests |
| 09/12/2026 | V8.3 : Rimport, synthèse **CA HT / TVA / TTC**, comme l'Import caisse (sans colonne CA TTC) ; scripts versionnés (`?v=`) pour éviter l'ancien script en cache après un déploiement |
| 09/12/2026 | V8.2 : Rimport, **création automatique des comptes clients 411 absents** à l'envoi (noms de la section Tiers), après confirmation ; 120 tests |
| 09/12/2026 | V8.1 : Rimport, **1er client TECHNICAR 49** (fichiers à sections `##Section Mvt`) ; comptes auxiliaires jusqu'à 20 caractères acceptés (ex. 411GRIMAULTCA) ; 116 tests |

## 9. Ajouter une brique
1. **Code** : créez `src/modules/mon-outil.js`, qui exporte une fonction `(ctx) => express.Router()`. Prenez `src/modules/assistant471.js` comme modèle.
   `ctx` fournit les outils communs : `connexionRequise`, `verifierCsrf`, `journal`, `HttpError`, `telechargement` et `DEMO`.
2. **Pages** : créez le dossier `views/mon-outil/`. Chaque page commence par `<%- include('../partials/haut', { titre: '…' }) %>` et se termine par `<%- include('../partials/bas') %>`.
   Elle reçoit ainsi l'en-tête, le fil d'Ariane, la connexion et les styles du cabinet. Dans la page, `base` vaut l'adresse de l'outil (ex. `/mon-outil`).
3. **Tuile** : ajoutez une entrée dans `src/modules/index.js` avec : `id`, `titre`, `description`, `tags`, `icone`, **`cabinet`** (`'dg'` ou `'agora'` : espace où la tuile apparaît), `chemin` et `routeur`. Un nouveau cabinet s'ajoute dans `src/espaces.js` (id, titre, chemin, logo).
   Avec `routeur: null`, la tuile s'affiche en « Bientôt disponible ».

La connexion Microsoft, le journal d'activité et la sécurité s'appliquent automatiquement au nouvel outil.

Le libellé du pôle sur l'accueil se règle avec la variable `PORTAIL_POLE` (défaut « Pôle comptable »).

## 10. Points ouverts et pistes

- **Rimport** : paramétrer les clients un par un à partir de leur export, puis faire un premier envoi d'une seule écriture par client.
- **Rimport BENEDICTE ARNAUD** : confirmer les codes des journaux Pennylane (HA, VT, OD, B2 ?), et s'il faut reprendre la banque B2 et les OD de TVA (risque de doublon si la banque est déjà synchronisée dans Pennylane). Faire une analyse avec la clé : les comptes absents seront listés. **Comptes de remplacement à donner** pour 4110604, 4110605, 4110613, 4110623, 4110625, 4110629, 4110649, 4110652, 4110659, 4110667, 4110669, 4110699 (numéros réservés par Pennylane).
- **Rimport TECHNICAR 49** : confirmer que 70230000 va bien en 7061. Vérifier que la clé API du dossier a le droit d'écriture sur les comptes (`ledger_accounts`), nécessaire pour créer les 411 absents. Contrôler dans Pennylane le premier compte créé (libellé, fiche client).

- **Import caisse** : premier envoi réel depuis `/caisse`, puis arrêt de l'ancien service `pennylane-dg` et archivage de son dépôt. Les tâches par société restent celles de `docs/Pennylane_DG_contexte.md` §6 (BDP, COTE PISTE, SOLAU, HHM).

- **TVS 2026** : faire valider les résultats par un collaborateur fiscaliste sur quelques vrais dossiers (tarif polluants tranché le 21/12/2026 : 2025 jusqu'au 28/02, 2026 ensuite).
- TVS : pistes éventuelles, à savoir l'import d'un parc depuis Excel ou CSV et la gestion des indemnités kilométriques, aujourd'hui hors champ.
- Harmoniser éventuellement les Excel et le mail client avec la charte verte (ils sont encore en bleu marine).

- Tester le rendu du .eml dans Outlook sur plusieurs postes.
- Pré-remplir l'e-mail du client : Pennylane ou un fichier `id;email`.
- Créer le brouillon directement dans Outlook (connecteur Microsoft 365 ou Graph API) au lieu du .eml.
- Traiter plusieurs dossiers d'un coup (export en lot).
- Passer à l'offre Render payante si la mise en veille gêne l'équipe.
- Autres tâches répétitives à ajouter à l'assistant (à définir).
