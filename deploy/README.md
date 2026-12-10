# Déployer Atrium en production

Le dépôt et GitHub Actions sont le seul chemin de livraison : **ne jamais se
connecter au VPS à la main**, copier le code source, lancer Docker à distance
hors du workflow, ni administrer Nginx, DNS, certificats, permissions ou clés
depuis le travail de développement. Ces opérations relèvent de l’admin serveur.

## Avant d’autoriser le premier déploiement

L’admin doit confirmer que la pile et son volume actif ont terminé leur
migration vers `/srv/apps/atrium`. Sans cette confirmation,
`ATRIUM_SERVER_MIGRATION_CONFIRMED` doit rester désactivée. Le job ne contacte
le VPS que si cette variable **et** `ATRIUM_AUTO_DEPLOY_ENABLED` valent `true`.
Ne pas déclencher le déploiement ou définir le feu vert à la place du propriétaire.

Contrat remis par l’admin :
- `/srv/apps/atrium` appartient à `deploy`. Il contient le Compose déjà en
  service et un fichier `.env.production` (prioritaire) ou `.env`,
  de mode 600, propriétaire `deploy`. Le workflow ne modifie aucun des deux
  fichiers de secrets.
- Le nom de projet est `atrium-production`. Le service PostgreSQL existant
  doit monter le volume `atrium-production_pgdata`. Aucun changement de nom,
  aucune recréation de volume ni migration depuis le Mac.
- `secrets/owner.sha256` est lisible par l’UID 1000 dans le conteneur et monté
  en lecture seule. `state/` appartient à l’UID 1000. Aucun fichier ne
  doit être détenu par root dans le dossier du projet.
- Les secrets GitHub du dépôt `SSH_HOST`, `SSH_USER`, `SSH_KEY` et
  `SSH_KNOWN_HOSTS` sont provisionnés par l’admin. Le compte est `deploy`,
  déjà membre du groupe Docker ; aucune élévation de privilèges n’est utilisée.
  La clé doit être dédiée à cette CI, sans tunnel ni redirection de ports.
- Le reverse proxy joint `atrium-app:3000` via `nginx_default`. L’admin garde
  la main sur Nginx et les certificats. Le workflow ne touche jamais au proxy.
  Lui signaler toute évolution d’alias, de port, d’en-têtes ou de limite d’envoi.

## Déploiement d’un commit validé

Après une CI verte du dernier push de `main`, GitHub publie l’image GHCR
`ghcr.io/naovich/atrium:<SHA>`. Le job suivant, si activé, transfère
uniquement le fichier Compose candidat au serveur, avec la clé d’hôte
épinglée, et exécute le script versionné via SSH sans l’installer sur le VPS.

Le script :
1. Vérifie le répertoire, le projet Compose, le fichier d’environnement, la
   présence du volume PostgreSQL existant et l’image précédente, si l’app tourne.
   Une pile arrêtée peut redémarrer : le workflow vérifie en lecture seule que
   le volume contient déjà une base PostgreSQL 17, puis démarre la base si nécessaire.
2. Prend une sauvegarde privée PostgreSQL avant tout redémarrage ou migration
   et vérifie que son catalogue est lisible par `pg_restore`. Les sauvegardes
   se trouvent dans `~/backups/atrium` (cinq dernières après succès ; conservées
   en cas d’échec). L’admin reste responsable des tests de restauration et des
   sauvegardes hors serveur.
3. Tire l’image par SHA, vérifie le digest produit par GitHub et lance Compose
   sans build. Le tag et le digest appliqués sont consignés dans
   `.atrium-release.env`, un fichier non secret distinct de l’env administré.
4. Vérifie la disponibilité HTTPS de l’API et le refus d’un accès anonyme.
   Si le démarrage ou ce contrôle échoue, retente, si l’application tournait avant le déploiement, une fois avec l’ancienne
   image de l’app. Une migration SQL peut rendre l’ancienne image incompatible :
   le job reste en échec, et **aucune restauration de base n’est automatique**.
   Contacter l’admin si l’app ne revient pas en état sain.

Pour connecter une IA à l’instance, voir [Assistants IA](../README.md#assistants-ia).

## Secours sans GitHub Actions

Si GitHub Actions ne peut pas s’exécuter (par exemple un blocage de facturation),
le propriétaire peut, **avec son accord explicite à chaque fois**, lancer
`deploy/deploy-from-mac.sh` depuis une copie propre de `main` sur sa machine.
Le script construit et publie l’image du commit exact sur GHCR, puis exécute
le même `deploy-from-github.sh` via SSH sous le compte `deploy` : mêmes
vérifications, même sauvegarde PostgreSQL avant migration, même contrôle et
même retour à l’image précédente en cas d’échec.

Prérequis : Docker avec `buildx`, `jq`, une clé SSH autorisée pour
`deploy@<hôte>`, la clé d’hôte déjà connue dans `~/.ssh/known_hosts`, et un jeton
GitHub `write:packages`. Variables : `ATRIUM_SSH_HOST`, `GHCR_TOKEN`, et au besoin
`ATRIUM_SSH_KEY` et `GHCR_USER`. Le jeton reste dans l’environnement ; il n’est
jamais écrit dans le dépôt.
