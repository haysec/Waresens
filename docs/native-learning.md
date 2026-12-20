# Architecture native et création de cours

## Décision

Waresens possède maintenant ses propres écrans React pour les trois rôles, son API FastAPI et son modèle de contenus. Les outils auteurs externes ne sont plus nécessaires pour créer les nouveaux cours. Cette approche apporte un contrôle direct sur l'affichage responsive, la navigation par module, les réponses, la complétion et la reprise.

Le coût est assumé dans l'application : maintenir un éditeur, un lecteur, la validation, les traductions et les tests de chaque type de bloc. Pour des formations de sensibilisation composées de texte, médias, quiz et mises en situation, un moteur de blocs structuré constitue un périmètre réalisable et testable.

## Organisation

- `frontend/src/App.tsx` : session, navigation par rôle et routes.
- `Management.tsx` / `CourseEditor.tsx` : administration, suivi manager et studio visuel.
- `LearnerPages.tsx` / `Lesson.tsx` : catalogue, parcours, historique et lecteur.
- `api/main.py` : authentification, progression et soumission des évaluations.
- `api/platform.py` : comptes, équipes, cours, affectations, rapports, notifications et médias.
- `api/learning_schema.py` : schéma auteur versionné et projection publique.
- `api/assistance.py` : assistance locale Ollama facultative.
- `models/` : modèles historiques conservés ; `api/*models.py` contient les extensions.

React est compilé et servi par l'API sur `/learn/`. Les requêtes JSON passent sous `/api/native/`. Les fichiers d'apprentissage sont servis sur la même origine. Le déploiement standard utilise PostgreSQL ; la démo explicite utilise une base SQLite isolée.

## Format pédagogique

Un cours contient des modules ordonnés, chaque module peut être ouvert indépendamment. Un module `learning_blocks` contient `schema_version: 2` et une liste de blocs identifiés de façon stable.

Types : `text`, `video`, `pdf`, `mcq_single`, `mcq_multiple`, `true_false`, `scenario`, `flashcards`, `accordion`, `tabs`, `carousel`. Les interactions sont facultatives et décrites dans [le guide des composants](interactive-components.md). Le bloc `scenario` porte une liste `steps` (chaque étape a une situation, des décisions dont une seule correcte, et un débrief) ; seule `steps[0]` est jouée cette version, la structure prépare un futur parcours ramifié.

Le français est la langue canonique de rédaction : chaque champ texte (titre, contenu, choix, explication…) n'existe qu'une fois, en français. Les autres langues (30 et plus) vivent dans une table `translations` séparée plutôt que dans des colonnes ou des clés JSON dupliquées par langue — voir `models/translation.py`. Le studio affiche un panneau de traduction par cours : statut par champ (manquante / générée / validée / obsolète), génération IA en un clic (un appel par langue cible, jamais par champ) et correction manuelle. Modifier le français marque automatiquement les traductions dépendantes comme obsolètes, sans jamais supprimer leur contenu. Un QCM multiple doit fournir l'ensemble exact des réponses attendues. Le texte riche utilise un sous-ensemble Markdown sûr (titres, listes, gras et italique), sans exécution de HTML. Les médias peuvent être importés localement ; les URL HTTPS restent possibles pour une ressource choisie par l'administrateur.

Le serveur valide les titres, les champs requis, les identifiants, les choix, les indices et les médias avant publication. Le lecteur n'obtient pas les bonnes réponses avant soumission.

## Évaluation et suivi

- Les champs de progression appartiennent à l'utilisateur authentifié.
- Un compteur de révision protège les sauvegardes concurrentes.
- Une empreinte du contenu évite de réutiliser les réponses d'une version antérieure.
- La soumission est idempotente et le score est calculé sur le serveur.
- Les étapes informatives demandent une confirmation explicite ; elles ne sont pas présentées comme des évaluations réussies.
- Les certificats tiennent compte de la version courante et de l'ensemble du cours.
- Les historiques d'évaluation sont conservés. Les scores moyens excluent l'absence d'évaluation.

La confirmation d'une lecture ou d'une vidéo est déclarative ; elle n'établit pas que la personne a assimilé le contenu. Ajouter des questions pertinentes permet de mesurer une compréhension observable.

## IA : faisabilité démontrée, publication contrôlée

Les cinq cours d'exemple montrent que l'IA peut produire du texte, des distracteurs, des explications et des scénarios dans ce format. La vérification de structure est automatisable ; la justesse des conseils et l'adaptation au contexte de l'entreprise restent à revoir.

Le studio accepte un import JSON et un brief pour un modèle Ollama optionnel. Le résultat généré est soumis à la même validation structurelle, affiché comme un brouillon à relire et n'est jamais publié automatiquement. L'assistant contextuel utilise la projection publique du module, sans récupérer le corrigé privé.

Le connecteur utilise [les sorties structurées d'Ollama](https://docs.ollama.com/capabilities/structured-outputs). Aucun modèle réel n'est imposé, téléchargé ou simulé. Les tests du connecteur utilisent un transport simulé et vérifient les droits, le format et l'absence de sauvegarde/publication automatique.

## Migration depuis Reflex

L'ancienne documentation décrivait une migration limitée au lecteur apprenant. Ce document la remplace : les écrans admin et manager sont maintenant React, et le serveur Reflex n'est plus requis.

Les articles, vidéos, PDF, simulations phishing et diapositives compatibles restent exploitables. Les exports HTML5 tiers nécessitent une reconstruction pédagogique dans le studio ; ils ne sont pas transformés automatiquement. Les données et fichiers sources restent disponibles pour cette reprise. Aucun fichier interne des exports n'est réécrit.

La matrice détaillée et les limites restantes sont dans [migration-coverage.md](migration-coverage.md).

