# Atrium : backlog produit et technique

> Tous tes projets au même endroit, avec ou sans Git. Atrium conserve leur état et leur mémoire ; Alix est la première assistante à s’en servir pour les faire avancer.

## 1. Objectif et règles produit

- **Un projet existe sans intégration.** Il a une description globale (objectif, public, raison d’être, périmètre), une prochaine action et des liens utiles. Il peut être créé vide ou à partir de GitHub, puis associé à zéro, un ou plusieurs dépôts.
- **Un seul ensemble de tâches.** Le backlog organise le travail par epic ; le tableau montre l’avancement des mêmes tâches. Les éléments sans epic restent dans « À classer ».
- **Terminé ne veut pas dire relu.** Le parcours nominal est À faire → En cours → En revue IA → Terminé. Les états Bloqué et À valider sont visibles dans le suivi. Une tâche est terminée quand ses critères de fin sont remplis. La revue humaine peut avoir lieu avant ou après, mais son absence ne bloque jamais la clôture.
- **Les preuves priment sur l’activité.** Un commit poussé n’implique ni validation ni livraison. On distingue « codé », « testé » et « livré » dans le journal ; une transition automatique peut être proposée, pas déduite d’un seul événement.
- **L’historique appartient au projet.** Une nouvelle IA autorisée doit pouvoir reprendre sans avoir accès au chat précédent. L’utilisateur peut lire et corriger le contexte dans Atrium.

## 2. Stack retenue

| Couche | Choix |
| --- | --- |
| Frontend | React, TypeScript, Vite |
| UI et thème | Tailwind CSS et variables CSS sémantiques |
| Backend | NestJS, API REST documentée |
| Données | PostgreSQL, Drizzle ORM et migrations SQL versionnées via Drizzle Kit |
| Accès IA | API commune, puis façade MCP qui réutilise les mêmes actions et permissions |
| Git | GitHub en premier, facultatif et en lecture seule pour le MVP |

**Priorités :** P0 = nécessaire au MVP ; P1 = après le premier pilote. Toutes les cases ci-dessous sont à faire. Les identifiants restent stables pour relier les tâches aux issues ou PR futures.

## 3. Epics du MVP

### ATR-E01 · Fondations et thème (P0)

- [ ] **ATR-101** Initialiser le front et l’API ; documenter le démarrage local et les variables d’environnement sans secrets.
- [ ] **ATR-102** Brancher PostgreSQL avec Drizzle, versionner la migration initiale et ajouter des données de démonstration isolées.
- [ ] **ATR-103** Poser le shell desktop, la navigation et les composants de base : boutons, badges, cartes, formulaires, onglets et états vide/chargement/erreur. Vérifier le clavier, le focus et le contraste.
- [ ] **ATR-104** Centraliser les variables de thème dans un fichier CSS dédié ; utiliser les utilitaires Tailwind sémantiques dans les composants.

**Terminé quand :** un clone neuf démarre avec la base locale, les migrations s’appliquent, et une modification de palette dans le fichier de thème se reflète dans les trois vues principales sans retoucher les composants.

### ATR-E02 · Portefeuille et fiche projet (P0)

- [ ] **ATR-201** Créer, modifier et archiver un projet sans dépôt. Le formulaire comprend au minimum le nom et la description globale.
- [ ] **ATR-202** Afficher les projets, leurs prochaines actions, les blocages et les décisions attendues. Permettre de rechercher et de filtrer par état.
- [ ] **ATR-203** Construire la fiche projet : description en tête, prochaine action, liens, accès au backlog, aux tâches, à l’activité et à la mémoire.
- [ ] **ATR-204** Permettre de relier ou délier plusieurs dépôts, sans effacer les tâches, décisions ni preuves déjà liées.
- [ ] **ATR-205** Donner à un sous-projet un seul parent et son propre backlog. Les autres projets le référencent comme dépendance, sans dupliquer les tâches ni hériter des droits.
- [ ] **ATR-206** Déplacer un lien GitHub vers un sous-projet sans perdre son historique. Valider le parcours sur Knowledge et S1.

**Terminé quand :** un projet non technique fonctionne de bout en bout sans connexion GitHub ; un projet existant peut ensuite recevoir un dépôt sans perdre son historique.

### ATR-E03 · Backlog, tableau et revues (P0)

