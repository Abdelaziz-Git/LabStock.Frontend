# LabStock — frontend

Fondation locale en français : connexion, session, déconnexion, changement de mot de passe personnel, profil du laboratoire, gestion des utilisateurs par l'Admin et consultation/gestion des entrepôts.

## Installation et lancement

Prérequis : Node.js compatible avec les versions de Vite indiquées dans `package.json`, npm, une API LabStock configurée et une installation initialisée par un opérateur.

```powershell
cd C:\Users\ABDELAZIZ\source\repos\LabStock\Frontend
npm ci
npm run dev
```

Le serveur Vite utilise par défaut `http://localhost:5173` et l'API `https://localhost:7120`. Garder le même nom d'hôte `localhost` : `127.0.0.1` est une origine et un site différents. L'adresse API peut être définie par `VITE_API_URL` dans l'environnement ou un fichier `.env.local` non versionné ; elle doit être une origine HTTPS sans chemin. Une variable Vite est publique : n'y mettre aucun secret. Exemples de vérification :

```powershell
npm run build
npm run lint
npm run test
```

Dans `Backend`, lancer l'API avec le profil HTTPS après avoir configuré la connexion SQL et `Jwt__SecretKey` dans un stockage de secrets approprié :

```powershell
dotnet dev-certs https --trust
dotnet run --project .\LabStock.Api\LabStock.Api.csproj --launch-profile https
```

La confiance du certificat est une opération propre au poste et nécessite l'accord de son administrateur. Ouvrir `https://localhost:7120` dans le navigateur pour vérifier le certificat si nécessaire. Pour l'intégration locale uniquement, le localhost HTTP de Vite est considéré comme contexte de confiance par les navigateurs courants ; l'API reste en HTTPS. En déploiement, servir également le frontend en HTTPS.

Le backend autorise par défaut `http://localhost:5173` dans `Cors:AllowedOrigins`, avec credentials, méthodes et en-têtes nécessaires. Toute autre origine exacte (schéma, hôte et port compris) doit être configurée côté API ; ne pas utiliser `*` avec credentials. Si Vite choisit un autre port, adapter CORS ou libérer le port prévu. Cookies `Secure`, `HttpOnly`, `SameSite=None` : le navigateur doit les accepter ; les politiques de blocage des cookies tiers peuvent empêcher l'authentification entre sites. Les échecs réseau, de certificat et CORS ne peuvent pas être distingués de façon fiable par JavaScript.

## Initialisation contrôlée

Ne pas remplir `LabStockDB` avec des données fictives. Après vérification du serveur, de la base, du schéma et des rôles actifs `Admin` et `User`, un opérateur autorisé lance depuis `Backend` :

```powershell
dotnet run --project .\LabStock.Setup\LabStock.Setup.csproj
```

L'outil affiche le serveur et la base résolus, demande leur confirmation exacte puis les véritables valeurs choisies. Il demande le mot de passe sans écho et refuse les installations partielles ou existantes ; ne pas passer de secret en argument. Voir la section « Initialisation locale contrôlée » de `Backend\LabStock.Api\README.md`.

Les scripts d'export peuvent contenir `USE [LabStockDB]`, des comptes et des credentials réels : ne pas les utiliser comme jeux d'installation. Pour une intégration automatisée, vérifier explicitement le serveur, le nom d'une base de test isolée et chaque instruction `USE` avant toute exécution. Ne jamais supprimer ou recréer `LabStockDB`.

## Session et sécurité

Au démarrage, `/me` vérifie la session réelle ; après un 401, un seul refresh est tenté, puis `/me` est relu. Le serveur ne distingue pas dans ce 401 une expiration d'une révocation ou d'un compte désactivé : le refresh peut donc être tenté dans ces cas, mais le serveur reste seul autoritaire. Une erreur réseau ou un refus autre que 401 ne déclenche pas de refresh. Si la rotation échoue, il faut se reconnecter ; elle n'est pas réessayée en boucle.

Les mutations récupèrent à chaque fois un nouveau jeton CSRF, avec cookies (`credentials: include`) et `X-CSRF-TOKEN`. Il est redemandé après tout changement d'identité. Aucun mot de passe ou jeton d'authentification n'est stocké dans les stockages navigateur ; les cookies HttpOnly sont gérés par le navigateur. Les écritures ne sont jamais rejouées automatiquement : après une erreur réseau, le résultat peut être inconnu. En cas d'échec de déconnexion, l'interface ne garantit pas la révocation ; réessayer si possible ou demander à l'administrateur de révoquer la session.

