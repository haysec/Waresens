# Des interactions choisies pour le contenu

Dans **Studio de cours**, ouvrez un module puis utilisez la palette **Ajouter un bloc**. Le filtre **Interactions** rassemble les quatre formats ci-dessous. Leur utilisation est facultative ; texte, médias et exercices restent disponibles dans le même parcours.

| Format | Utilisation conseillée | Comportement |
|---|---|---|
| Tuiles recto-verso | Idées reçues, question / explication, mémorisation | Clic, Entrée ou Espace pour retourner une carte |
| Accordéon | FAQ, situations à explorer, explications détaillées | Plusieurs panneaux peuvent rester ouverts |
| Onglets | Comparer des méthodes ou des points de vue | Sélection par clic ou flèches, Début et Fin au clavier |
| Carrousel | Décomposer une démarche en étapes | Flèches, repères ou geste horizontal ; aucune lecture automatique |

Les panneaux ont un titre et un contenu dans chaque langue. Ils peuvent être ajoutés, déplacés et retirés. Un accordéon accepte 1 à 20 panneaux ; les onglets et carrousels en acceptent 2 à 20. La duplication crée de nouveaux identifiants pour permettre des modifications indépendantes. Aucun code n'est à saisir.

L'aperçu auteur utilise les mêmes composants que le lecteur. Le contenu long s'étend en hauteur et les éléments se réorganisent sur téléphone. Les contrôles disposent de libellés, d'états accessibles et d'un focus visible. Le réglage système de réduction des animations supprime les transitions.

## Exploration et progression

Retourner une carte, ouvrir une réponse ou changer d'onglet ne valide pas une étape et n'ajoute aucun point. La confirmation de consultation reste explicite, puis les questions mesurent la compréhension. L'état visuel d'exploration est local et revient à son état initial à la réouverture du bloc ou au changement de langue.

Les formats historiques restent compatibles. Le nouvel affichage des cartes ne réécrit pas leur contenu et n'invalide pas leurs résultats. L'ajout ou la modification de contenu par un auteur conserve les règles de versionnement habituelles de Waresens.

## Atelier inclus

**Atelier — Des accès sous contrôle** est un cours bilingue facultatif de 6 à 8 minutes. Il propose trois cartes, trois questions en accordéon, trois protections à comparer, quatre premiers réflexes en carrousel, puis deux décisions évaluées.

Son pack est `content/dynamic_interactions.json`. Le démarrage de la démonstration l'ajoute sans remplacer les cours existants. Pour une autre installation, importez ce JSON dans le studio, relisez le brouillon, publiez-le et affectez-le aux équipes choisies.

## Format d'échange

Le schéma reste `learning_blocks`, `schema_version: 2`. Les types `accordion`, `tabs` et `carousel` utilisent `items`, une liste d'objets `{id, title, body}` en français (langue canonique) ; les autres langues vivent dans la table `translations`, pas dans des clés dupliquées. Chaque ID est unique dans son bloc. La projection apprenant expose `{id, title, body}` dans la langue demandée, avec repli automatique sur le français si la traduction est absente. Le contrat et les limites sont décrits dans [api/README.md](../api/README.md).

Le connecteur IA facultatif accepte également ces formats et recommande de les choisir selon le besoin pédagogique. Il ne publie pas automatiquement ses propositions.

Cette palette reprend des modes d'interaction pédagogiques familiers, également présents parmi les [types de blocs documentés par Articulate](https://www.articulatesupport.com/article/Rise-360-Choose-Lesson-and-Block-Types). Les composants et contenus Waresens sont natifs et ne nécessitent aucun export tiers.

## Vérifications

Le 17 septembre 2026 : 210 tests Python et 34 sous-tests, 44 tests React, compilation TypeScript et image Docker réussis. Le parcours navigateur `scripts/verify-interaction-courses.mjs` vérifie les quatre interactions, les deux langues, le clavier, le geste horizontal, les petits écrans, les animations réduites, une carte longue, les confirmations explicites, le résultat et le certificat.

`scripts/verify-interaction-studio.mjs` contrôle la création, la duplication, le réordre, les traductions, l’aperçu et la publication dans le studio. Ces deux scripts sont limités à une instance Docker isolée sur le port 18004 et ne doivent pas être lancés sur la démo utilisée pour les formations.
