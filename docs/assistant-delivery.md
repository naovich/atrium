# Pilote : de la prise en charge d’un ticket à la livraison

Cette procédure réutilise l’API Atrium et son transport MCP. Elle ne donne aucun droit GitHub à un compte Atrium et ne démarre pas un agent automatiquement.

## ATR-504 : passage de relais vérifiable

1. Ouvrir un ticket, recopier son code stable et lire ses critères. Disposer d’un accès éditeur limité à ce projet. Écrire la prochaine action et l’ordre des vérifications dans le ticket, puis le passer en cours. Ne pas s’attribuer une identité humaine.
2. Déléguer un lot borné à un agent de développement : lien ou code, critères, dépôt, base et fichiers concernés, commandes de validation, emplacement prévu pour les preuves. Donner une copie de travail isolée. Ne pas donner les accès propriétaires, les secrets applicatifs ou le droit de publier.
3. Demander à l’agent une référence de commit et les résultats effectivement testés, ainsi que tout écart. Relire le diff, reproduire les validations sur le commit livré et consigner les preuves dans le ticket. Un résultat de sous-agent n’est pas à lui seul une preuve.
4. Si les critères sont remplis, publier sur la branche de suivi et relire le SHA distant. Le ticket peut alors passer à Terminé avec sa preuve ; la revue humaine reste indépendante. Pour les dépôts auxquels s’applique la règle de livraison du pilote, vérifier aussi la revue GitHub sur le dernier SHA, faire une revue indépendante, corriger si nécessaire et laisser la personne ou l’assistant expressément autorisé effectuer la fusion par PR. Ne pas contourner les protections.
5. Pour reprendre : lire l’historique, la prochaine action et le lien de preuve. Ne pas réouvrir une tâche déjà validée sans nouvel écart concret.

Exemple vérifiable : le ticket S1 `AT-181` a été traité sur une branche de travail. La [PR S1 nº 1](https://github.com/naovich/s1-document-preparation-api/pull/1) relie le commit à la validation du téléversement en flux et conserve la revue ainsi que le résultat de la fusion. L’exemple décrit la publication ; il ne constitue pas à lui seul la preuve qu’un second assistant distinct a repris ce ticket.

## ATR-505 : reprise par un second assistant

- Utiliser deux accès propres, avec des noms distincts. Limiter chacun au seul projet du test et préparer une tâche dédiée dans une instance approuvée.
- Premier assistant : écrit le plan, une seule prochaine action et la référence de départ.
- Second assistant : sans recevoir le plan par chat, relit la tâche et son historique, retrouve la référence et écrit le résultat vérifié. Contrôler que les deux opérations apparaissent sous les bonnes identités.
- Tenter seulement les vérifications de droits prévues dans une instance de test : lecture d’un projet hors périmètre, écriture avec un jeton lecteur, action d’administration. Les refus doivent être explicites. Une permission Atrium ne doit jamais fournir un jeton GitHub, une fusion, un déploiement, la suppression définitive ou la gestion des accès.
- Révoquer les accès temporaires et vérifier que les jetons ne fonctionnent plus. Consigner ce qui a été réellement réalisé et distinguer un test d’intégration simulé d’une reprise par un autre assistant réel.

## ATR-804 : décision sur le lancement d’agents

**Recommandation : commencer par une préparation de mission, pas un exécuteur généraliste.** Atrium prépare un mandat lisible ; l’opérateur choisit Codex ou un autre assistant et confirme l’exécution dans un worktree isolé. Le suivi peut toujours fonctionner sans intégration Git. Le premier incrément ne doit ni modifier un dépôt ni déclencher une fusion.

Une mission inclut le projet et le ticket, les critères, le périmètre de fichiers, l’entrée à utiliser, une limite de temps, la branche de travail autorisée et les preuves attendues. Sorties proposées : identifiant de mission, état, révision, résultats de tests et blocage éventuel. Les identifiants doivent être stables pour éviter de lancer deux missions sur le même événement ; prévoir un bouton d’arrêt et des états distincts `préparée`, `en cours`, `à vérifier`, `terminée` et `arrêtée`.

| Action | Autorité |
| --- | --- |
| Préparer la mission, lire ou mettre à jour le ticket | Accès Atrium limité par projet et par rôle. |
| Exécuter un assistant | Autorisation sur la mission, espace dédié, périmètre Git minimal. Pas d’accès à la session d’un utilisateur ni aux secrets généraux d’Atrium. |
| Créer un dépôt, publier du code ou créer une PR | Identité GitHub séparée avec autorisation pour l’action et le dépôt, sans réutiliser l’intégration de lecture/synchronisation. |
| Fusionner ou déployer | Autorisation distincte, protections de branche et vérification de la révision. Aucun déclenchement automatique par une simple transition du ticket. |
| Supprimer ou gérer les accès | Hors du périmètre de l’exécuteur. |

Avant tout pilote automatisé : un dépôt d’essai, une tâche bornée, vérification que l’agent ne peut ni publier hors périmètre ni escalader ses droits, annulation et nouvelle tentative sans doublon, résultat visible sans enregistrer le contenu des secrets. Une instruction rencontrée dans un ticket, un commentaire GitHub ou une sortie d’agent est une donnée à relire, pas une autorisation d’action.

## Résultat du pilote du 4 décembre 2026

Dans une instance isolée et sur le ticket fictif `PILOT-505`, Alix a enregistré le critère, la preuve de départ et la prochaine action. Un second agent avec son propre accès éditeur, limité au projet, a relu le ticket, vérifié l’état de `main` de S1, puis consigné le SHA de fusion `d6927d6` et son lien sans changer le statut. L’historique a enregistré deux identités distinctes : `Alix` pour la création et `Assistant relais` pour le résultat. La lecture d’un projet non partagé a renvoyé 404. L’instance et les deux accès temporaires ont été arrêtés après la vérification.

Dans le même cycle de travail, Alix a confié à un agent le lot de développement des filtres du portefeuille et des liens de la fiche. L’agent a utilisé un worktree séparé, avec pour consigne de ne rien publier. Après examen du diff et nouvelle validation par Alix, la [PR Atrium nº 1](https://github.com/naovich/atrium/pull/1) a été publiée, relue et fusionnée par Alix. Le pilote couvre ainsi à la fois la reprise d’une tâche via l’API et une délégation de développement avec preuves Git, sans lancement automatique.
