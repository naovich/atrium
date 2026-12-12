# Atrium

**Tous tes projets au même endroit, avec ou sans Git.**

Atrium centralise le suivi des projets, leur backlog et leur mémoire. Le but : comprendre ce qui est fait, ce qui bloque et quelle est la prochaine action, puis reprendre le travail sans dépendre de l’historique d’un chat.

## Périmètre du MVP

- **Portefeuille et fiche projet** : chaque projet a une description globale (objectif, public, raison d’être et périmètre), une prochaine action et des liens utiles. Un projet peut exister sans dépôt ou être lié à un ou plusieurs dépôts.
- **Backlog par epics** : les epics regroupent les tâches par objectif. Le backlog sert à organiser et prioriser ; le tableau montre l’avancement des mêmes tâches.
- **Backlog** : une tâche en statut backlog est une idée gardée pour plus tard, pas encore prise en ticket ; un epic (US) entier peut aussi être « au backlog ». Ces éléments restent hors du tableau (sauf sur demande), des comptes de tickets et des comptes rendus ; ils ne bloquent pas la clôture d’un epic. Prendre une tâche en ticket engage son epic.
- **Tâches et revues** : à faire → en cours → en revue IA → terminé si les critères de fin sont remplis. La revue humaine est facultative et suivie séparément : auteur, date, remarques et, s’il existe, commit relu. Sans Git, les preuves peuvent aussi être des documents, liens ou comptes rendus.
- **Revue IA** : pendant la phase « En revue IA », une IA consigne sa revue (verdict, version relue, notes, captures) avec l’outil MCP `record_ai_review` ou `POST /api/projects/{projet}/tasks/{ticket ou code}/reviews`. Elle est enregistrée comme revue IA, sous le nom de l’assistant, et ne remplit jamais le badge de la revue humaine. Si l’assistant relecteur a lui-même mené le ticket, elle est marquée « Auto-revue ». Une IA ne termine un ticket, quelle que soit sa phase, qu’avec une revue IA approuvée de la version actuelle consignée pendant le cycle en cours, et ne crée jamais un ticket directement terminé ; « changements demandés » renvoie le ticket En cours. Une personne peut toujours terminer un ticket sans revue.
- **Consignes IA par phase** : sur la fiche projet, un texte par phase (backlog, à faire, en cours, en revue IA, terminé) dit à l’IA quoi faire, par exemple « en revue IA, lancer l’app, cliquer réellement sur les éléments et joindre des captures ». Un ticket peut ajouter ses propres consignes. L’IA les reçoit (`guidance`) quand elle lit un ticket ou change sa phase, et peut les écrire elle-même. Avec « Capture exigée », une IA ne peut terminer un ticket qu’après avoir joint une image (au ticket ou à sa revue IA) pendant sa revue IA ; une personne garde la main.
- **Mémoire par projet** : conserver les décisions et leurs raisons, les pistes déjà essayées, les blocages et le contexte de reprise dans PostgreSQL.
- **Intégration GitHub facultative** : ajouter à l’activité les commits, pull requests et résultats CI. L’absence de Git ne désactive aucune des fonctions de suivi.

## Assistants IA