Les rotations sont regroupées dans un onglet et sérialisées avec les connexions, déconnexions et changements de mot de passe par Web Locks entre onglets de même origine. Le second onglet relit `/me` après acquisition du verrou avant toute rotation. `BroadcastChannel` signale les changements sans transmettre de secrets ; un retour au premier plan vérifie aussi la session. Cette coordination ne couvre pas d'autres origines, profils de navigateur, navigateurs ou clients, ni les anciens clients ne respectant pas le verrou. En l'absence de Web Locks, aucun refresh automatique n'est tenté ; une reconnexion est demandée. Les signaux inter-onglets ne constituent pas une autorisation ; le serveur contrôle les rôles et les sessions à chaque requête.

Quand `/me` indique `password_change_required`, seule la modification personnelle et la déconnexion sont proposées. Le refresh peut répondre `403 password_change_required` et supprimer les cookies : si l'accès a expiré, se reconnecter pour effectuer le changement. Un changement réussi révoque toutes les sessions et exige une connexion ; il n'y a pas de restauration automatique. Le mot de passe doit compter au moins huit unités UTF-16, ne pas être composé uniquement d'espaces et ne pas dépasser 72 octets UTF-8 ; le serveur reste la source d'autorité.

## Demandes et commandes brouillon

Dans « Achats > Demandes d'achat », Admin et User créent leurs brouillons ; le demandeur ou un Admin peut modifier une demande brouillon ou rejetée. Le demandeur soumet ou resoumet, et seul Admin approuve ou rejette avec motif. Le demandeur peut annuler avant approbation ; Admin peut aussi annuler une demande approuvée sans commande associée. Le détail affiche les transitions enregistrées.

Dans « Achats > Commandes », Admin et User consultent, recherchent, filtrent et paginent les commandes. Seul Admin crée ou modifie un brouillon dans des dialogues ; chaque commande livrée ici provient d'une demande `Approved`, concerne un seul fournisseur et peut inclure plusieurs lignes source entières. Une ligne source ne peut être affectée qu'une fois. L'annulation d'une demande approuvée reste possible uniquement tant qu'aucune commande ne lui est associée.

La quantité de chaque ligne reprend le besoin complet et est convertie exactement vers l'unité d'achat ; toute quantité non représentable est refusée sans arrondi. Le prix et la devise proviennent de l'offre valide, toutes les lignes doivent utiliser la même devise. Les écritures utilisent CSRF ; la modification exige l'ETag fort de l'en-tête. Les dialogues conservent les brouillons fermés, confirment leur abandon et ne rejouent jamais une mutation après un résultat incertain. À la réouverture d'un brouillon existant, le mode d'édition, les sélections et les valeurs enregistrées restent visibles.

La ligne fige prix, quantité, devise de commande, unité d'achat, facteurs de conversion et libellés de l'unité et du conditionnement. Les offres et conversions ne peuvent pas changer les dépendances sémantiques utilisées par des commandes existantes ; les changements de libellés de conditionnement ne réécrivent pas les snapshots. Les lignes historiques préexistantes sans snapshots sont signalées comme telles et ne sont pas complétées par des associations inventées. Les identifiants `bigint` et décimaux sont conservés sans perte avec `lossless-json`. Une commande reste un brouillon interne : elle ne fait pas passer la demande à `Ordered` et ne crée ni achat externe, réception, lot, réservation ou mouvement de stock.

Le détail d'un brouillon affiche aussi son contrôle informatif de préparation, lu par `GET /api/purchase-orders/{id}/readiness` (Admin et User). L'état « À vérifier » liste les blocages par ligne ; « Prête pour la prochaine étape » ne constitue pas une soumission. Le minimum affiché est celui de l'offre actuelle, pas un snapshot de commande, et se compare exactement à la quantité dans la même unité d'achat. Le prix affiché comme enregistré demeure le snapshot de la commande ; une divergence avec l'offre actuelle est signalée. Une date attendue absente rend le contrôle de validité non vérifiable et génère un avertissement. L'interface n'ajuste pas les quantités, ne présente pas d'action de soumission et rappelle qu'aucune commande n'a été envoyée. Les données peuvent changer après le diagnostic ; une future soumission devra les revalider transactionnellement côté serveur.

### Préparations de réception — sans entrée en stock

