# Vérification de la migration Waresens

Vérifié le 15 septembre 2026. Les essais utilisent uniquement des bases temporaires et les instances locales de démonstration/validation ; aucune base de production ni aucun serveur SMTP réel n'a été utilisé.

## Tests automatisés

- **147 tests Python et 34 sous-tests réussis** : moteur pédagogique, publication et import/export, authentification, rôles et périmètres d'équipes, progression/version/idempotence, certificats, médias, reprise vidéo et frontières avec les données historiques.
- **28 tests React réussis** : lecteur, sauvegardes, reprise vidéo, éditeur/administration, texte sûr, changement de langue et profil.
- Compilation TypeScript et build Vite réussis dans l'image Docker avec les dépendances verrouillées.
- Les quinze modules d'exemple sont validés en français et en anglais ; les huit types de blocs sont couverts.

Les avertissements Python concernent les dates UTC des modèles historiques, le transport TestClient/Starlette et le tri de tables ayant des clés étrangères croisées. Ils n'empêchent pas les tests ni le démarrage PostgreSQL. Les versions sont fixées dans `requirements-api.lock`.

## Docker et PostgreSQL

Le projet Compose isolé `sensiapp-validation` a été exécuté sur le port 18001 avec PostgreSQL 17 et un volume neuf. Les vérifications ont confirmé :

1. Démarrage sain de PostgreSQL et de l'API ; création du premier administrateur depuis les variables d'environnement.
2. Catalogue initial vide, puis import et publication des cinq cours / quinze modules.
3. Création d'une équipe, d'un apprenant et de cinq affectations ; lectures bilingues et refus des routes admin à l'apprenant.
4. Sauvegarde d'un brouillon de progression native.
5. Arrêt et suppression des conteneurs avec conservation des volumes, recréation, puis nouvelle connexion et contrôle de toutes ces données par HTTP.

Les commandes du scénario sont `python scripts/verify-postgres.py prepare`, puis `python scripts/verify-postgres.py check` après recréation. Le script est limité à `127.0.0.1:18001` et attend une configuration dédiée dans `.demo/docker-test.env`. Les identifiants et l'état d'essai ne sont pas affichés. Les conteneurs de validation ont été arrêtés après le test ; leurs volumes sont conservés.

## Navigateur et supports

Le parcours complet a réussi sur la démo Docker finale (port 18002), sans erreur JavaScript de page, en affichage bureau et mobile. `scripts/verify-platform.mjs` pilote Chrome avec Playwright sur une démo locale. Il crée un cours bilingue dans le studio visuel, y ajoute texte, vidéo et quiz, le publie et l'affecte à une équipe. Le parcours vérifie ensuite la reprise des réponses, le score serveur, le certificat PDF, la langue après rechargement, le périmètre manager et les exports. La vidéo locale est chargée réellement, arrêtée à douze secondes puis restaurée après rechargement. Le script contrôle aussi les requêtes vidéo Range, le PDF local, le menu mobile et l'absence de débordement horizontal.

Les captures se trouvent dans `.demo/qa/` (non versionnées). Les aide-mémoire PDF FR/EN et un certificat ont été rendus puis inspectés visuellement. Les exports tiers et le code Reflex d'origine restent conservés.

Le script nécessite Playwright et Chrome ; `PLAYWRIGHT_MODULE` peut désigner le module fourni par le runtime local et `SENSI_TEST_BASE` une autre adresse de démo sur localhost. Il crée des données de test et archive le cours créé à la fin ; le lancer sur une démo de validation, séparée de vos données.

## Limites de la vérification

Le connecteur Ollama est testé avec un transport simulé pour vérifier les droits, le schéma et l'absence de publication automatique. Aucun modèle réel n'a été installé ou évalué. Les cinq cours ont été rédigés avec l'IA pendant le développement ; ils ne sont pas le résultat d'un modèle Ollama exécuté sur ce poste.

L'envoi SMTP, HTTPS derrière votre proxy et la reprise d'une base historique réelle restent à valider sur votre infrastructure. Les écarts détaillés par rapport aux critères du fichier SPECS.md sont documentés dans [la matrice de migration](migration-coverage.md).

