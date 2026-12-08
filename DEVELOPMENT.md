# Développer Atrium localement

Cette première tranche inclut projets avec ou sans liens manuels, epics, backlog, tableau, critères de fin, revue humaine facultative historisée, mémoire et compte rendu. L’interface et l’API partagent un stockage PostgreSQL. Un serveur MCP local expose les opérations de suivi avec des droits par projet. L’intégration GitHub en lecture seule et les alertes dans Atrium sont disponibles. Les accès nominatifs humains et IA sont provisionnés par le propriétaire ; les notifications externes restent à implémenter.

## Démarrage

1. Installer Node.js 22.12+ (ou 24), npm et Docker Compose.
2. Exécuter npm ci, puis copier .env.example en .env. Remplir ATRIUM_ACCESS_KEY avec un secret aléatoire de 24 caractères ou plus, par exemple généré avec openssl rand -hex 32.
3. Démarrer la base avec docker compose up -d --wait, puis appliquer les migrations avec npm run db:migrate.
4. Exécuter npm run dev:api et npm run dev:web dans deux terminaux. Ouvrir http://127.0.0.1:5173 et saisir la clé. La clé reste en mémoire dans l’onglet, jamais dans le stockage local du navigateur.

Le serveur écoute sur localhost. La clé propriétaire est un garde-fou de développement, pas un système multi-utilisateur : ne pas exposer cette instance telle quelle sur Internet. La base Compose n’écoute que sur localhost ; ses identifiants sont destinés au développement.

## Vérifications

- npm run typecheck : API, front et tests.
- npm run build : compilation NestJS et build Vite.
- npx playwright install chromium : navigateur pour les tests locaux ; ou CHROMIUM_PATH pour un Chromium déjà installé.
- npm test : lance l’API et Vite sur localhost avec PostgreSQL embarqué éphémère (PGlite), applique les mêmes migrations et vérifie le parcours web, les contraintes de l’API et un passage de relais MCP sans utiliser de données existantes.

Modifier web/theme.css pour ajuster les rôles visuels. Les composants consomment les couleurs sémantiques Tailwind ; le mode clair montre une seconde palette sans dupliquer les composants.


## Connecter un client MCP à l’instance de développement

