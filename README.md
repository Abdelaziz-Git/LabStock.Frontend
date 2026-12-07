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

## Profil du laboratoire

Depuis Organisation, « Consulter le profil » lit les données réelles : `Admin` et `User` peuvent les consulter, seul `Admin` voit le formulaire. L'autorisation est toujours vérifiée par le serveur. Un profil absent demande une initialisation locale par `LabStock.Setup`, jamais une création publique.

Le formulaire remplace les huit champs modifiables. Les champs obligatoires sont le code, le nom et le fuseau ; les champs facultatifs laissés vides sont envoyés à `null`. Les limites sont respectivement de 32, 200, 32, 200, 100, 300, 120 et 2 caractères ; les espaces périphériques sont refusés et le code pays contient exactement deux lettres ASCII. Le fuseau est saisi librement : aucune API de liste n'existe ici et seul SQL Server peut confirmer son nom exact dans `sys.time_zone_info`. Les erreurs retournées par le serveur restent la référence.

Le profil affiché et son ETag fort sont associés. Sans ETag accessible, la sauvegarde est désactivée : vérifier l'exposition CORS de `ETag`. Après un conflit `412`, une précondition `428` ou une sauvegarde au résultat incertain, la modification n'est pas rejouée. Une lecture de vérification affiche la dernière version sans toucher au brouillon ; l'utilisateur confirme explicitement avant de l'abandonner. Annuler restaure la version lue sans écrire ; si elle peut être périmée, une nouvelle lecture est nécessaire avant une autre modification.

## Utilisateurs

Depuis Organisation, seul un `Admin` voit « Gérer les utilisateurs ». La liste est paginée et filtrée côté serveur sur le prénom, le nom ou l'e-mail. Les vérifications d'autorisation restent effectuées par le serveur.

L'Admin peut créer un compte actif `Admin` ou `User` avec un mot de passe initial, activer ou désactiver un compte et réinitialiser le mot de passe d'un autre compte. Transmettre les mots de passe par un canal sécurisé distinct ; ils ne sont pas conservés par l'interface après fermeture du formulaire. **La création n'impose pas de changement obligatoire** du mot de passe initial. Une réinitialisation impose ce changement à la prochaine connexion, révoque les sessions et ne réactive pas un compte inactif. Pour son propre compte, l'Admin utilise le changement personnel.

La désactivation révoque immédiatement les sessions ; une réactivation ne les restaure pas. Le serveur protège le dernier administrateur actif et refuse la réactivation sans rôle valide. Après un résultat réseau incertain, l'interface ne rejoue pas la mutation et demande une lecture de vérification avant toute nouvelle tentative. La liste ne permet toutefois pas de savoir si un mot de passe a effectivement été réinitialisé ; l'Admin doit vérifier la situation par un canal approprié. En cas d'auto-désactivation incertaine, l'interface demande une vérification auprès d'un autre administrateur sans affirmer que la session serveur a été révoquée.

La modification des rôles après création et la suppression des comptes ne sont pas disponibles dans cette phase.

## Entrepôts

Depuis Organisation, Admin et User peuvent ouvrir « Consulter les entrepôts ». La liste filtre côté serveur par code ou nom et utilise les paramètres `page`, `pageSize` et `search` ; la réponse est `items`, `page`, `page_size` et `total_count`. Le code, le nom et l'état actif/inactif sont affichés, et le détail est relu par `GET /api/warehouses/{id}`. Les résultats d'une recherche ou page antérieure sont ignorés s'ils arrivent après une requête plus récente.

Seul Admin peut créer ou modifier. Le formulaire ne transmet que `code` et `name` : ces champs sont obligatoires, non blancs, sans espaces périphériques et limités respectivement à 32 et 200 caractères. Le serveur rattache la création au laboratoire actif ; un profil absent/inactif répond `409 laboratory_profile_unavailable`, et un code déjà pris répond `409 duplicate_code`. Les autres validations retournées par le serveur sont présentées dans le formulaire.

Le détail conserve le ETag fort exposé par CORS. La modification envoie exactement ce ETag dans `If-Match` et reçoit le DTO et le nouveau ETag. Sans ETag accessible, la sauvegarde est désactivée. `428` exige une nouvelle lecture ; après `412`, le brouillon est conservé et la dernière version peut être lue. L'abandon du brouillon exige une confirmation. Les erreurs `401`/`403`, CSRF et validation n'affichent pas de succès ; le serveur reste l'autorité sur les rôles.

Les mutations POST/PUT récupèrent un jeton CSRF récent et utilisent les cookies HttpOnly existants. Elles ne sont jamais rejouées automatiquement. Après erreur réseau (ou indisponibilité serveur), le résultat peut être inconnu : pour une création, l'interface demande une lecture filtrée par code avant de permettre une nouvelle tentative ; pour une modification, elle demande de relire le détail en conservant le brouillon. Aucune action de suppression, d'activation ou de désactivation n'est proposée. Les écrans d'emplacements et le provisionnement des types de stockage ne sont pas encore livrés.

## Vérification d'intégration isolée

Ne jamais démarrer une API de test avec la connexion de développement par défaut : son journaliseur utilise aussi SQL Server dès le démarrage. Configurer `ConnectionStrings__DefaultConnection` **avant** de lancer l'API, ainsi que tout autre service utilisant la base, vers une base de test explicitement nommée. Vérifier le serveur et `DB_NAME()` sur la connexion effective, sans afficher de secrets. Les tests backend existants créent des bases isolées avec Entity Framework ; ils ne constituent pas à eux seuls une validation du navigateur. Contrôler tout `USE` avant d'exécuter un script, et ne jamais utiliser les exports de comptes ou credentials réels. Tester dans le navigateur HTTPS/CORS avec des comptes fictifs Admin et User, y compris deux versions concurrentes et la déconnexion. Ne supprimer qu'une base temporaire créée pour le test, après vérification de son nom et de son serveur.

## Suite Organisation

Les emplacements ne sont pas encore des écrans opérationnels. Avant de livrer leur gestion, faire provisionner les types de stockage de manière contrôlée dans la base ciblée et décider des règles métier nécessaires. Ne pas importer de comptes ou credentials depuis les exports SQL.
