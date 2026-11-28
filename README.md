# Extension Gopeed – 1fichier (compte gratuit)

## Installation
1. Gopeed → **Paramètres** → activer le **mode développeur**.
2. Page **Extensions** → appui long (ou clic droit) sur le bouton d'installation → choisir ce dossier `gopeed-1fichier`.
3. Ouvrir les paramètres de l'extension et saisir l'**e-mail** et le **mot de passe** du compte 1fichier.

## Utilisation
Coller un lien `https://1fichier.com/?xxxxxxxx` dans Gopeed. L'extension se connecte, valide le formulaire gratuit et transmet le lien direct à Gopeed.

## Limites
- Compte gratuit : un délai est imposé entre deux téléchargements, et un seul à la fois. Comme le plugin OneFichierCom de pyLoad, l'extension détecte ces attentes (« vous devez attendre N minutes », téléchargement déjà en cours, maintenance, compte à rebours du bouton). Elle patiente puis réessaie si l'attente tient dans le réglage **Attente maximale** (50 s par défaut). Sinon, la tâche échoue en indiquant le temps restant, et l'extension le mémorise pour les tâches suivantes.
- Gopeed 2.x arrête une extension au bout de 60 s. Pour une attente plus longue, relancez la tâche une fois le délai écoulé.
- Si le téléchargement échoue ou redémarre, réglez le nombre de **connexions à 1** pour ce téléchargement (1fichier limite les connexions en gratuit).
- Pas de support du captcha ni de la double authentification à la connexion.
- Journaux : `logs/extension.log` dans le dossier de Gopeed.
