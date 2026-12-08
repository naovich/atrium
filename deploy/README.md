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

Préparer l’environnement GitHub Actions `production` limité à `main`. Y créer
les variables `ATRIUM_SSH_HOST` et `ATRIUM_SSH_USER`, ainsi que les secrets
`ATRIUM_SSH_KEY` et `ATRIUM_SSH_KNOWN_HOSTS`. La clé privée doit être dédiée à
Atrium. Vérifier la clé d’hôte du serveur via un canal déjà authentifié avant de
l’enregistrer. Ne pas utiliser une nouvelle clé d’hôte découverte sans vérification.

Installer une fois `compose.production.yaml` (mode 600, propriétaire root)
dans `/srv/apps/atrium` (mode 700, root). Installer les deux scripts versionnés
avec mode 755 et propriétaire root, sous les noms suivants :

- `deploy-ssh-entry.sh` → `/usr/local/sbin/atrium-deploy-ssh` ;
- `deploy-from-github.sh` → `/usr/local/sbin/atrium-deploy`.

Créer le compte dédié `atrium-deploy` sans accès direct au socket Docker, avec
une clé SSH dédiée dans `authorized_keys` préfixée par
`restrict,command="/usr/local/sbin/atrium-deploy-ssh"`. Vérifier le fichier
sudoers via `visudo` avec pour seule délégation :
`atrium-deploy ALL=(root) NOPASSWD: /usr/local/sbin/atrium-deploy ""`.
La chaîne `""` signifie que la commande ne prend aucun argument. Le script
SSH vérifie `SSH_ORIGINAL_COMMAND` avant sudo ; le script root vérifie le
compte appelant, puis tire le digest exact, lance Compose et vérifie l’état.
Conserver le dernier digest, la configuration Compose installée et une
sauvegarde PostgreSQL testée avant les mises à niveau du schéma.