Dans « Achats > Préparations de réception », Admin et User consultent les brouillons et préparations abandonnées; seul Admin peut créer, modifier ou abandonner une préparation liée à une commande `Submitted` ou `PartiallyReceived` ayant un reliquat. Par ligne, le reliquat prépar-able est la quantité commandée moins les quantités officiellement acceptées et les quantités des groupes actifs déjà en préparation. Seules les réceptions officielles `Accepted` et `PartiallyAccepted` comptent comme acceptées; les quantités officiellement refusées restent dues par le fournisseur. Les groupes des seules révisions courantes sont comptés; les anciennes révisions ne le sont pas. Les catégories conforme, quarantaine et refusée d'une préparation active réservent toutes la quantité déclarée jusqu'à l'abandon de cette préparation. Une réception officielle `Draft` préexistante bloque la création et la modification d'une préparation; une préparation active bloque l'acceptation officielle. Il faut donc résoudre explicitement l'un des deux brouillons avant de continuer. Chaque ligne commerciale peut contenir plusieurs groupes de lots; chaque groupe regroupe les unités aux mêmes lots, péremptions, quantités conformes/en quarantaine/refusées, état qualité, emplacement et observations. Les coffrets identiques restent groupés, tandis que les coffrets aux données différentes sont séparés. Le dialogue affiche le snapshot de composition et permet une dérogation de lot ou péremption par composant, avec la valeur héritée du parent ou l'absence de valeur clairement indiquée. Les quantités de coffrets physiques sont entières et les facteurs/conversions doivent être exacts : aucun arrondi implicite n'est appliqué. La température est une donnée déclarative, pas une affirmation de conformité. La fermeture d'un brouillon non enregistré demande confirmation, y compris avec Échap. Les modifications et abandons utilisent l'ETag fort; les requêtes mutantes récupèrent un jeton CSRF. Aucun résultat incertain n'est rejoué automatiquement.

Le scan compare exactement le code-barres figé sur la ligne de commande lors de sa soumission, sans interprétation GS1. Il ne lit pas le code-barres courant du Catalogue, ne modifie ni n'incrémente les quantités; une correspondance multiple est signalée comme ambiguë. Les lignes historiques sans snapshot de code-barres bloquent le scan : aucun code historique n'est inventé. Pour les coffrets, les valeurs déclarées des composants sont rattachées au groupe et aux composants du snapshot de la commande. Un snapshot historique de composition manquant est affiché comme tel et n'est jamais reconstruit depuis le Catalogue. Les dates, lots et composants restent déclaratifs; l'ouverture d'un coffret ne démarre pas la stabilité après ouverture d'un flacon. La saisie demeure une préparation : elle ne crée ni réception officielle, ni lot, ni mouvement, ni solde et ne constitue pas une acceptation définitive. L'acceptation officielle et la publication d'une entrée fournisseur sont explicitement désactivées par défaut en base jusqu'à validation des protections de quarantaine et de disponibilité. Les identifiants `bigint` et décimaux sont transmis avec `lossless-json`; aucune mutation n'est rejouée automatiquement.

## Profil du laboratoire

Après connexion ou restauration de session, le profil du laboratoire s'ouvre par défaut. Il est aussi accessible dans le groupe Organisation : `Admin` et `User` peuvent le consulter, seul `Admin` voit le formulaire. L'autorisation est toujours vérifiée par le serveur. Un profil absent conserve son état `404` et ses explications ; il demande une initialisation locale par `LabStock.Setup`, jamais une création publique.

Le formulaire remplace les huit champs modifiables. Les champs obligatoires sont le code, le nom et le fuseau ; les champs facultatifs laissés vides sont envoyés à `null`. Les limites sont respectivement de 32, 200, 32, 200, 100, 300, 120 et 2 caractères ; les espaces périphériques sont refusés et le code pays contient exactement deux lettres ASCII. Le fuseau est saisi librement : aucune API de liste n'existe ici et seul SQL Server peut confirmer son nom exact dans `sys.time_zone_info`. Les erreurs retournées par le serveur restent la référence.

Le profil affiché et son ETag fort sont associés. Sans ETag accessible, la sauvegarde est désactivée : vérifier l'exposition CORS de `ETag`. Après un conflit `412`, une précondition `428` ou une sauvegarde au résultat incertain, la modification n'est pas rejouée. Une lecture de vérification affiche la dernière version sans toucher au brouillon ; l'utilisateur confirme explicitement avant de l'abandonner. Annuler restaure la version lue sans écrire ; si elle peut être périmée, une nouvelle lecture est nécessaire avant une autre modification.

## Fournisseurs et contacts

