# Pack « Gestion des mots de passe »

Quatre cours complémentaires, éditables dans le studio de Waresens et disponibles en français et en anglais. Ils s'ajoutent aux cinq cours initiaux sans remplacer le parcours existant sur la protection des comptes.

| Cours | Format dominant | Contenu | Durée indicative |
| --- | --- | --- | --- |
| Vidéo — Adopter un gestionnaire de mots de passe | Vidéo commentée | Six séquences illustrées, transcription complète et trois questions | 5 min, dont vidéo FR 2 min 21 / EN 2 min 03 |
| Gestion des mots de passe : le quiz des bons réflexes | Quiz | Huit questions : choix unique, choix multiple et vrai/faux | 5–7 min |
| Mission Camille : sécuriser ses accès dès le premier jour | Mise en situation | Six décisions liées et trois cartes mémo | 7–10 min |
| Cartes pratiques — Le cycle de vie de vos accès | Cartes à retourner | Huit cartes et trois exercices sur les accès, la récupération et l'exposition d'un secret | 5–7 min |

Au total : **4 modules, 20 questions et 11 cartes**. Les corrections sont expliquées à la fin du module ; les tentatives peuvent être reprises. La mission suit un parcours fixe de décisions, sans embranchements conditionnels. Aucun exercice ne demande un vrai mot de passe ou code.

## Utilisation

Dans la démo Docker, le pack est ajouté au démarrage avec des affectations facultatives, sans échéance, pour l'équipe de démonstration. Les cours et données existants sont conservés. Les entrées déjà présentes sont reconnues par leurs titres, comme dans le chargement initial : renommer un titre de cours/module peut provoquer sa recréation au démarrage suivant.

Dans une installation PostgreSQL, importer `content/password_management.json` depuis **Studio de cours → IA / Import**, relire puis publier les brouillons. Le JSON est un format de contenu ; il ne contient aucun binaire vidéo. Les deux MP4 doivent être présents dans `content/media/native/`, comme dans l'image Docker livrée. Un import manuel répété crée de nouveaux cours.

## Contenu et médias reproductibles

- `password_management.json` : pack complet directement importable.
- `password_management_video.json`, `_quiz.json`, `_scenarios.json`, `_cards.json` : sources par cours.
- `password_management_video_script.json` : narration et texte affiché, dans les deux langues.
- `media/native/password-manager-fr.mp4` et `password-manager-en.mp4` : vidéos H.264 1280×720, narration AAC et sous-titres intégrés.
- `media/native/password-manager-fr.txt` et `password-manager-en.txt` : transcriptions.

La narration utilise les voix de synthèse Windows Microsoft Hortense Desktop et Microsoft Zira Desktop, exécutées localement ; aucun service vocal externe n'est appelé. Les visuels et le scénario ont été créés pour ce cours. Les sous-titres sont intégrés à l'image et la transcription reste accessible dans le lecteur.

Pour reconstruire les médias, générer d'abord les WAV avec `scripts/narrate-password-course.ps1` sous Windows, puis lancer `scripts/build-password-video.py` sous Linux/WSL. Le générateur vidéo utilise Pillow, imageio-ffmpeg et les polices DejaVu. Les WAV et images de contrôle vont dans `.demo/`, les vidéos finales dans `content/media/native/`. Les médias fournis suffisent au fonctionnement de l'application ; ces outils ne sont nécessaires que pour les régénérer.

Après modification des sources, lancer `scripts/assemble-password-courses.py`, puis `scripts/validate-password-courses.py` avec l'environnement Python du projet.

## Références pédagogiques

Contenu original rédigé avec l'IA, relu et vérifié le 17 septembre 2026. Les exemples et les procédures de support sont fictifs ; choisir les outils et moyens de récupération approuvés par votre organisation.

- [NIST — How Do I Create a Good Password?](https://www.nist.gov/cybersecurity-and-privacy/how-do-i-create-good-password) : gestionnaire de mots de passe, unicité des secrets, MFA, passkeys et limites du mot de passe seul.
- [NIST SP 800-63B-4](https://pages.nist.gov/800-63-4/sp800-63b.html) : authentification et gestion des authentifiants ; pas de remplacement périodique arbitraire présenté comme une règle universelle.
- [CISA — Require Multifactor Authentication](https://www.cisa.gov/audiences/small-and-medium-businesses/secure-your-business/require-multifactor-authentication) : préférence pour les méthodes résistantes au phishing lorsque disponibles.

Les règles normatives destinées aux fournisseurs de services ne sont pas présentées comme une politique imposée à toutes les entreprises. Un gestionnaire ou une passkey réduit certains risques sans rendre un compte invulnérable.

## Vérification du pack (17 septembre 2026)

- Le validateur a contrôlé les quatre cours dans les deux langues : schémas, médias, corrections privées, 100 % avec toutes les bonnes réponses, 0 % avec toutes les mauvaises, refus d'une soumission composée uniquement de confirmations de lecture.
- 33 tests ciblés du chargement de démonstration et du moteur pédagogique ont réussi.
- Un parcours Chrome complet a été exécuté sur une instance Docker isolée (port 18003) : vingt questions répondues, onze cartes ouvertes, quatre modules validés et quatre certificats obtenus. La vidéo française a été lue puis reprise à quarante secondes après rechargement ; les vidéos FR/EN répondent aux requêtes Range. Catalogue mobile sans débordement et aucune erreur JavaScript de page.
- Les illustrations, les sous-titres et les captures du lecteur ont été inspectés visuellement. Les vidéos comportent une vraie piste de narration AAC.

Le scénario reproductible est `scripts/verify-password-courses.mjs`. Il exige une instance de démo isolée sur le port 18003 et modifie uniquement la progression de son compte de démonstration. Il ne doit pas être utilisé sur la démo de consultation du port 8001.