Atrium conserve l’état des projets, leurs critères, leurs preuves et les prochaines actions pour qu’un autre assistant puisse reprendre sans l’historique du chat. L’instance hébergée est [atrium.omicroncreative.com](https://atrium.omicroncreative.com/). La copie du Mac est une instance distincte : elle n’est pas synchronisée automatiquement.

### 1. Donner accès à une IA

Le propriétaire ouvre **Portefeuille → Clés des assistants IA → Gérer les clés**. Il crée une clé par assistant, avec un nom explicite, les projets autorisés et un rôle :

- **Lecture** (`reader`) : consulter les projets, tâches, rapports et historiques.
- **Modification** (`editor`) : lire et, sur les projets autorisés, créer ou modifier des épiques et tickets, enregistrer des notes ou des rapports. Les écritures sont attribuées au compte IA dans l’historique des tickets.

Pour une clé limitée, chaque sous-projet doit être autorisé explicitement. Les deux rôles n’ont ni accès propriétaire ni droit de gérer les clés ou de valider une revue humaine. La clé Atrium ne donne aucun droit GitHub, de fusion ou de déploiement. Elle ne donne pas non plus accès aux brouillons privés.

L’option **Clé universelle · Administration** crée une clé universelle nommée (par exemple « Claude Code cloud »). Le propriétaire peut en créer jusqu’à 20, avec des noms différents : une clé par client IA permet de savoir quelle clé a fait chaque action et de révoquer un client sans couper les autres. Chaque clé couvre les projets et sous-projets actuels et futurs, leur création et leur archivage, les brouillons, les tickets et la configuration de suivi du portefeuille. Elle ne permet pas de gérer les clés, d’usurper une revue humaine ou d’agir directement sur GitHub ou le serveur. Seul le propriétaire peut créer ou révoquer une clé. Révoquer une clé coupe uniquement les clients qui utilisent cette clé. La page des clés affiche, pour chacune, sa date de création, sa dernière utilisation (à la minute près) et le dernier nom d’IA vu. L’historique des tickets, les revues et les images enregistrent la clé utilisée ; après révocation, ses actions passées restent affichées avec la mention « Clé révoquée ».

Chaque appel avec la clé universelle exige un nom d’IA : en MCP, configure `ATRIUM_MCP_NAME` séparément dans chaque client ; en REST, envoie `X-Atrium-Assistant-Name` avec le nom encodé via `encodeURIComponent`. Les tickets attribuent les actions à ce nom et au type IA. Ce nom est déclaré, non vérifié : un autre détenteur de la même clé peut utiliser le même nom. Pour une attribution liée à un secret distinct, donne à chaque client sa propre clé universelle ou une clé limitée.

La clé est affichée **une seule fois**. La transmettre par un canal privé adapté au client et la stocker dans son gestionnaire de secrets, jamais dans le README, un commit, un ticket ou une sortie de commande. Pour retirer l’accès, **Révoquer** dans le même panneau ; si une clé est perdue, en créer une nouvelle après révocation.

### 2. Connecter le client

**Configurer les variables sur l’ordinateur.** Le connecteur lit l’environnement du processus qui le lance, sans option spécifique au système :

- `ATRIUM_MCP_TOKEN` : la clé universelle, identique pour les IA qui la partagent.
- `ATRIUM_MCP_NAME` : un nom différent pour chaque IA (par exemple `Alix` ou `Codex`). Si deux clients tournent sur le même compte, définis ce nom dans le réglage de chaque client ou dans son lanceur, pas comme valeur commune au compte.
- `ATRIUM_MCP_NAME_FILE` : facultatif — chemin d’un fichier dont le contenu donne le nom de l’IA (par exemple écrit par un hook de statut qui suit le modèle actif). Le pont relit le fichier à chaque changement (cache invalidé par date de modification et taille ; fichier limité à 4 Ko). Priorité : `ATRIUM_MCP_NAME` fixe, puis ce fichier, sinon aucun nom n’est déclaré et la clé universelle est refusée par l’API.
- `ATRIUM_API_ORIGIN` : `https://atrium.omicroncreative.com` (sans `/api`).

Le pont MCP normalise le nom déclaré avant de l’envoyer : suppression des espaces inutiles, mise en minuscules et remplacement des espaces par des tirets (`Mon Assistant` devient `mon-assistant`). Cette normalisation s’applique à `ATRIUM_MCP_NAME` comme au contenu de `ATRIUM_MCP_NAME_FILE` ; les clients REST envoient le nom brut dans `X-Atrium-Assistant-Name`.

**Windows :** ouvre « Modifier les variables d’environnement pour votre compte », ajoute le jeton et l’origine aux *variables utilisateur*, puis ferme et relance le client IA. N’utilise pas les variables de tous les utilisateurs.

**macOS / Linux :** dans un terminal Bash ou Zsh, saisis la clé sans l’afficher ni l’inscrire dans l’historique, puis lance le client depuis ce même terminal :

```bash
printf 'Clé Atrium : '
IFS= read -rs ATRIUM_MCP_TOKEN
printf '\n'
export ATRIUM_MCP_TOKEN
export ATRIUM_API_ORIGIN=https://atrium.omicroncreative.com
export ATRIUM_MCP_NAME=Alix
```

Pour une application graphique lancée indépendamment du terminal, injecte les mêmes variables dans l’environnement de son processus MCP depuis le coffre ou les réglages privés du client. Une application déjà ouverte ne récupère pas rétroactivement les variables. Les variables de compte ne sont pas un coffre : les processus lancés sous ce compte peuvent y avoir accès. Ne mets jamais la clé dans un fichier versionné ou dans une commande avec la valeur écrite en clair.

**Avec MCP (recommandé si le client le prend en charge).** Dans un clone du dépôt, exécuter `npm ci` puis `npm run build:api`. Dans le client, configurer un serveur **stdio** avec :

| Paramètre | Valeur |
| --- | --- |
| Commande | `node` |
| Argument | Chemin absolu du clone, suivi de `/dist/api/mcp/main.js` |
| Origine dans l’environnement du processus | `ATRIUM_API_ORIGIN=https://atrium.omicroncreative.com` (sans `/api`) |
| Clé dans l’environnement privé du processus | `ATRIUM_MCP_TOKEN` fournie par le gestionnaire de secrets du client |

Le pont MCP s’exécute dans l’environnement du client et appelle l’API distante en HTTPS ; il n’y a pas d’URL publique `/mcp` à renseigner. Commencer avec `list_projects`, puis `read_project`, `project_report`, `read_task` ou `read_task_history`. Avec un mandat d’édition, utiliser par exemple `update_task` ou `record_memory`. `read_task`, `create_task` et `update_task` renvoient `guidance` : la consigne effective de la phase du ticket (consigne du projet, puis celle du ticket), à appliquer.

**Sans MCP.** Appeler l’API REST HTTPS avec le même jeton dans le header `Authorization: Bearer …`. Après avoir injecté `ATRIUM_MCP_TOKEN` depuis le coffre du client, tester un accès en lecture :

```bash
printf 'header = "Authorization: Bearer %s"\n' "${ATRIUM_MCP_TOKEN:?Clé IA manquante}" |
  curl --config - --fail-with-body --silent --show-error \
    'https://atrium.omicroncreative.com/api/projects'
```

| Besoin | Route REST |
| --- | --- |
| Lister les tickets par statut, tous projets confondus | `GET /api/tickets?status=doing,ai_review` |
| Lire la fiche et le backlog | `GET /api/projects/<projectId>` |
| Obtenir un compte rendu | `GET /api/projects/<projectId>/report` |
| Lire un ticket et la consigne de sa phase | `GET /api/projects/<projectId>/tasks/<taskId>` |
| Créer un ticket | `POST /api/projects/<projectId>/tasks` |
| Modifier un ticket | `PATCH /api/projects/<projectId>/tasks/<taskId>` |
| Relire son historique | `GET /api/projects/<projectId>/tasks/<taskId>/history?page=0` |

`GET /api/tickets` (AT-272) liste les tickets de tous les projets accessibles en un seul appel, au lieu d'ouvrir chaque projet : filtres facultatifs `status` et `priority` (valeurs séparées par des virgules, ou paramètre répété), `projectId`, `assignee` (valeur exacte), `blocked`, `needsDecision` et `includeArchived` (`true`/`false` ; les projets archivés sont exclus par défaut), plus `limit` (1 à 500, 100 par défaut) et `offset`. Sans filtre `status`, tous les statuts sont renvoyés. La réponse est `{tickets, total, limit, offset}` ; chaque ticket est léger (`id`, `code`, `name`, `status`, `priority`, `assignee`, `blocked`, `needsDecision`, `createdAt`, `statusChangedAt`, `project: {id, name}`, `epic: {id, name}` ou `null`), sans description, critères, preuves ni historique — le détail reste sur `GET /api/projects/<projectId>/tasks/<taskId>`. Tri par `statusChangedAt` décroissant (entrée dans le statut actuel ; les tickets n'ont pas de `updatedAt`). Même authentification et même périmètre que `GET /api/projects` : un compte limité à certains projets ne voit que leurs tickets. L'outil MCP équivalent est `list_tickets`.

