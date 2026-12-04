# Vérifier GitHub en conditions réelles sans exposer le pilote

Le pilote Atrium sur 127.0.0.1 est une instance de développement, pas une cible de webhook Internet. Sa synchronisation sortante peut fonctionner avec une GitHub App dont le webhook est désactivé.

## ATR-601 : réception des issues en lecture seule

Une installation existante peut continuer de lire commits, PR et résultats CI sans accès aux issues. Pour valider le nouveau périmètre, le propriétaire choisit un dépôt d’essai, accorde **Issues: read** à l’application GitHub, valide la mise à jour des permissions de son installation, puis associe le dépôt et lance **Synchroniser**. Utiliser une issue non sensible déjà présente ou créée expressément pour cet essai. Confirmer le titre, le lien et l’état réels, puis relancer la synchronisation pour contrôler l’absence de doublon. Ne pas élargir aux issues privées sans l’accord du propriétaire.

## ATR-602 : réception des webhooks

1. Choisir une instance HTTPS autorisée, distincte du pilote local. Restreindre les routes et l’accès à l’interface ; ne pas publier le mode local sans clé.
2. Configurer un secret serveur réservé aux webhooks, suffisamment long et distinct des clés de connexion. Sur un dépôt de test approuvé, configurer uniquement les événements nécessaires et la même clé côté GitHub. Garder les sorties et les logs exempts du secret.
3. Depuis GitHub, vérifier la livraison d’un événement signé. Dans Atrium, contrôler la branche et le lien du commit ou de la PR. Redélivrer le même événement : le nombre d’entrées ne doit pas augmenter.
4. Sur l’instance de test, vérifier que les demandes sans signature ou avec une signature invalide ne modifient pas la timeline. Déclencher ensuite une synchronisation pour contrôler la reprise en cas d’écart, sans rejouer d’alerte pour une importation historique.
5. Conserver l’URL de la livraison d’essai et du résultat observé. Désactiver le webhook de test après validation si l’instance n’est pas destinée au suivi durable.

La couverture isolée des signatures, des livraisons redondantes et de la reprise n’est pas une preuve de livraison réseau en production. Laisser ATR-602 ouvert tant que l’étape 3 n’a pas été vérifiée sur l’instance approuvée.
