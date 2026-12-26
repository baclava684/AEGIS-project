# Quoi de neuf dans AEGIS

*[English](WHATS-NEW.md)*

AEGIS se met à jour tout seul. Cette page dit, en mots simples, ce qui a changé depuis l'installateur 1.1.0 : du 23 au 26 décembre 2026.

**Ce qui n'a pas changé :** aucun ordre réel, aucun courtier. AEGIS étudie, simule et explique. Il ne donne toujours pas d'ordre d'achat ou de vente, parce que ses tests ne montrent pas qu'il aurait raison.

## Des chiffres étaient faux, et ne le sont plus

Si vous aviez noté l'un d'eux, relisez-le.

- **Division d'une action** (« 4 pour 1 ») : le portefeuille simulé affichait une fausse perte, et les prévisions une fourchette absurde. Cours, titres détenus et prévisions suivent maintenant ensemble.
- **Titres de Londres** : cotés en pence, ils étaient lus en livres, donc cent fois trop chers. Même chose pour leurs dividendes.
- **Comptes des sociétés** : un trimestre pouvait être comparé à une année entière (+338 % pour Apple). Seules deux périodes identiques le sont désormais.
- **Dividendes** : un même dividende donné par deux sources comptait deux fois. Il compte une fois, le bon jour, sur les bons titres.
- **Alertes** : « sous 300 » pouvait ne jamais se déclencher après une division d'action, et une alerte arrivait jusqu'au lundi suivant. Elle arrive en quelques minutes.
- **Fourchettes des prévisions** : réglées sur l'ensemble des titres. Une fourchette annoncée à 80 % contient bien 80 % des cas, au lieu de 86.
- **Taxe sur les achats d'actions** : comptée dans le portefeuille simulé et dans les stratégies.

## Ce que vous verrez

- **Accueil** : ce que chaque titre a fait dans la séance et dans la semaine, les communiqués officiels de vos sociétés, si les Bourses sont ouvertes.
- **Page d'une société** : ses comptes publiés, année par année.
- **Décisions** : le motif en clair, à côté de la conclusion, et ce que veut dire chaque mesure.
- **Portefeuille simulé** : comparé au marché sur la même période. Un ordre refusé dit de combien il dépasse, et quelle quantité passerait.
- **Risque** : le nom des sociétés, et la perte possible en euros.
- **Dividendes** : les dates de l'an dernier comme repères, quand rien n'est annoncé.
- **Rapport de la semaine** : en français, y compris les anciens.
- **Partout** : votre langue, des dates et des sources lisibles, un affichage pour téléphone, l'impression, l'usage au clavier.

## Ce qui marche mieux

- **Première installation** : vos titres ont un cours et une prévision en quelques secondes. Il fallait attendre plusieurs minutes.
- **Ordinateur éteint le soir** : les tâches manquées sont rattrapées au démarrage. Elles ne l'étaient jamais.
- **Vos notes** : ce que vous écrivez dans Obsidian reste. Un dossier déplacé ou absent n'est jamais remplacé par un vide.
- **Sauvegardes** : vérifiées, faites avant chaque changement de structure de la base. Les anciennes prennent neuf fois moins de place.
- **Disque presque plein, source en panne, base abîmée** : AEGIS le dit, avec ce qu'il faut faire.
- **Vitesse** : avec 48 titres suivis pendant un an, l'accueil s'ouvre près de quinze fois plus vite.

## Ce que les tests ont répondu

AEGIS publie aussi ce qui ne marche pas.

- Aucune des dix stratégies testées ne fait mieux que des parts égales.
- Les titres calmes montent un peu plus souvent que les autres. C'est vérifié, et trop faible pour s'en servir.
- On ne peut pas encore savoir si les comptes des sociétés aident à prévoir : il faudrait sept ans de rapports, il y en a moins de cinq.

Le détail, avec les mesures : [comment fonctionne AEGIS](HOW-IT-WORKS.md) (en anglais) et la [liste des changements](https://github.com/baclava684/AEGIS-project/pulls?q=is%3Apr+is%3Amerged).