- [ ] **ATR-301** Créer, éditer, prioriser et replier les epics. Afficher leur objectif, leurs critères de fin, leur progression et les tâches bloquées.
- [ ] **ATR-302** Créer et modifier les tâches : titre, description, priorité, responsable humain ou IA, critères de fin, prochaine action et preuves. Permettre de réordonner les tâches et de les changer d’epic.
- [ ] **ATR-303** Construire la section « À classer » et le tableau d’avancement filtrable par epic. Toute modification dans une vue est visible dans l’autre.
- [ ] **ATR-304** Séparer état de tâche et revue humaine. Enregistrer qui a relu, quand, son verdict, ses remarques et la version examinée (commit si disponible, sinon référence de document ou de livrable). Signaler si la revue concerne une version précédente.
- [ ] **ATR-305** Enregistrer l’historique des transitions et permettre de rouvrir une tâche. Un epic ne se termine que quand ses propres critères sont atteints.

**Terminé quand :** deux tâches peuvent être « Terminées », l’une avec le badge « Non relue par un humain », l’autre avec une revue traçable. Une nouvelle version du livrable ne fait pas passer une ancienne revue pour une revue à jour.

### ATR-E04 · Mémoire et compte rendu (P0)

- [ ] **ATR-401** Enregistrer et afficher les décisions, leurs raisons, les pistes déjà essayées, les contraintes et les problèmes connus. Chaque entrée garde son auteur, sa date et ses sources.
- [ ] **ATR-402** Fournir une fiche de reprise : dernière action, résultat, blocage et prochaine étape. Distinguer une note ou une hypothèse d’un résultat vérifié.
- [ ] **ATR-403** Produire un compte rendu pour un projet ou le portefeuille : ce qui a avancé, ce qui bloque, ce qui attend une décision, ce qui vient ensuite. Lier chaque point important à une tâche, un document, un commit, une PR ou un résultat de test.
- [ ] **ATR-404** Permettre la correction du contexte par l’utilisateur et garder la trace des modifications.

**Terminé quand :** quelqu’un qui n’a pas suivi le projet peut comprendre la situation, vérifier les sources et reprendre le travail sans relire d’anciennes conversations.

### ATR-E05 · API, permissions et pilote Alix (P0)

- [ ] **ATR-501** Exposer l’état et le contexte d’un projet, ainsi que les opérations de lecture et d’écriture sur ses descriptions, epics, tâches, décisions et comptes rendus.
- [ ] **ATR-502** Authentifier les humains et les assistants ; limiter chaque accès aux projets et actions autorisés. Journaliser les changements avec l’identité de l’acteur et éviter qu’une mise à jour concurrente écrase silencieusement le travail de quelqu’un.
- [ ] **ATR-503** Valider tôt une connexion autorisée depuis Alix : lire un projet et modifier une tâche de test depuis le chat. Si le client permet MCP, l’utiliser en façade ; sinon, valider un accès approuvé à la même API, sans dupliquer la logique.
- [ ] **ATR-504** Tester la prise en charge d’une tâche : la découper, enregistrer le plan et les résultats, faire intervenir Codex si du code est nécessaire, puis rattacher les preuves. Le lancement automatique d’agents depuis Atrium n’est pas requis pour ce pilote.
- [ ] **ATR-505** Vérifier qu’un autre assistant autorisé peut reprendre la même tâche. Séparer les écritures de suivi des autorisations de fusion, de déploiement, de suppression définitive et de gestion des accès.

**Terminé quand :** depuis ce chat, Alix peut consulter Shenron, faire un compte rendu sourcé et écrire une prochaine action visible dans Atrium. L’auteur est identifiable et une autre IA peut reprendre sans lire la conversation d’origine. Un assistant sans droit d’écriture ne peut pas modifier la tâche.

### ATR-E06 · Intégration GitHub (P0)

- [ ] **ATR-601** Connecter GitHub en lecture seule et importer les métadonnées des dépôts sélectionnés : branche de référence, commits, PR, issues et résultats CI disponibles.
- [ ] **ATR-602** Alimenter la timeline par webhooks, vérifier leur signature, dédupliquer les événements et prévoir une resynchronisation en cas d’écart.
- [ ] **ATR-603** Relier une tâche à des commits, PR, tests ou aperçus quand ils sont disponibles. Faire remonter les états réels : ouverte, fermée non fusionnée, fusionnée, CI en échec.
- [ ] **ATR-604** Tester le scénario Shenron : correctif testé, PR fermée sans fusion, CI bloquée. Le compte rendu affiche le blocage et la décision à prendre, pas « livré ».

