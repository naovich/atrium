# Atrium

**Tous tes projets au même endroit, avec ou sans Git.**

Atrium centralise le suivi des projets, leur backlog et leur mémoire. Le but : comprendre ce qui est fait, ce qui bloque et quelle est la prochaine action, puis reprendre le travail sans dépendre de l’historique d’un chat.

## Périmètre du MVP

- **Portefeuille et fiche projet** : chaque projet a une description globale (objectif, public, raison d’être et périmètre), une prochaine action et des liens utiles. Un projet peut exister sans dépôt ou être lié à un ou plusieurs dépôts.
- **Backlog par epics** : les epics regroupent les tâches par objectif. Le backlog sert à organiser et prioriser ; le tableau montre l’avancement des mêmes tâches.
- **Tâches et revues** : à faire → en cours → en revue IA → terminé si les critères de fin sont remplis. La revue humaine est facultative et suivie séparément : auteur, date, remarques et, s’il existe, commit relu. Sans Git, les preuves peuvent aussi être des documents, liens ou comptes rendus.
- **Mémoire par projet** : conserver les décisions et leurs raisons, les pistes déjà essayées, les blocages et le contexte de reprise dans PostgreSQL.
- **Intégration GitHub facultative** : ajouter à l’activité les commits, pull requests et résultats CI. L’absence de Git ne désactive aucune des fonctions de suivi.

## Assistants IA

Atrium est la source de référence pour l’état des projets. Une API documentée doit permettre aux assistants autorisés de faire des comptes rendus, modifier le backlog et les tâches, surveiller les événements pertinents, et consigner le résultat des actions qui leur sont confiées. Un adaptateur MCP pourra exposer ces mêmes opérations aux assistants compatibles.

Le premier pilote se fera avec **Alix** sur **Shenron** : lire le contexte depuis le chat, résumer l’état du projet, mettre à jour une tâche avec des preuves, puis vérifier qu’un autre assistant peut reprendre sans accéder à la conversation d’origine. Les écritures seront attribuées et les actions sensibles resteront soumises à des droits distincts.

## Stack technique retenue

| Couche | Technologie |
| --- | --- |
| Interface web | React, TypeScript, Vite et Tailwind CSS |
| Backend et API | NestJS |
| Base de données | PostgreSQL et Drizzle ORM |

## État du dépôt

La branche principale est `main`. Cette branche contient la première tranche locale : projets, epics, tâches, revues humaines, mémoire et compte rendu. Un serveur MCP local avec droits par projet est disponible. La lecture GitHub et les alertes internes sont disponibles après configuration. La connexion d’Alix depuis son chat reste à valider sur une instance accessible.

- [Lancer et tester Atrium](DEVELOPMENT.md)
- [Backlog produit et technique](BACKLOG.md)
