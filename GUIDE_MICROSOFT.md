# Activer la connexion Microsoft 365 – Assistant 471

Une fois la connexion activée, chaque collaborateur se connecte avec **son propre compte Microsoft du cabinet** (adresse @cabinet-dg.fr).
Le mot de passe commun est alors désactivé automatiquement.

**Durée** : environ 15 minutes.
**Prérequis** : un compte **administrateur Microsoft 365** du cabinet. Il faut au minimum le rôle « Administrateur d'applications » ou « Administrateur général ».

---

## Étape 1 – Enregistrer l'application dans Microsoft Entra

1. Ouvrez **https://entra.microsoft.com** et connectez-vous avec le compte administrateur.
2. Dans le menu, allez dans **Identité > Applications > Inscriptions d'applications**, puis cliquez sur **+ Nouvelle inscription**.
3. Remplissez le formulaire :
   - **Nom** : `Assistant 471`
   - **Types de comptes pris en charge** : *Comptes dans cet annuaire d'organisation uniquement (locataire unique)*
   - **URI de redirection** : choisissez **Web**, puis saisissez
     `https://assistant-471.onrender.com/auth/callback`
4. Cliquez sur **S'inscrire**.

Sur la page qui s'affiche (*Vue d'ensemble*), **notez ces deux valeurs** :

| Dans Entra | Variable Render |
|---|---|
| ID d'application (client) | `AZURE_CLIENT_ID` |
| ID de l'annuaire (locataire) | `AZURE_TENANT_ID` |

## Étape 2 – Créer le secret client

1. Dans le menu de l'application, allez dans **Certificats et secrets > Secrets client**, puis cliquez sur **+ Nouveau secret client**.
2. Renseignez le secret :
   - **Description** : `Render`
   - **Expiration** : 24 mois
3. Cliquez sur **Ajouter**, puis **copiez tout de suite la colonne « Valeur »** (et non « ID de secret »). Elle ne sera plus visible ensuite.
   - Cette valeur va dans la variable `AZURE_CLIENT_SECRET`.
4. **Notez la date d'expiration dans votre agenda.** Il faudra recréer un secret avant cette date (voir l'étape 6).

## Étape 3 – Permissions

1. Allez dans **Autorisations de l'API**. L'autorisation *Microsoft Graph > User.Read* est déjà présente.
2. Cliquez sur **+ Ajouter une autorisation**, puis **Microsoft Graph > Autorisations déléguées**. Cochez **openid**, **profile** et **email**, puis cliquez sur **Ajouter des autorisations**.
3. Cliquez sur **Accorder un consentement d'administrateur pour Cabinet-DG**, puis confirmez.

## Étape 4 – Choisir qui a accès

Par défaut, tous les comptes du cabinet pourraient se connecter. Pour limiter l'accès aux personnes choisies :

1. Allez dans **Identité > Applications > Applications d'entreprise**, puis ouvrez **Assistant 471**.
2. Dans **Propriétés**, mettez **Affectation requise ?** sur **Oui**, puis cliquez sur **Enregistrer**.
3. Dans **Utilisateurs et groupes**, cliquez sur **+ Ajouter un utilisateur/groupe** et ajoutez les collaborateurs concernés.
   L'ajout d'un groupe entier nécessite une licence Entra ID P1, incluse par exemple dans Microsoft 365 Business Premium. Sinon, ajoutez les personnes une par une.

Une personne non ajoutée voit le message « Votre compte Microsoft n'est pas autorisé à utiliser l'Assistant 471 ».

## Étape 5 – Configurer Render

Dans Render, ouvrez le service **assistant-471**, allez dans **Environment** et ajoutez ces variables :

| Clé | Valeur |
|---|---|
| `AZURE_TENANT_ID` | ID de l'annuaire (étape 1) |
| `AZURE_CLIENT_ID` | ID d'application (étape 1) |
| `AZURE_CLIENT_SECRET` | valeur du secret (étape 2) |
| `APP_BASE_URL` | `https://assistant-471.onrender.com` |
| `ALLOWED_DOMAINS` | `cabinet-dg.fr` (plusieurs domaines possibles, séparés par des virgules) |

Cliquez ensuite sur **Save, rebuild and deploy**.

Pour vérifier que la configuration est prise en compte, ouvrez les **Logs** : au démarrage, la ligne `Connexion : comptes Microsoft 365` doit apparaître.
Une fois que tout fonctionne, vous pouvez supprimer la variable `APP_PASSWORD`, qui ne sert plus.