1. Créer le projet à partager et noter son identifiant (dans la réponse de l’API propriétaire).
2. Générer un secret aléatoire distinct de la clé propriétaire et calculer son empreinte SHA-256. Ajouter dans .env une variable ATRIUM_AGENT_CREDENTIALS contenant un tableau JSON : un objet par assistant, avec name, role (reader ou editor), projectIds (liste d’UUID autorisés) et sha256 (l’empreinte hexadécimale, pas le secret).
3. Recompiler et redémarrer l’API. Configurer le client pour démarrer la commande node avec le chemin absolu de dist/api/mcp/main.js, et définir dans son environnement ATRIUM_MCP_TOKEN (le secret de cet assistant) et ATRIUM_API_ORIGIN (par défaut http://127.0.0.1:3000). Ne jamais mettre ces secrets dans Git ou dans le front.
4. Appeler list_projects, puis read_project ou project_report. Un assistant editor peut créer/modifier un epic ou une tâche et consigner un résultat. Le nom d’auteur de ses entrées mémoire est attribué côté serveur. Un assistant reader ne peut rien modifier. Les deux ne voient que les projets autorisés et ne peuvent pas ajouter une revue humaine.

Le processus MCP est local (stdio), mais l’API peut être distante via HTTPS. Pour l’instance hébergée et la création des clés depuis l’interface, voir [Assistants IA](README.md#assistants-ia). Ne pas exposer l’instance de développement.

## Comptes humains nominatifs (instance privée)

Un propriétaire peut provisionner un accès humain individuellement sans exposer
le mode local. Ajouter à `ATRIUM_HUMAN_CREDENTIALS` un tableau JSON contenant un
objet par personne : `name` (unique), `role` (`reader` ou `editor`),
`projectIds` (UUID des projets autorisés), `sha256` (empreinte hexadécimale d’un
jeton aléatoire individuel). Générer chaque jeton par exemple avec
`openssl rand -hex 32`, le communiquer via un canal sûr et n’enregistrer que
son empreinte au serveur (sans retour à la ligne lors du hachage). Révoquer un
compte en retirant l’entrée et en redémarrant l’API ; ne pas réutiliser un secret
d’assistant ou la clé propriétaire. Le jeton reste en mémoire dans le client,
jamais dans le stockage navigateur. Pour un accès distant, utiliser une instance
privée, avec HTTPS et un contrôle d’accès réseau ; le mode loopback sans clé
reste réservé au Mac local.

Un lecteur ne fait aucune écriture. Un éditeur humain peut modifier le contenu
des projets autorisés, leurs épiques et tickets, écrire dans la mémoire et
consigner une revue humaine. Le serveur fixe l’auteur de la revue/mémoire et
l’acteur du journal des tickets. L’archivage, le changement de parent, les
dépendances, GitHub et les réglages d’alertes restent réservés au propriétaire.
Les droits ne s’étendent pas aux sous-projets ni aux dépendances. Les jetons IA
demeurent distincts et ne peuvent pas consigner de revue humaine. La création
des comptes est administrée, sans inscription publique ni récupération
automatique de jeton.

Pour éditer un projet, une épique ou un ticket, passer `expectedRevision`,
copié depuis `revision` dans le dernier GET précédant l’édition. Le front et
les outils MCP embarqués l’utilisent : un écrit concurrent est rejeté (HTTP
409) et ne remplace pas le texte enregistré. L’absence de révision est refusée
aux comptes humains (HTTP 428). Les appels directs historiques du propriétaire
et des assistants sans révision restent compatibles ; migrer ces clients vers
le champ avant de compter sur la protection concurrente pour tous les accès.
`revision` n’est pas le champ `version` du livrable.

## Relier GitHub (facultatif)

1. Dans la fiche d’un projet, ouvrir Activité Git et relier un dépôt (propriétaire/nom) et une branche de référence.
2. Cliquer sur Synchroniser pour charger jusqu’à dix commits de la branche, dix PR récentes et dix exécutions Actions. Pour un dépôt privé, configurer au serveur GITHUB_READ_TOKEN avec un accès en lecture aux contenus, aux pull requests et aux actions du dépôt. Ne pas mettre ce jeton dans le front ni dans Git.
3. Pour la mise à jour automatique, configurer un webhook JSON GitHub pointant vers /api/webhooks/github sur une instance HTTPS autorisée. Configurer le même secret aléatoire côté serveur (GITHUB_WEBHOOK_SECRET) et côté GitHub. Événements : push, pull_request, workflow_run et, si nécessaire, check_run. Une API lancée uniquement sur localhost ne reçoit pas les notifications de GitHub.
4. Dans Alertes, activer les événements à suivre. Les nouveaux blocages, décisions attendues et échecs CI reçus sont enregistrés dans l’application. Les alertes ne sont pas envoyées par e-mail ou dans ChatGPT. L’import manuel historique n’envoie pas d’alertes. Désactiver le suivi à tout moment en décochant ses options.

Références : [événements GitHub](https://docs.github.com/en/webhooks/webhook-events-and-payloads) et [validation des signatures](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries).

## Pilote privé avec Docker Compose

Depuis un clone, préparer .env comme ci-dessus, puis lancer :

~~~sh
docker compose -f compose.yaml -f compose.app.yaml up -d --build --wait
~~~

L’interface et l’API sont disponibles au même endroit sur http://127.0.0.1:3000. Le conteneur applique les migrations au démarrage et le volume PostgreSQL reste en place au redémarrage. Cette composition est prévue pour un pilote local : ne pas publier le port directement sur Internet ni réutiliser ses identifiants PostgreSQL en production. Une mise en ligne nécessite un hôte approuvé, TLS et une politique d’accès adaptée.

### Pilote sans clé et connexion GitHub

Ajouter `-f compose.local.yaml` à la commande Compose ci-dessus pour activer le mode de développement intégré sans clé sur `127.0.0.1` seulement. Ne pas publier ce mode ni le placer derrière un proxy. Les jetons des assistants demeurent séparés.

Dans le portefeuille ou l’onglet Activité Git, cliquer sur **Connecter GitHub**, valider la création de l’application privée sur GitHub puis revenir dans Atrium. Cliquer sur **Autoriser les dépôts** et choisir **All repositories** pour permettre la lecture de tous les dépôts du compte choisi. Aucun dépôt n’est importé avant d’être relié et synchronisé. L’accès se limite à Contents, Pull requests et Actions en lecture seule. Le serveur stocke la clé de l’application dans un volume privé, sans afficher ni demander de jeton personnel. Les notifications GitHub entrantes ne sont pas activées par ce pilote local.

### Historique des tickets

Les créations, modifications, transitions et revues sont journalisées par le serveur. Le changement et sa trace sont écrits ensemble. En pilote local, `ATRIUM_LOCAL_OWNER_NAME` donne un nom d’affichage aux actions locales, sans constituer une authentification personnelle. En mode protégé, une clé propriétaire est indiquée comme telle ; les assistants sont identifiés par leurs identifiants autorisés. Le journal est disponible en lecture via `GET /api/projects/:projectId/tasks/:taskId/history?page=0` ou l’outil MCP `read_task_history`. Les anciens événements ne sont pas reconstitués.

### Reprise, comptes rendus et export

- Sur la fiche projet, **Compte rendu** montre la dernière action connue, les résultats validés et leurs preuves, les blocages, les décisions attendues et les prochaines étapes. Les notes ne constituent pas une validation. Le portefeuille permet de consulter ces vues pour les projets actifs accessibles.
- L’API REST expose les rapports instantanés `GET /api/projects/report` (portefeuille) et `GET /api/projects/:projectId/report`. Pour conserver un compte rendu horodaté, envoyer `POST /api/projects/:projectId/reports` avec `{"title":"Bilan de livraison"}` ; le serveur calcule le rapport courant et n’enregistre pas les relations vers d’autres projets. Consulter ensuite `GET /api/projects/:projectId/reports` et `GET /api/projects/:projectId/reports/:reportId`. Les outils MCP correspondants sont `portfolio_report`, `project_report`, `save_project_report`, `list_saved_reports` et `read_saved_report`.
- **Corriger la note** conserve l’auteur original, enregistre l’ancienne version avec l’auteur de la correction et refuse les formulaires obsolètes (HTTP 409 ; recharger la note). Les outils MCP `update_memory` et `read_memory_history` emploient les mêmes droits.
- **Exporter en JSON** télécharge les données visibles du projet (fiche, épiques, tickets, revues et mémoire courante), sans jeton ni configuration secrète. L’export est également disponible via l’API `GET /api/projects/:projectId/export` et l’outil MCP `export_project`.

## Suivis ciblés et rapports programmés

Dans **Alertes**, les préférences générales restent indépendantes des suivis ciblés.
Le propriétaire peut suivre une tâche (nouveau blocage, décision ou passage à Terminé),
une PR (changement d’état), une vérification CI importée (résultat), ou une échéance.
La sélection d’une PR ou d’une vérification se fait à partir des événements Git déjà
importés du projet. Les changements suivants deviennent visibles via synchronisation
ou webhook ; aucune interrogation GitHub supplémentaire n’est déclenchée par le suivi.
Un suivi démarre à l’état déjà connu et peut être retiré ; une échéance alerte une seule
fois. Les alertes restent internes à Atrium.

Depuis le **Portefeuille**, le propriétaire peut programmer un rapport interne couvrant
plusieurs projets actifs. La première date est explicite et la cadence est de 24 h
ou 7 jours (intervalle absolu, pas de correction automatique pour le changement
d’heure). La base de données garde le dernier résultat et la prochaine exécution.
Si le serveur est arrêté, le rapport est produit au redémarrage, sans dupliquer tous
les rapports manqués. Les projets archivés ne figurent pas dans les rapports futurs.
Le propriétaire peut arrêter une programmation ; le dernier résultat reste lisible.
Aucune notification externe ni livraison de rapport hors de l’application n’est activée.

### Issues et preuves de livraison

- Une nouvelle GitHub App demande la permission `Issues: read`, en plus des permissions de lecture existantes. Pour une installation créée sans cette permission, la synchronisation principale continue. Si nécessaire, un propriétaire peut activer **Issues / Read-only** dans les paramètres de l’application GitHub et accepter les nouvelles permissions de l’installation ; Atrium ne modifie aucun droit à distance. Ajouter l’événement `issues` au webhook *seulement* si un webhook HTTPS est déjà autorisé.
- La synchronisation lit les dernières issues (jusqu’à vingt entrées GitHub, pull requests exclues), conserve leur état et ne les transforme pas en tickets Atrium. L’absence de permission de lecture est signalée à part.
- Les liens de commits, PR, Actions et checks insérés dans **Preuve de validation** d’un ticket sont rattachés aux activités synchronisées. Le code exact du ticket dans le titre d’un commit ou d’une PR suffit aussi à les rattacher. Pour un lien HTTPS externe, utiliser `Test : https://…` ou `Aperçu : https://…`. Ces liens ne sont pas ouverts automatiquement.
- Dans **Activité Git → Preuves Git et livraison**, un état Git non observé reste non vérifié. Un commit observé sur la branche suivie, une PR fermée sans fusion et une CI en échec sont trois faits indépendants ; aucun ne marque automatiquement le ticket livré.

### Tester sur un vrai PostgreSQL

Le job CI **postgres-integration** lance exactement la même suite Playwright avec un PostgreSQL 17 jetable. Pour le reproduire, définir `ATRIUM_TEST_POSTGRES_URL` vers une **base dédiée vierge** avant `npm test` : les migrations et les données de test s’appliquent à cette base. Sans cette variable, l’exécution utilise PGlite. Pour éviter des conflits locaux, définir `ATRIUM_TEST_API_PORT` et `ATRIUM_TEST_WEB_PORT`.

## Relier GitLab.com en lecture seule (ATR-802)

Dans **Activité Git**, sélectionner **GitLab** et renseigner le chemin du projet
tel que `groupe/sous-groupe/projet`, puis sa branche de référence. Lier le dépôt
ne lance aucun appel externe ; **Synchroniser** lit les dix derniers commits de
la branche, dix merge requests et dix pipelines récents du projet. Les
merge requests et pipelines non accessibles ou temporairement indisponibles
sont signalés dans l’interface ;
ne pas confondre un résultat partiel et un projet sans activité.

Les données publiques peuvent être lues sans jeton. Pour un projet privé,
configurer `GITLAB_READ_TOKEN` côté serveur, idéalement un jeton de projet
`read_api` avec le rôle minimal nécessaire. Ne pas saisir le jeton dans le
navigateur ni le versionner. Seul `https://gitlab.com` est utilisé : ni hôte
personnalisable, ni redirection, ni écriture chez le fournisseur. Pas de webhook
GitLab, d’alertes poussées GitLab, d’import des issues GitLab ni de serveur
auto-hébergé dans ce lot.

Le contrat `EvidenceSource` transforme les observations du fournisseur en
`EvidenceObservation` (type, état, référence, URL canonique et date) avant
l’enregistrement commun. Le dépôt est identifié par projet, fournisseur et
chemin ; un événement est dédupliqué par dépôt et identifiant fournisseur.
Une observation ne fait pas évoluer automatiquement le statut d’un ticket.
Les appels historiques `/api/projects/:id/github` acceptent un champ facultatif
`provider` ; son absence conserve GitHub pour les clients existants.

Les tests isolés n’utilisent aucune clé réelle : `npm run build && npm run
test:unit` (adaptateur, relance du sync et isolation GitHub/GitLab) et `npm test
-- tests/gitlab.spec.ts` (sélection du fournisseur dans le navigateur).

Références : [commits GitLab](https://docs.gitlab.com/api/commits/),
[merge requests](https://docs.gitlab.com/api/merge_requests/),
[pipelines](https://docs.gitlab.com/api/pipelines/) et
[jetons de projet](https://docs.gitlab.com/api/project_access_tokens/).