L'entrée « Fournisseurs » est disponible dans Organisation, également en navigation clavier, sidebar réduite et menu mobile. `Admin` et `User` peuvent rechercher, paginer et consulter les fiches et contacts ; seul `Admin` peut créer ou modifier. Le mode de changement obligatoire de mot de passe masque les autres pages.

La fiche fournisseur regroupe identification, coordonnées, adresse, conditions de paiement, état, audit, contacts et références produit. Les champs suivent les tailles SQL documentées par l'API ; l'e-mail est vérifié, le site doit être HTTP/HTTPS sans identifiants et le pays utilise deux lettres majuscules. Le code est unique. Une création active et les champs d'audit sont gérés par le serveur. Les contacts peuvent être créés, modifiés et désactivés sans suppression ; il peut y avoir au plus un contact principal actif pour un fournisseur.

Une modification fournisseur utilise exactement le fort ETag reçu à la lecture. Après `412`, `428` ou résultat réseau/serveur incertain, le formulaire garde son brouillon, relit la version serveur et exige une confirmation avant de permettre une nouvelle tentative. Aucune mutation n'est rejouée automatiquement. Les contacts n'ont pas d'ETag : après un résultat incertain, l'écran relit les contacts et exige une confirmation manuelle ; il ne présente pas de garantie de concurrence optimiste. L'API sérialise les écritures d'un fournisseur pour préserver l'unicité du contact principal actif.

### Références produit fournisseur

Dans le détail d'un fournisseur, Admin et User consultent les références fournisseur avec pagination, recherche, état et détail ; seul Admin peut créer ou modifier une offre active. Les formulaires ne proposent pas de suppression, désactivation ou choix du fournisseur préféré. La fiche Produit ne duplique pas ces formulaires : la gestion des offres reste dans le contexte du fournisseur.

Une offre relie un produit actif à sa référence chez le fournisseur. L'unité d'achat est l'unité de mesure portée par le prix et la quantité minimale. L'unité de base peut être utilisée directement ; une autre unité n'est proposée que si le produit possède une conversion active. Si un conditionnement actif est sélectionné, l'unité d'achat est fixée à l'unité de la conversion de ce conditionnement. Sans conditionnement, le prix reste par unité d'achat choisie ; avec conditionnement, il est par unité de ce conditionnement. Ces valeurs sont des références et ne constituent pas une commande ni un mouvement de stock.

Le prix et le code devise sont facultatifs mais doivent être renseignés ensemble. Le formulaire ne déduit jamais de devise. La devise comporte trois lettres majuscules et le serveur confirme qu'elle est reconnue par ses métadonnées ISO 4217. Prix et quantité minimale respectent `decimal(19,4)` ; les identifiants `bigint` et décimaux sont conservés comme chaînes exactes puis sérialisés par `lossless-json`, sans conversion `Number` ni arrondi silencieux. Le délai est un nombre entier positif ou nul et la date de fin ne précède pas la date de début.

Le détail conserve le ETag fort basé sur RowVersion. Une modification envoie exactement cette valeur dans `If-Match`; `412` ou `428` conserve le brouillon et bloque toute nouvelle tentative avant relecture. Après erreur réseau ou serveur, le résultat est incertain : aucune mutation n'est rejouée automatiquement, l'écran propose de relire la liste ou le détail et demande une confirmation manuelle avant une nouvelle tentative. User n'affiche aucun contrôle d'écriture. L'état actif et `IsPreferred` restent contrôlés par le serveur ; aucune protection ETag n'est inventée pour les conversions ou conditionnements, lesquels sont vérifiés transactionnellement par l'API.

Une offre déjà utilisée dans une ligne de commande ou un lot est immuable tant que les données historiques ne copient pas les champs nécessaires à leur interprétation. L'interface affiche le refus métier et conserve l'offre en lecture seule. Les associations fournisseur-produit ne lancent ni commandes, réceptions, lots, inventaires ni mouvements de stock ; ces parcours restent hors périmètre.

## Utilisateurs

Dans le groupe Organisation, seul un `Admin` voit « Utilisateurs ». La liste est paginée et filtrée côté serveur sur le prénom, le nom ou l'e-mail. Les vérifications d'autorisation restent effectuées par le serveur.

L'Admin peut créer un compte actif `Admin` ou `User` avec un mot de passe initial, activer ou désactiver un compte et réinitialiser le mot de passe d'un autre compte. Transmettre les mots de passe par un canal sécurisé distinct ; ils ne sont pas conservés par l'interface après fermeture du formulaire. **La création n'impose pas de changement obligatoire** du mot de passe initial. Une réinitialisation impose ce changement à la prochaine connexion, révoque les sessions et ne réactive pas un compte inactif. Pour son propre compte, l'Admin utilise le changement personnel.