**Terminé quand :** un push puis une mise à jour de PR apparaissent sans doublon avec leurs liens d’origine, et un projet sans Git reste pleinement utilisable.

### ATR-E07 · Surveillance et validation de bout en bout (P0)

- [ ] **ATR-701** Autoriser un suivi ciblé de projet, tâche, PR, test ou échéance. Définir les déclencheurs, le destinataire, quand notifier et quand arrêter le suivi.
- [ ] **ATR-702** Notifier un blocage nouveau, une décision attendue ou la fin d’une vérification demandée. Ne pas répéter une alerte si l’état n’a pas changé. Utiliser les événements d’Atrium pour les projets sans Git.
- [ ] **ATR-703** Valider les parcours : créer un projet sans Git, organiser un epic et ses tâches, clôturer sans revue humaine, ajouter une revue tardive, lier GitHub, tester la lecture/écriture d’Alix et déclencher une alerte sans doublon.
- [ ] **ATR-704** Prévoir des tests d’intégration de l’API et de PostgreSQL, et des tests de bout en bout sur les vues principales. Vérifier qu’un client non autorisé ne voit pas un projet privé.

**Terminé quand :** le pilote Shenron donne un état utile en moins de 30 secondes, et un deuxième projet sans Git démontre que le cœur du produit ne dépend pas du connecteur.

## 4. Convention de thème Tailwind

Les composants consomment des **rôles** (surface, texte, action, danger), jamais une palette figée. Les valeurs sont définies dans un fichier de thème unique ; les nuances brutes n’apparaissent pas dans les composants. La première direction visuelle reprend les maquettes desktop : fond sombre, accent menthe, ambre pour les blocages et lavande pour la revue. Les libellés de statut restent explicites même sans couleur.

| Famille | Variables CSS proposées |
| --- | --- |
| Surfaces | --ui-bg, --ui-surface, --ui-surface-raised, --ui-border |
| Texte | --ui-text, --ui-text-muted |
| Action et focus | --ui-accent, --ui-on-accent, --ui-focus |
| États | --ui-success, --ui-warning, --ui-danger, --ui-review et leurs variantes de fond et de texte |
| Forme | --ui-radius-card, --ui-radius-control, --ui-shadow-panel |

Exemple de liaison des rôles aux utilitaires, illustratif :

~~~css
@import "tailwindcss";

:root {
  --ui-bg: #11141b;
  --ui-surface: #1d2430;
  --ui-text: #f1f5f9;
  --ui-accent: #a7f3cb;
  --ui-on-accent: #10251c;
  --ui-radius-card: 0.75rem;
}

@theme inline {
  --color-canvas: var(--ui-bg);
  --color-panel: var(--ui-surface);
  --color-ink: var(--ui-text);
  --color-accent: var(--ui-accent);
  --color-on-accent: var(--ui-on-accent);
  --radius-card: var(--ui-radius-card);
}
~~~

Une carte peut alors utiliser **bg-panel text-ink rounded-card**. Pour une variante, redéfinir les variables CSS sous un attribut **data-theme**, sans changer le JSX. Un éditeur de thème et des palettes personnalisées ne sont pas requis au MVP. [Documentation des variables Tailwind](https://tailwindcss.com/docs/theme)

## 5. Ordre conseillé

1. **Tranche verticale :** fondations + projet sans Git + un epic + une tâche; vérifier le changement de thème.
2. **Passage de relais :** mémoire + compte rendu + lecture et écriture autorisées par Alix depuis le chat. Tester l’accès avant de construire une intégration complète.
3. **Pilote Shenron :** GitHub, preuves, surveillance et reprise par une seconde IA ; validation du parcours non-Git en parallèle.

## 6. Après le MVP (P1)

- [ ] Ajouter l’export Markdown ou JSON des projets et décisions.
- [ ] Étendre les intégrations à GitLab et à d’autres sources de preuves.
- [ ] Ajouter des rapports multi-projets programmés et des règles de notification plus fines.
- [ ] Étudier le lancement d’agents depuis Atrium et, séparément, les actions GitHub de création de dépôt ou de modification du code. Pas de fusion ni de déploiement automatiques sans autorisation explicite.
