# Développer Atrium localement

Cette première tranche inclut projets avec ou sans liens manuels, epics, backlog, tableau, critères de fin, revue humaine facultative historisée, mémoire et compte rendu. L’interface et l’API partagent un stockage PostgreSQL. Un serveur MCP local expose les opérations de suivi avec des droits par projet. GitHub, les notifications, l’authentification multi-utilisateur et la connexion de l’Alix de ce chat à une instance hébergée restent à implémenter.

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


## Connecter un client MCP local

1. Créer le projet à partager et noter son identifiant (dans la réponse de l’API propriétaire).
2. Générer un secret aléatoire distinct de la clé propriétaire et calculer son empreinte SHA-256. Ajouter dans .env une variable ATRIUM_AGENT_CREDENTIALS contenant un tableau JSON : un objet par assistant, avec name, role (reader ou editor), projectIds (liste d’UUID autorisés) et sha256 (l’empreinte hexadécimale, pas le secret).
3. Recompiler et redémarrer l’API. Configurer le client pour démarrer la commande node avec le chemin absolu de dist/api/mcp/main.js, et définir dans son environnement ATRIUM_MCP_TOKEN (le secret de cet assistant) et ATRIUM_API_ORIGIN (par défaut http://127.0.0.1:3000). Ne jamais mettre ces secrets dans Git ou dans le front.
4. Appeler list_projects, puis read_project ou project_report. Un assistant editor peut créer/modifier un epic ou une tâche et consigner un résultat. Le nom d’auteur de ses entrées mémoire est attribué côté serveur. Un assistant reader ne peut rien modifier. Les deux ne voient que les projets autorisés et ne peuvent pas ajouter une revue humaine.

Ce transport MCP est local (stdio). Il ne signifie pas que ce chat est déjà connecté à Atrium. Le pilote réel demandera une instance accessible et une connexion autorisée ; l’application locale n’est pas à publier telle quelle.