La désactivation révoque immédiatement les sessions ; une réactivation ne les restaure pas. Le serveur protège le dernier administrateur actif et refuse la réactivation sans rôle valide. Après un résultat réseau incertain, l'interface ne rejoue pas la mutation et demande une lecture de vérification avant toute nouvelle tentative. La liste ne permet toutefois pas de savoir si un mot de passe a effectivement été réinitialisé ; l'Admin doit vérifier la situation par un canal approprié. En cas d'auto-désactivation incertaine, l'interface demande une vérification auprès d'un autre administrateur sans affirmer que la session serveur a été révoquée.

La modification des rôles après création et la suppression des comptes ne sont pas disponibles dans cette phase.

## Entrepôts

Dans le groupe Organisation, Admin et User peuvent ouvrir « Entrepôts ». La liste filtre côté serveur par code ou nom et utilise les paramètres `page`, `pageSize` et `search` ; la réponse est `items`, `page`, `page_size` et `total_count`. Le code, le nom et l'état actif/inactif sont affichés, et le détail est relu par `GET /api/warehouses/{id}`. Les résultats d'une recherche ou page antérieure sont ignorés s'ils arrivent après une requête plus récente.

Seul Admin peut créer ou modifier. Le formulaire ne transmet que `code` et `name` : ces champs sont obligatoires, non blancs, sans espaces périphériques et limités respectivement à 32 et 200 caractères. Le serveur rattache la création au laboratoire actif ; un profil absent/inactif répond `409 laboratory_profile_unavailable`, et un code déjà pris répond `409 duplicate_code`. Les autres validations retournées par le serveur sont présentées dans le formulaire.

Le détail conserve le ETag fort exposé par CORS. La modification envoie exactement ce ETag dans `If-Match` et reçoit le DTO et le nouveau ETag. Sans ETag accessible, la sauvegarde est désactivée. `428` exige une nouvelle lecture ; après `412`, le brouillon est conservé et la dernière version peut être lue. L'abandon du brouillon exige une confirmation. Les erreurs `401`/`403`, CSRF et validation n'affichent pas de succès ; le serveur reste l'autorité sur les rôles.

Les mutations POST/PUT récupèrent un jeton CSRF récent et utilisent les cookies HttpOnly existants. Elles ne sont jamais rejouées automatiquement. Après erreur réseau (ou indisponibilité serveur), le résultat peut être inconnu : pour une création, l'interface demande une lecture filtrée par code avant de permettre une nouvelle tentative ; pour une modification, elle demande de relire le détail en conservant le brouillon. Aucune action de suppression, d'activation ou de désactivation n'est proposée.

## Emplacements

Depuis le détail d'un entrepôt, Admin et User peuvent rechercher et consulter les emplacements par les routes imbriquées `/api/warehouses/{warehouseId}/locations`. La liste est paginée côté serveur avec `page`, `pageSize` et `search`; elle affiche code, nom, type, zone et état. Le détail est relu sous le même entrepôt et inclut les bornes de température. Un entrepôt ou emplacement absent, y compris un emplacement appartenant à un autre entrepôt, n'est pas présenté comme disponible.

Seul Admin peut créer ou modifier. Le formulaire transmet explicitement `storage_type_code`, `code`, `name`, `zone`, `temperature_minimum_c` et `temperature_maximum_c`; la zone et les températures vides sont envoyées à `null`. Les limites sont 32 caractères pour le type, 64 pour le code, 160 pour le nom et 80 pour la zone. Les températures suivent `decimal(6,2)`, sont bornées par -9999,99 et 9999,99 °C, et acceptent au plus deux décimales sans arrondi silencieux. Le minimum ne peut dépasser le maximum lorsque les deux sont renseignées. Les bornes restent facultatives, même si le type indique une surveillance.

Les types proviennent de `GET /api/storage-types`; toutes les pages sont chargées, puis seuls les types actifs sont proposés pour une création. Si le type déjà affecté est devenu inactif, il reste sélectionnable pour conserver cette affectation lors d'une modification, conformément au backend; il ne peut pas être nouvellement affecté. Une liste sans type actif est distincte d'une erreur réseau et bloque la création sans inventer de valeurs.