## Étape 6 – Au quotidien

- **Ajouter ou retirer quelqu'un** : allez dans Entra > Applications d'entreprise > Assistant 471 > Utilisateurs et groupes.
  Un collaborateur dont le compte Microsoft est désactivé perd aussi l'accès au site.
- **Savoir qui a fait quoi** : dans Render > Logs, cherchez `journal`. Chaque connexion, consultation de dossier et téléchargement de mail ou d'Excel y figure, avec l'adresse de la personne.
  Render ne garde ces logs que quelques jours sur l'offre gratuite.
- **Renouveler le secret** avant son expiration :
  1. Dans Entra > Inscriptions d'applications > Assistant 471 > Certificats et secrets, créez un **nouveau** secret.
  2. Collez sa valeur dans `AZURE_CLIENT_SECRET` sur Render, puis redéployez.
  3. Supprimez l'ancien secret.
  Si le secret expire, la connexion affiche « Le secret client Microsoft est invalide ou expiré ».
- **Si l'adresse du site change** (nom de domaine personnalisé, par exemple) : mettez à jour l'URI de redirection dans Entra **et** la variable `APP_BASE_URL`.

## En cas de problème

| Message | Cause probable |
|---|---|
| « n'est pas autorisé à utiliser l'Assistant 471 » | la personne n'est pas ajoutée à l'étape 4 |
| « n'est pas une adresse autorisée » | le compte n'est pas en @cabinet-dg.fr : vérifiez `ALLOWED_DOMAINS` |
| « pas encore été approuvée par l'administrateur » | le consentement administrateur de l'étape 3 n'a pas été donné |
| Erreur Microsoft AADSTS50011 (redirect URI) | l'URI de redirection dans Entra ne correspond pas exactement à `APP_BASE_URL` + `/auth/callback` |
| « secret client invalide ou expiré » | renouvelez le secret (étape 6) |
| La page de connexion demande encore un mot de passe | une des 4 variables Azure ou `APP_BASE_URL` manque dans Render |

---

# Ajouter Agora Experts (deuxième annuaire Microsoft 365)

Agora Experts a **son propre Microsoft 365** (adresses @agoraexperts.com). La même application « Assistant 471 » va accepter les deux annuaires (application **multilocataire**) :

- un compte **Durand Godeau** voit les deux espaces (Durand Godeau et Agora Experts) ;
- un compte **Agora Experts** arrive directement dans l'espace Agora et ne voit que lui ;
- sauf les adresses Agora listées dans `ACCES_TOUS_CABINETS`, qui voient aussi l'espace Durand Godeau.

**Durée** : environ 20 minutes. **Il faut deux administrateurs** : celui du Microsoft 365 de Durand Godeau (étapes A2 et A5) et celui du Microsoft 365 d'Agora Experts (étapes A1, A4 et A6). Ce peut être la même personne si elle a un compte administrateur dans chaque annuaire.

## A1 – Relever l'ID de l'annuaire Agora Experts *(administrateur Agora)*

1. Ouvrez **https://entra.microsoft.com** avec le compte administrateur **d'Agora Experts**.
2. Sur la page **Vue d'ensemble** (Identité > Vue d'ensemble), copiez l'**ID du locataire** (format `xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx`).
   Il ira dans la variable `AZURE_TENANT_ID_AGORA`. Vérifiez qu'il est **différent** de celui de Durand Godeau (`AZURE_TENANT_ID`).

## A2 – Rendre l'application multilocataire *(administrateur Durand Godeau)*

1. Ouvrez **https://entra.microsoft.com** avec le compte administrateur **de Durand Godeau**.
2. Allez dans **Identité > Applications > Inscriptions d'applications**, puis ouvrez **Assistant 471**.
3. Dans **Authentification**, rubrique **Types de comptes pris en charge**, choisissez
   *Comptes dans un annuaire d'organisation (tout locataire Microsoft Entra ID – multilocataire)*, puis **Enregistrer**.
   Si l'écran ne propose pas ce choix : ouvrez **Manifeste** et remplacez `"signInAudience": "AzureADMyOrg"` par `"signInAudience": "AzureADMultipleOrgs"`, puis **Enregistrer**.
