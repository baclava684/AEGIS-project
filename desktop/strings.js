/** Textes natifs (messages, menus, notifications) : [français, anglais]. L'anglais suit la langue choisie dans l'interface. */
const TEXTS = {
  'cause.corrupt': ['La base de données est illisible ou endommagée. Remplacez data/meridien.db par une sauvegarde (dossier .vault-backups/sqlite), puis réessayez.', 'The database is unreadable or damaged. Replace data/meridien.db with a backup (.vault-backups/sqlite folder), then try again.'],
  'cause.busy': ['La base est utilisée par un autre programme. Fermez-le, puis réessayez.', 'The database is in use by another program. Close it, then try again.'],
  'cause.full': ['Le disque est plein. Libérez de l’espace, puis réessayez.', 'The disk is full. Free some space, then try again.'],
  'cause.denied': ['AEGIS n’a pas le droit d’écrire dans le dossier de données. Vérifiez ses autorisations ou choisissez-en un autre.', 'AEGIS is not allowed to write to the data folder. Check its permissions or choose another one.'],
  'cause.production': ['La configuration du fichier .env est refusée en mode production.', 'The .env configuration is rejected in production mode.'],
  retry: ['Réessayer', 'Try again'], openLog: ['Ouvrir le journal', 'Open log'], changeFolder: ['Changer de dossier', 'Change folder'], quit: ['Quitter', 'Quit'],
  'start.failed': ['AEGIS n’a pas pu démarrer', 'AEGIS could not start'],
  'start.reported': ['Le service local a signalé une erreur au démarrage.', 'The local service reported an error while starting.'],
  'service.stopped': ['Le service AEGIS s’est arrêté', 'The AEGIS service has stopped'],
  'service.silent': ['Le service local s’est arrêté sans donner de raison. Vos données enregistrées sont intactes.', 'The local service stopped without giving a reason. Your saved data is intact.'],
  'page.silent': ['L’interface ne répond pas', 'The interface is not responding'],
  'page.silentBody': ['Le service local a démarré, mais la page n’a pas pu être chargée.', 'The local service started, but the page could not be loaded.'],
  'page.crashed': ['L’interface s’est arrêtée plusieurs fois', 'The interface crashed several times'],
  'page.crashedBody': ['Le service local continue de fonctionner. Réessayez ; si le problème revient, redémarrez l’ordinateur.', 'The local service is still running. Try again; if it happens again, restart the computer.'],
  slow: ['Le démarrage prend plus de temps que d’habitude.', 'Start-up is taking longer than usual.'],
  'ask.title': ['Où sont vos données ?', 'Where is your data?'],
  'ask.body': ['AEGIS garde sa base et votre vault Obsidian dans un dossier de votre ordinateur. Si vous utilisiez déjà AEGIS, choisissez ce dossier pour tout retrouver.', 'AEGIS keeps its database and your Obsidian vault in a folder on your computer. If you already used AEGIS, choose that folder to find everything again.'],
  'ask.existing': ['Choisir un dossier existant', 'Choose an existing folder'], 'ask.create': ['Créer {dir}', 'Create {dir}'],
  'missing.title': ['Vos données ne sont plus à cet endroit', 'Your data is no longer there'],
  'missing.body': ['AEGIS utilisait le dossier {dir}, qui est introuvable ou vide. S’il est sur un disque externe ou un lecteur réseau, rebranchez-le, puis réessayez. S’il a été déplacé, indiquez son nouvel emplacement.', 'AEGIS was using the folder {dir}, which is missing or empty. If it is on an external or network drive, reconnect it and try again. If it was moved, choose its new location.'],
  'missing.create': ['Repartir de zéro ici', 'Start from scratch here'],
  'folder.dialog': ['Dossier de données AEGIS', 'AEGIS data folder'],
  'folder.none': ['Aucun dossier choisi', 'No folder selected'], 'folder.noneBody': ['Choisissez un dossier de données ou réessayez avec le précédent.', 'Choose a data folder or try again with the previous one.'],
  'folder.refused': ['Ce dossier ne peut pas être utilisé', 'This folder cannot be used'], 'folder.refusedBody': ['AEGIS doit pouvoir y écrire. Choisissez un autre dossier.', 'AEGIS must be able to write to it. Choose another folder.'],
  'key.title': ['Votre clé d’administration est prête', 'Your administration key is ready'],
  'key.body': ['Elle ouvre une session dans Système > Administration. Elle est enregistrée ici :\n{file}', 'It opens a session in System > Administration. It is saved here:\n{file}'],
  'key.copy': ['Copier la clé', 'Copy key'], close: ['Fermer', 'Close'],
  'tray.tip': ['AEGIS — collecte active', 'AEGIS — collecting data'], 'tray.open': ['Ouvrir AEGIS', 'Open AEGIS'],
  'bg.title': ['AEGIS reste actif', 'AEGIS is still running'],
  'bg.body': ['La collecte continue en arrière-plan. Pour tout arrêter : icône de la zone de notification > Quitter, ou {keys} dans la fenêtre.', 'Data collection continues in the background. To stop everything: notification area icon > Quit, or {keys} in the window.'],
  'menu.file': ['Fichier', 'File'], 'menu.folder': ['Changer de dossier de données…', 'Change data folder…'], 'menu.edit': ['Édition', 'Edit'], 'menu.view': ['Affichage', 'View'],
  'menu.reload': ['Recharger', 'Reload'], 'menu.reset': ['Taille réelle', 'Actual size'], 'menu.in': ['Agrandir', 'Zoom in'], 'menu.out': ['Réduire', 'Zoom out'], 'menu.full': ['Plein écran', 'Full screen'],
};

export const text = (locale, key, vars = {}) => TEXTS[key][locale === 'en' ? 1 : 0].replace(/\{(\w+)\}/g, (_, name) => vars[name] ?? '');
export const TEXT_KEYS = Object.freeze(Object.keys(TEXTS));
export const isTranslated = (key) => TEXTS[key].length === 2 && TEXTS[key].every(Boolean);