Le détail conserve le ETag fort exposé par CORS. Une modification envoie exactement cette valeur dans `If-Match` et utilise le DTO et le nouvel ETag de la réponse. Sans ETag accessible, la sauvegarde est bloquée. Après `412` ou `428`, le brouillon est conservé pendant la relecture; son remplacement nécessite une confirmation. Après erreur réseau ou serveur pendant une mutation, le résultat est incertain : aucune mutation n'est rejouée, et l'interface propose de relire la liste ou le détail. Les validations `duplicate_code`, `warehouse_inactive`, `storage_type_not_found`, `storage_type_inactive` et `validation_failed` sont affichées explicitement. Les rôles restent contrôlés par le serveur.

Les types de référence figurent dans `Database/core.StorageType.Table.sql`, qui commence par `USE [LabStockDB]` et exécute des `INSERT` directs. Ce script d'export n'est pas une procédure de provisionnement sûre et ne doit pas être exécuté. Pour toute installation locale, un opérateur vérifie d'abord le serveur et la base visés, puis peut utiliser [ProvisionStorageTypes.sql](../Database/ProvisionStorageTypes.sql) après remplacement explicite des deux valeurs de confirmation. Le script ciblé n'a aucun `USE`; il ajoute uniquement les codes manquants, ne modifie pas les types existants identiques et annule l'ensemble en cas de conflit. Examiner les lignes déjà présentes et choisir explicitement une résolution avant de relancer. Ce script n'a pas été exécuté sur `LabStockDB`.

## Vérification d'intégration isolée

Ne jamais démarrer une API de test avec la connexion de développement par défaut : son journaliseur utilise aussi SQL Server dès le démarrage. Configurer `ConnectionStrings__DefaultConnection` **avant** de lancer l'API, ainsi que tout autre service utilisant la base, vers une base de test explicitement nommée. Vérifier le serveur et `DB_NAME()` sur la connexion effective, sans afficher de secrets. Les tests backend existants créent des bases isolées avec Entity Framework ; ils ne constituent pas à eux seuls une validation du navigateur. Contrôler tout `USE` avant d'exécuter un script, et ne jamais utiliser les exports de comptes ou credentials réels. Tester dans le navigateur HTTPS/CORS avec des comptes fictifs Admin et User, y compris deux versions concurrentes et la déconnexion. Ne supprimer qu'une base temporaire créée pour le test, après vérification de son nom et de son serveur.

Pour un parcours navigateur, créer d'abord une base au nom unique sur un serveur confirmé, installer son schéma avec des scripts DDL relus et n'y créer que des comptes fictifs. L'outil `LabStock.Setup` initialise le profil et l'Admin mais ne crée ni la base ni son schéma; les scripts d'export ne sont pas un substitut sûr. Vérifier la connexion cible directement, par exemple avec `sqlcmd -S <serveur-confirmé> -E -d <base-temporaire> -Q "SET NOCOUNT ON; SELECT CONVERT(nvarchar(128), SERVERPROPERTY('ServerName')), DB_NAME();"` avant l'initialisation et avant le démarrage de l'API. N'exécuter `ProvisionStorageTypes.sql` qu'après vérification de son contenu, du serveur et de cette base.

Lancer une instance dédiée, sans toucher à une API déjà active (profil `E2E`, ports distincts, origine CORS exacte). Fournir à cette instance un `appsettings.E2E.json` local exclu du dépôt avec `ConnectionStrings:DefaultConnection` vers la seule base temporaire et `Cors:AllowedOrigins` limité à `http://localhost:5174`; vérifier son statut Git avant le lancement. Ce même `DefaultConnection` est utilisé par le journaliseur SQL. Générer `Jwt__SecretKey` aléatoirement dans l'environnement du processus, sans l'écrire dans le dépôt ni la ligne de commande. Depuis `Backend`, démarrer avec :

```powershell
$env:DOTNET_ENVIRONMENT = 'E2E'
$env:ASPNETCORE_ENVIRONMENT = 'E2E'
$env:ASPNETCORE_URLS = 'https://localhost:7121'
$bytes = New-Object byte[] 48
[System.Security.Cryptography.RandomNumberGenerator]::Fill($bytes)
$env:Jwt__SecretKey = [Convert]::ToBase64String($bytes)
dotnet run --project .\LabStock.Api\LabStock.Api.csproj --no-launch-profile
```

