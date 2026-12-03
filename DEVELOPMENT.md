# Développer Atrium localement

Cette première tranche inclut projets avec ou sans liens manuels, epics, backlog, tableau, critères de fin, revue humaine facultative historisée, mémoire et compte rendu. L’interface et l’API partagent un stockage PostgreSQL. GitHub, les notifications, l’identité et les droits par acteur, ainsi que l’accès Alix/MCP restent à implémenter.

## Démarrage

1. Installer Node.js 22.12+ (ou 24), npm et Docker Compose.
2. Exécuter npm ci, puis copier .env.example en .env. Remplir ATRIUM_ACCESS_KEY avec un secret aléatoire de 24 caractères ou plus, par exemple généré avec openssl rand -hex 32.
3. Démarrer la base avec docker compose up -d --wait, puis appliquer les migrations avec npm run db:migrate.
4. Exécuter npm run dev:api et npm run dev:web dans deux terminaux. Ouvrir http://127.0.0.1:5173 et saisir la clé. La clé reste en mémoire dans l’onglet, jamais dans le stockage local du navigateur.

Le serveur écoute sur localhost. La clé unique est un garde-fou de développement mono-utilisateur, pas un système multi-utilisateur : ne pas exposer cette instance telle quelle sur Internet. La base Compose n’écoute que sur localhost ; ses identifiants sont destinés au développement.

## Vérifications

- npm run typecheck : API, front et tests.
- npm run build : compilation NestJS et build Vite.
- npx playwright install chromium : navigateur pour les tests locaux ; ou CHROMIUM_PATH pour un Chromium déjà installé.
- npm test : lance l’API et Vite sur localhost avec PostgreSQL embarqué éphémère (PGlite), applique les mêmes migrations et vérifie le parcours web et les contraintes de l’API sans utiliser de données existantes.

Modifier web/theme.css pour ajuster les rôles visuels. Les composants consomment les couleurs sémantiques Tailwind ; le mode clair montre une seconde palette sans dupliquer les composants.