Les écritures JSON utilisent `Content-Type: application/json`. Pour modifier un ticket, passer sa dernière `revision` dans `expectedRevision`, et ne changer que les champs demandés. Par exemple : `{"status":"doing","expectedRevision":"<revision relue>","nextAction":"Vérifier le parcours mobile"}`. Les valeurs de statut de l’API sont `backlog`, `todo`, `doing`, `ai_review` et `done` (`todo` par défaut, `backlog` par défaut dans un epic au backlog) ; un epic a un `stage` `backlog` ou `active` ; la revue humaine est suivie séparément. Les consignes s’écrivent dans `phaseInstructions` (projet ou ticket), un objet indexé par statut, par exemple `{"phaseInstructions":{"ai_review":"Cliquer réellement sur les éléments modifiés"}}` : seules les phases envoyées changent et un texte vide retire la consigne. Sur le projet, `requireReviewImage` active la capture exigée ; seule une personne peut la régler. Les réponses de création et de modification d’un ticket contiennent `guidance`. Relire le ticket après l’écriture. Un `401` demande de vérifier le jeton, un `400` avec la clé universelle demande notamment de vérifier le nom IA, un `403` le rôle ou l’action autorisée, un `404` l’identifiant **ou** le périmètre, et un `409` de relire la fiche avant de modifier de nouveau.

### 3. Guider un nouvel assistant

Le [skill Atrium](.agents/skills/atrium/SKILL.md) est versionné dans le dépôt. Charger sa fiche dans le client compatible, ou la lire comme procédure de démarrage. Il couvre la reprise d’un ticket, les preuves et les écritures concurrentes. Le skill ne configure ni l’accès ni les autorisations à lui seul. Voir aussi le [guide de livraison entre assistants](docs/assistant-delivery.md).

## Stack technique retenue

| Couche | Technologie |
| --- | --- |
| Interface web | React, TypeScript, Vite et Tailwind CSS |
| Backend et API | NestJS |
| Base de données | PostgreSQL et Drizzle ORM |

## État du dépôt

La branche principale est `main`. Les mises en production sont pilotées par GitHub Actions. L’API HTTPS et les droits IA par projet ont été vérifiés sur l’instance hébergée. La lecture GitHub et les alertes internes dépendent de la configuration de l’instance.

- [Lancer et tester Atrium](DEVELOPMENT.md)
- [Backlog produit et technique](BACKLOG.md)