Dans un autre terminal, démarrer Vite avec `VITE_API_URL=https://localhost:7121` sur `http://localhost:5174` (par exemple `npm run dev -- --host localhost --port 5174 --strictPort`). Vérifier le certificat HTTPS avant la connexion et confirmer à nouveau serveur/base côté API; ne pas réutiliser le processus ou la configuration habituelle sur `7120`, dont la cible peut être `LabStockDB`. Après le test, arrêter uniquement les processus dédiés à ce parcours, vérifier le nom et le serveur de la base créée pour celui-ci, puis supprimer cette seule base et le fichier de configuration local.

## Suite Organisation

Le domaine Organisation couvre désormais la consultation et la gestion des emplacements. La désactivation et la suppression des entrepôts ou emplacements ne sont pas disponibles; aucun de ces écrans n'offre ces actions. Ne pas importer de comptes ou credentials depuis les exports SQL.

## Navigation, responsive et accessibilité

La palette commune reprend le bleu de la sidebar, les surfaces blanches et les gris ardoise via des variables CSS ; les états erreur, réussite et danger gardent leurs couleurs sémantiques. Les textes, boutons, contours de champs et indicateurs de focus ont des contrastes renforcés.

La navigation authentifiée utilise une sidebar sans dépendance d'icônes externe : 256 px sur ordinateur, réductible à 80 px. Organisation est un groupe dépliable contenant le profil du laboratoire, les entrepôts et, pour Admin seulement, les utilisateurs. Le groupe et ses enfants exposent leur état actif ; les noms accessibles et l'accès clavier sont conservés en mode icônes. Mot de passe et Déconnexion restent séparés du groupe, y compris pendant le changement obligatoire. Le détail des emplacements reste dans le contexte de l'entrepôt et l'entrée Entrepôts demeure active. L'état réduit est une préférence temporaire en mémoire, pas une donnée de stockage navigateur.

Sur écran étroit, le menu s'ouvre sans masquer ni bloquer le contenu; Échap le ferme et rend le focus à son bouton. La navigation clavier suit l'ordre du document, les entrées exposent `aria-current`, et le bouton de réduction expose son libellé et son état. Organisation dans le fil d'Ariane est un contexte non cliquable. Une confirmation n'apparaît que si un brouillon modifié ou un résultat à vérifier existe ; refuser conserve l'écran et son état. Confirmer prévient que le brouillon ou l'état local sera perdu, sans rejouer une mutation. Les formulaires avertissent aussi avant abandon explicite d'un brouillon ; aucun message ne promet de conserver les données après démontage. Les pages déplacent le focus vers le titre; le détail des emplacements conserve le contexte de l'entrepôt consulté.

Les formulaires indiquent les champs obligatoires ou facultatifs, relient les erreurs de saisie au champ concerné et les dialogues de gestion des utilisateurs reçoivent le focus initial puis le rendent à leur déclencheur à la fermeture. Les actions sensibles sont visuellement distinctes des actions de consultation.

## Catalogue des produits

L’entrée Catalogue de la sidebar ouvre Produits pour les rôles Admin et User. La liste, les filtres par code/nom, type, catégorie et état, ainsi que la pagination, utilisent les routes Catalogue côté serveur. Les détails sont lisibles par les deux rôles ; créer et modifier sont réservés à Admin et restent soumis aux contrôles API.

Les fiches remplacent tous les champs éditables. Les champs facultatifs effacés sont transmis explicitement à `null`. L’unité de base devient immuable après création. Les quantités affichées et saisies sont des seuils de catalogue et jamais un stock réel. Les types, catégories, unités et fabricants sont chargés séparément des résultats paginés ; une réponse `200 []` est traitée comme une liste vide, et une erreur réseau/serveur reste une erreur.

Les quantités restent des chaînes décimales dans l’interface et utilisent `lossless-json` pour conserver exactement les nombres JSON entre réponse, affichage, édition et requête PUT. La validation autorise la plage `0` à `999999999999999.9999` avec au plus quatre décimales, saisies avec une virgule ou un point, sans arrondi. Les zéros initiaux sont normalisés avant la sérialisation JSON, sans conversion en `Number`. Les identifiants SQL `bigint` sont aussi conservés sous forme de chaînes et ne passent pas par `Number`. Tailwind CSS 3.4 est utilisé dans les nouveaux composants Catalogue ; son preflight est désactivé afin de préserver les resets et styles classiques des écrans existants. Les tokens Tailwind prolongent la palette bleue, les surfaces blanches, l’ardoise et les états sémantiques communs.

