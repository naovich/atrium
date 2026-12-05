# Brouillons Atrium

Le menu **Brouillons** est une rubrique privée du portefeuille. Une note libre peut être enregistrée sans titre, jusqu’à 120 000 unités UTF‑16 ; le serveur ne reformule pas le texte et n’en retire ni espaces ni sauts de ligne. Utiliser la dictée du système ou coller le texte d’une dictée réalisée dans ChatGPT. Atrium ne capte pas d’audio et ne transmet pas les notes à un fournisseur.

**Préparer la création du projet** ne change rien au portefeuille. Après avoir renseigné un nom, une description et éventuellement des épiques/tâches initiales, **Confirmer et créer le projet** crée un projet normal et son backlog en une transaction. Une demande répétée ou concurrente renvoie le projet déjà lié. Le brouillon d’origine demeure consultable en lecture seule et les deux fiches se relient. Aucun dépôt Git n’est créé, connecté ou synchronisé. Les brouillons non convertis restent hors des projets actifs et des comptes rendus.

## Accès et dictée via MCP

Les comptes habituels limités à des projets (humains et assistants) n’ont aucun accès aux brouillons. Le propriétaire peut lister, lire, créer, modifier et convertir depuis Atrium ou via l’API dédiée. La clé propriétaire n’a pas à être confiée à un assistant.

Pour autoriser un assistant à déposer une dictée, générer un jeton aléatoire distinct d’au moins 32 caractères. Configurer son empreinte SHA‑256 hexadécimale dans `ATRIUM_DRAFT_INTAKE_SHA256` côté API, et le jeton brut uniquement dans `ATRIUM_MCP_DRAFT_INTAKE_TOKEN` du MCP de cet assistant. Le MCP expose alors `create_draft` et `append_draft` :

- `create_draft` accepte `{title?, notes?}` et retourne uniquement `id` et `revision`.
- `append_draft` accepte `{draftId, expectedRevision, text}` et ajoute exactement le texte aux brouillons créés par ce canal, en vérifiant la révision. Inclure les sauts de ligne voulus. En cas de conflit, ne pas rejouer automatiquement : demander la dernière révision au propriétaire.
- Cette clé ne peut ni lister/lire les brouillons, ni modifier rétroactivement les notes, ni accéder aux projets, ni convertir. Sans clé de dictée configurée, le MCP habituel n’expose aucun outil de brouillon. Une instance MCP limitée à la dictée n’a pas besoin de `ATRIUM_MCP_TOKEN`.

Le propriétaire garde le contrôle de la conversion. Il peut demander une proposition de description et de backlog à l’assistant, puis décider ce qui devient un projet. Aucune clé de dictée n’est provisionnée automatiquement.
