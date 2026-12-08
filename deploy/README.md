# Atrium sur un serveur privé
Utiliser **compose.production.yaml seul**. Ni PostgreSQL ni NestJS ne publient
de port hôte. Nginx est seul point d’entrée HTTPS, via le réseau de proxy existant.
Une seule instance applicative est prévue : les sessions expirent après huit heures
ou au redémarrage, et les clés IA sont dans un registre persistant atomique.
Ne pas activer l’accès local sur le serveur.

## Préparer puis valider
1. Créer le DNS de l’origine retenue, obtenir le certificat HTTPS avant d’activer
   le site. Adapter le modèle Nginx, vérifier avec `nginx -t`, puis recharger.
2. Préparer `.env.production` (mode 600) avec `ATRIUM_IMAGE` (image du commit
   validé), `ATRIUM_PUBLIC_ORIGIN`, `ATRIUM_OWNER_NAME` et un
   `POSTGRES_PASSWORD` hexadécimal aléatoire de 32 octets.
3. Générer séparément une clé propriétaire hexadécimale minuscule aléatoire de 32 octets,
   la garder dans un coffre et enregistrer seulement son SHA-256 (sans compter
   un retour à la ligne) dans `secrets/owner.sha256`. Initialiser
   `state/agent-keys.json` avec `[]` si le fichier n’existe pas.
   Le conteneur utilise UID 1000 : le fichier du propriétaire doit être lisible
   uniquement par UID 1000, et `state/` et son fichier doivent lui appartenir
   (modes 700 / 600). Ne jamais committer ces fichiers ni journaliser les clés.
4. Si les données du Mac doivent suivre : sauvegarder la source avec `pg_dump`,
   restaurer dans une base de destination vierge **avant** de lancer l’app et
   ses migrations, puis comparer projets, tâches, brouillons et historiques.
   La configuration et les clés d’une intégration GitHub ne sont pas incluses
   automatiquement : valider leur portage séparément. Éviter les écritures sur
   les deux instances pendant la bascule. Ne rien supprimer sur le Mac.
5. Contrôler `docker compose --env-file .env.production -f compose.production.yaml config --quiet`
   puis démarrer et vérifier les services. Sans session, le portefeuille doit
   être inaccessible. Avec la session propriétaire, créer une clé de test sur
   un projet de test, vérifier sa portée, la révoquer et vérifier son refus.

## Connecter un assistant
Dans le portefeuille, ouvrir **Clés des assistants IA**. Nommer l’assistant,
choisir lecture ou modification et les projets autorisés. Copier la clé à
sa création, puis la conserver dans le coffre du client. L’assistant utilise
l’API HTTPS avec `Authorization: Bearer …`, ou le pont MCP existant avec
`ATRIUM_API_ORIGIN` et `ATRIUM_MCP_TOKEN`. Les clés n’ouvrent pas la session web
et ne peuvent ni gérer d’autres clés, ni lire les brouillons du propriétaire.
Les modifications de tickets conservent le nom et le type IA dans l’historique.
En cas de perte, révoquer et créer une nouvelle clé ; le secret n’est pas récupérable.
Sauvegarder et chiffrer le registre et PostgreSQL séparément.

## Déploiements suivants depuis GitHub Actions
Un push sur `main` lance les vérifications, puis **Déployer Atrium** démarre si la CI du commit réussit.
Le workflow publie l’image par SHA dans GHCR et transmet son **digest** au VPS.
Il ne reçoit ni les données, ni la configuration d’Atrium, ni sa clé propriétaire.
La publication GHCR est automatique. Le job qui contacte le VPS reste désactivé
si la variable du dépôt `ATRIUM_AUTO_DEPLOY_ENABLED` ne vaut pas `true`. Ne
l’activer qu’une fois le DNS, le TLS, la configuration et la restauration initiale prêts.

Configurer les secrets `SSH_HOST`, `SSH_USER`, `SSH_KEY` et
`SSH_KNOWN_HOSTS` dans l’environnement GitHub **production**, limité à `main`.
Les secrets du même nom présents au niveau du dépôt restent inchangés.
Épingler la clé d’hôte du serveur via un canal déjà authentifié et utiliser
exclusivement le compte dédié `atrium-deploy` sans groupe Docker, avec clé à
commande forcée `/usr/local/sbin/atrium-deploy-ssh` et option OpenSSH `restrict`.

Installer une fois la configuration dans `/opt/atrium-managed` (mode 700,
root), indépendamment du frontend provisoire. Préparer `compose.production.yaml`,
`.env.production` et `atrium.nginx.conf` (config HTTPS du domaine, mode 600,
root), puis l’empreinte utilisateur et le registre de clés selon les étapes
ci-dessus. Aucun contenu du Mac n’est requis pour une base vide. Le frontend
provisoire doit déjà être servi par un fichier régulier
`/root/docker/nginx/conf.d/atrium.conf` : c’est lui que le workflow remplace
après avoir vérifié l’application. Conserver le certificat et la route ACME.

Installer les deux scripts versionnés avec mode 755 et propriétaire root :
- `deploy-ssh-entry.sh` vers `/usr/local/sbin/atrium-deploy-ssh` ;
- `deploy-from-github.sh` vers `/usr/local/sbin/atrium-deploy`.

Donner au seul compte dédié la règle sudoers
`atrium-deploy ALL=(root) NOPASSWD: /usr/local/sbin/atrium-deploy ""`.
Valider avec `visudo`. La chaîne `""` signifie que la commande ne prend aucun
argument. Le script tire le digest, lance Compose et ne bascule Nginx qu’après
le contrôle local de l’application. Il préserve le précédent vhost pour rollback.