Les modifications de produit reprennent l’ETag fort exact du détail dans `If-Match`. Après `412` ou `428`, le brouillon est verrouillé contre une nouvelle sauvegarde jusqu’à relecture ; son remplacement par la version serveur exige une confirmation. Après une erreur réseau ou serveur à l’écriture, aucune mutation n’est rejouée : la création peut vérifier le code dans la liste et la modification peut relire le détail, tout en conservant le brouillon.

### Conversions d’unités et conditionnements

La fiche détail d’un produit contient les sections « Conversions d’unités » et « Conditionnements ». Admin peut créer, modifier et désactiver ; User peut consulter sans action d’écriture. Les requêtes utilisent les routes imbriquées `/api/products/{productId}/unit-conversions` et `/api/products/{productId}/packagings`. Les formulaires séparent clairement unité de base, unité alternative et conditionnement. Le facteur est expliqué comme « unités de base par unité alternative » : quantité de base = quantité alternative × facteur, et quantité alternative = quantité de base ÷ facteur.

`BaseUnitsPerUnit` reste une chaîne décimale lors du chargement, de l’édition et de la sauvegarde. La validation et le formatage ne passent pas par `Number`; `lossless-json` émet un nombre JSON décimal exact et préserve aussi les identifiants `bigint` au-delà de la précision entière sûre de JavaScript. Le maximum est `99999999999.99999999`, avec au plus huit décimales et sans arrondi.

Le détail conserve les conversions et conditionnements inactifs à titre historique. Aucune action de suppression n’est proposée. Une conversion ou un conditionnement désactivé et référencé peut être refusé par l’API ; une préférence active unique est appliquée transactionnellement par l’API. Il n’existe pas de RowVersion pour ces lignes : l’interface ne prétend pas détecter les modifications concurrentes périmées, et ne rejoue jamais automatiquement une mutation. Après un résultat réseau incertain, l’utilisateur doit relire l’état avant de décider explicitement de toute nouvelle tentative.

### Compositions versionnées de coffrets

La section « Composition du coffret » distingue les produits composants des conversions et des conditionnements. Admin peut préparer/modifier un brouillon et publier une version ; Admin et User peuvent consulter l’historique. La version courante publiée est signalée comme utilisable pour un nouveau parcours. Une nouvelle composition crée une version distincte et ne modifie pas les versions publiées antérieures.

Les quantités sont des chaînes décimales exactes dans l’unité de base du composant, avec une précision maximale de huit décimales correspondant à SQL `decimal(19,8)`. `lossless-json` conserve ces quantités et les identifiants `bigint` sans conversion en `Number` ni arrondi. Un composant ne peut apparaître qu’une fois dans une version ; les coffrets imbriqués ne sont pas pris en charge.

Les modifications et publications utilisent `If-Match` et un ETag fort. Après `412` ou `428`, le brouillon reste local jusqu’à relecture, puis une action explicite décide de le rattacher à l’ETag courant. Après résultat réseau incertain, l’interface ne rejoue aucune mutation ; elle permet de relire l’état avant toute décision manuelle. Une nouvelle ligne de commande de coffret fige la version publiée et ses composants ; modifier un brouillon sans remplacer la ligne conserve ce snapshot. Le détail distingue la composition enregistrée de celle actuellement publiée. Les commandes historiques restent consultables sans composition déduite rétroactivement ; lorsqu'une composition est maintenant pertinente, l'absence de snapshot est signalée et bloque la préparation.

La quantité commandée de coffrets et les quantités par coffret sont affichées séparément. Aucun total théorique de composants n'est calculé et aucune quantité n'est transformée en stock reçu. La réception ou l'ouverture future devra décider explicitement si les coffrets fractionnaires sont interdits ou comment leurs composants sont traités ; aucune décision de réception n'est implicite dans le snapshot.

Cette interface ne gère ni réception, ni lot, ni stock, ni mouvement, ni quarantaine ou ouverture du coffret. L’ouverture du coffret ne déclenche pas la stabilité des composants.

La mise en page s'adapte aux petits écrans et aux largeurs réduites par zoom, avec retour à la ligne des valeurs longues et des actions. Les vérifications automatisées couvrent les rôles, la sidebar réduite, le menu clavier, la navigation, le focus, les formulaires, les états d'erreur, les ETags, CSRF et la préservation des brouillons. Elles ne constituent pas un audit WCAG complet; contrôler aussi manuellement les contrastes, la lisibilité à 200 % et les interactions dans les navigateurs cibles. La procédure d'intégration isolée ci-dessus est nécessaire pour toute validation avec API réelle; ne pas lancer de mutations sur une instance dont la base n'a pas été confirmée comme temporaire.