4. Ne touchez ni à l'URI de redirection (`https://assistant-471.onrender.com/auth/callback`) ni au secret client : ils restent les mêmes.
5. Sur la **Vue d'ensemble**, copiez l'**ID d'application (client)** : il sert à l'étape A4 (c'est la valeur de `AZURE_CLIENT_ID` dans Render).

Les collaborateurs Durand Godeau continuent à se connecter normalement pendant ces changements.

## A3 – Mettre à jour le site et Render

1. Déposez le contenu du zip sur GitHub (cette version gère les deux annuaires).
2. Dans Render > service **assistant-471** > **Environment**, ajoutez ou modifiez :

| Clé | Valeur |
|---|---|
| `AZURE_TENANT_ID_AGORA` | l'ID de l'annuaire Agora (étape A1) |
| `ALLOWED_DOMAINS` | `cabinet-dg.fr,agoraexperts.com` |
| `ACCES_TOUS_CABINETS` | les adresses des 3 personnes d'Agora qui doivent voir aussi Durand Godeau, séparées par des virgules, ex. `prenom.nom@agoraexperts.com,autre@agoraexperts.com,troisieme@agoraexperts.com` |
| `PENNYLANE_TOKEN_AGORA` | le jeton Pennylane du compte cabinet Agora Experts (si ce n'est pas déjà fait) |

3. Cliquez sur **Save, rebuild and deploy**. `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET` et `APP_BASE_URL` ne changent pas.

## A4 – Donner le consentement administrateur dans l'annuaire Agora *(administrateur Agora)*

1. Préparez ce lien en remplaçant les deux valeurs entre chevrons :

   `https://login.microsoftonline.com/<ID annuaire Agora>/adminconsent?client_id=<ID d'application>&redirect_uri=https://assistant-471.onrender.com/auth/callback`

2. Ouvrez-le dans un navigateur, connectez-vous avec le compte administrateur **d'Agora Experts**, vérifiez que l'application s'appelle bien « Assistant 471 », puis cliquez sur **Accepter**.
3. Le site affiche « Consentement administrateur enregistré pour votre annuaire Microsoft 365 ». L'application apparaît maintenant dans l'annuaire Agora.

## A5 – (Rien à faire côté Durand Godeau)

Les réglages de l'annuaire Durand Godeau (affectation des collaborateurs, étape 4 du guide principal) restent valables.

## A6 – Choisir qui a accès chez Agora *(administrateur Agora)*

1. Dans **https://entra.microsoft.com** (annuaire Agora), allez dans **Identité > Applications > Applications d'entreprise** et ouvrez **Assistant 471**.
2. Dans **Propriétés**, mettez **Affectation requise ?** sur **Oui**, puis **Enregistrer**.
3. Dans **Utilisateurs et groupes**, cliquez sur **+ Ajouter un utilisateur/groupe** et ajoutez les collaborateurs d'Agora autorisés (y compris les 3 personnes de `ACCES_TOUS_CABINETS`).

## A7 – Vérifier

| Test | Résultat attendu |
|---|---|
| Un collaborateur Agora se connecte | il arrive directement sur l'espace **Agora Experts** (Assistant 471, TVS 2026), sans tuile Durand Godeau |
| Il tente d'ouvrir `/471` ou `/caisse` | « L'espace Durand Godeau & Associés n'est pas ouvert à votre compte » |
| Une des 3 personnes de `ACCES_TOUS_CABINETS` se connecte | elle voit les deux tuiles sur l'accueil |
| Un collaborateur Durand Godeau se connecte | il voit les deux tuiles, comme avant |

Dans Render > Logs, chaque refus est tracé (`acces_refuse`), avec l'adresse de la personne.

## En cas de problème (Agora)

| Message | Cause probable |
|---|---|
| AADSTS50020 ou AADSTS700016 (compte d'un autre annuaire / application introuvable) | l'application est encore « locataire unique » : refaire l'étape A2 |
| « pas encore été approuvée par l'administrateur » (AADSTS65001) | le consentement de l'étape A4 n'a pas été donné dans l'annuaire Agora |
| « n'est pas autorisé à utiliser l'Assistant 471 » (AADSTS50105) | la personne n'est pas ajoutée à l'étape A6 (annuaire Agora) |
| « Ce compte n'appartient pas au cabinet » | `AZURE_TENANT_ID_AGORA` absent ou erroné dans Render |
| « n'est pas une adresse autorisée » | `agoraexperts.com` manque dans `ALLOWED_DOMAINS` |
| « L'espace … n'est pas ouvert à votre compte » | normal pour un compte Agora ; ajouter l'adresse à `ACCES_TOUS_CABINETS` s'il doit voir Durand Godeau |
| « jeton Pennylane de ce cabinet (PENNYLANE_TOKEN_AGORA) n'est pas configuré » | ajouter la variable dans Render |
