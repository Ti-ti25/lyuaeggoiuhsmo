# Site de Titidu2505 — V2

Ton site de liens, en mieux : même look noir / cyan / rose, mais avec un planning des lives, tes clips, le mur des légendes, des overlays pour OBS et un kit média pour les marques.

![Accueil](captures/accueil.png)

## Les nouveautés

| Page | Adresse | Ce que ça fait |
|---|---|---|
| Accueil | `/` | Tes liens comme avant + un bloc **« Prochain live »** avec compte à rebours (il passe en **« En live maintenant »** quand ça commence) et 4 nouveaux boutons. |
| Planning | `/planning` | Tes prochains lives (TikTok ou YouTube), heure de Paris. Les lives passés disparaissent tout seuls 3 h après leur début. |
| Clips | `/clips` | Tes meilleures vidéos YouTube. Le lecteur ne se charge qu'au clic (page légère, YouTube sans cookies). |
| Mur des légendes | `/legendes` | Tes plus gros soutiens. Jean-Guy et sa Galaxie 🌌 sont déjà dessus. |
| Kit média | `/kit-media` | Une page pro pour les marques : présentation, chiffres en direct, offres, bouton contact. Le bouton **« Télécharger en PDF »** ouvre l'impression du navigateur → choisis « Enregistrer en PDF ». |
| Admin | `/admin.html` (le petit point caché en bas de l'accueil, comme avant) | Tout se gère ici, en onglets : Stats, Légendes, Planning, Clips, Overlays, Kit média. |

### L'admin

- **Stats** : tu mets à jour thème / abonnés / j'aime comme avant. À chaque changement, un point est ajouté à ta **courbe de progression** (abonnés et j'aime). Passe la souris sur la courbe pour voir la date et le chiffre ; le tableau complet est juste en dessous.
- **Légendes / Clips** : ajouter, modifier, supprimer, et changer l'ordre avec ▲ ▼.
- **Planning** : titre, date et heure (heure de Paris), plateforme.
- **Overlays** : les adresses à copier dans OBS, l'objectif d'abonnés, les textes des écrans, et le **compte à rebours** de l'écran « Début » (tu choisis les minutes puis « Lancer »).
- **Kit média** : tous les textes et les offres (jusqu'à 8).

![Admin](captures/admin-stats.png)

## Sécurité (important)

- **Il n'y a plus de mot de passe par défaut « 1234 ».** Si `ADMIN_PASSWORD` n'est pas réglé sur Render, l'admin est simplement désactivé (le reste du site marche).
- Après **5 mauvais mots de passe**, l'adresse IP est bloquée **15 minutes**.
- Une fois connecté, tu restes connecté **12 h** (ou jusqu'à « Déconnexion » / la fermeture de l'onglet). Le mot de passe n'est plus renvoyé à chaque action.
- Avant, le serveur montrait **tous** ses fichiers (n'importe qui pouvait lire `server.js` ou `package.json`). Maintenant, seul le dossier `public/` est visible.

## Les overlays pour OBS

Dans OBS : **+** → **Navigateur** → colle l'adresse → largeur **1920**, hauteur **1080**.
Remplace `TON-SITE` par l'adresse de ton site Render (ex. `reseaux-titidu25050.onrender.com`). Les adresses exactes sont aussi dans l'admin, onglet **Overlays**, avec un bouton « Copier ».

| Overlay | Adresse |
|---|---|
| Barre objectif abonnés (en bas) | `https://TON-SITE/overlay/objectif` |
| Barre objectif abonnés (en haut) | `https://TON-SITE/overlay/objectif?position=haut` |
| Écran « Le live commence » | `https://TON-SITE/overlay/ecran?type=debut` |
| Écran « Je reviens » | `https://TON-SITE/overlay/ecran?type=pause` |
| Écran « Fin du live » | `https://TON-SITE/overlay/ecran?type=fin` |

- La barre d'objectif a un fond transparent : elle se pose par-dessus ton jeu. Quand tes abonnés montent, un « +N » s'affiche ; quand l'objectif est atteint, confettis 🎉.
- Les écrans ont leur propre fond animé. Ajoute `&fond=transparent` à l'adresse si tu veux seulement les textes.
- Tout se met à jour **tout seul** pendant le live (toutes les 5 à 7 secondes) : pas besoin de recharger la source dans OBS.
- Les alertes de **cadeaux TikTok** ne sont pas ici : elles sont dans le projet `alertes-cadeaux` (dépôt `tout`), qui tourne sur ton PC.

![Écran de début](captures/overlay-debut.png)
![Objectif abonnés](captures/overlay-objectif.png)

> ℹ️ Sur l'offre gratuite de Render, le site s'endort après 15 min sans visite et met ~30 s à se réveiller. Ouvre ton site une minute avant de lancer le live ; ensuite les overlays le gardent éveillé.

## Mettre en ligne

Les changements sont sur la branche **`ccr-099a1ac2-15njha`**. Ton site en ligne ne change pas tant que tu ne l'as pas fusionnée dans `main`.

1. **Sur Render, AVANT de fusionner** : ton service → **Environment** → vérifie que `ADMIN_PASSWORD` existe, avec un vrai mot de passe (long, pas « 1234 »). Sinon l'admin sera désactivé.
2. Sur GitHub : ouvre le dépôt → **Pull requests** → **New pull request** → base `main`, compare `ccr-099a1ac2-15njha` → **Create** puis **Merge**.
3. Render redéploie tout seul. Au démarrage, le serveur crée les nouvelles tables **sans toucher à tes stats actuelles** (tu peux redémarrer autant de fois que tu veux, rien n'est dupliqué ni effacé).
4. Si Render te demande les commandes : **Build** `npm install`, **Start** `npm start` (comme avant).

### Variables d'environnement (Render → Environment)

| Variable | Obligatoire ? | À quoi ça sert |
|---|---|---|
| `DATABASE_URL` | oui (déjà là) | La base PostgreSQL de Render. |
| `ADMIN_PASSWORD` | **oui** | Le mot de passe de l'admin. Sans lui, l'admin est désactivé. |
| `ADMIN_SECRET` | non | Une longue phrase au hasard pour signer les sessions. Si tu ne la mets pas, elle est tirée du mot de passe (changer le mot de passe déconnecte alors tout le monde, ce qui est très bien). |
| `LIAISON_SECRET` | non | Le secret partagé avec les alertes cadeaux de ton PC, pour remplir le mur des légendes tout seul pendant les lives (voir « Relier tes outils »). Sans lui, la liaison est simplement coupée. |
| `PGSSL` | non | Seulement en local : `false` pour une base sans SSL. Ne la mets **pas** sur Render. |

## Relier tes outils : le mur des légendes se remplit tout seul

Pendant tes lives, les **alertes cadeaux** (le programme qui tourne sur ton PC Debian) envoient au site chaque gros cadeau (par défaut à partir de 1000 diamants, une Galaxie par exemple). Le donateur apparaît alors tout seul sur le mur des légendes 🌹.

### Mise en place (une seule fois)

1. Invente un secret : une longue phrase au hasard, par exemple en tapant `openssl rand -hex 24` dans un terminal.
2. **Sur Render** : ton service → **Environment** → ajoute `LIAISON_SECRET` avec ce secret → **Save** (Render redémarre le site).
3. **Sur ton PC**, dans le `config.json` des alertes cadeaux, section `liaisons.site` : mets l'adresse du site (`https://reseaux-titidu25050.onrender.com`), **le même secret**, et `"actif": true`.
4. Dans l'admin, onglet **🌹 Légendes**, l'interrupteur **« Ajout automatique pendant les lives »** doit être allumé (il l'est par défaut). S'il manque le secret sur Render, l'admin te le dit juste en dessous.

### Comment se comportent les cartes

- **Une seule carte par donateur**, reconnue grâce à son pseudo TikTok. S'il refait un gros cadeau, sa carte est mise à jour au lieu d'en créer une nouvelle : son **total de diamants 💎 s'additionne**, son cadeau affiché devient **son plus gros cadeau**, et la date devient celle du dernier.
- Les cartes créées pendant un live ont un petit badge **LIVE** sur le mur (et **AUTO** dans l'admin). Elles arrivent **en bas du mur** : tu peux les remonter avec ▲ ▼, les modifier (ajouter un message de remerciement par exemple) ou les supprimer comme les autres.
- **Si tu supprimes une carte automatique**, la personne **reviendra toute seule** à sa prochaine grosse alerte, avec un total qui repart de zéro. C'est voulu : pour qu'elle ne revienne pas, coupe l'interrupteur ou monte le seuil dans `config.json`.
- **Les cartes que tu as écrites à la main ne changent jamais de texte.** Si un donateur a le même nom qu'une de tes cartes (par exemple **Jean-Guy**, en ignorant les majuscules), le site relie les deux : seul son total de diamants s'ajoute. Son pseudo, son cadeau, ton message et ta date restent tels quels.
- La même alerte envoyée deux fois (par exemple si le PC a réessayé pendant que Render se réveillait) n'est comptée **qu'une fois**.
- Interrupteur coupé dans l'admin : les alertes cadeaux ne touchent plus du tout au mur. Les autres liaisons (annonce sur Discord, récap de fin de live) continuent de fonctionner, elles passent par le bot et pas par le site.

![Le mur avec des cartes ajoutées pendant un live](captures/legendes-auto.png)

### Pour les curieux : ce que reçoit le site

`POST /api/legendes/auto` avec l'en-tête `Authorization: Bearer <LIAISON_SECRET>` et un corps JSON du type :

```json
{ "eventId": "identifiant unique de l'alerte", "pseudo": "jeanguy", "nomAffiche": "Jean-Guy",
  "cadeau": "Galaxy", "nombre": 2, "diamants": 2000, "date": "2026-12-09T20:30:00Z" }
```

Réponses : `200 {"ok":true,"action":"ajoute"|"mis_a_jour"|"deja_recu"}`, `401` (mauvais secret), `400` (corps invalide), `429` (trop d'envois : 120 par minute, ou 10 faux secrets en 15 min), `503` (secret pas réglé sur Render, ou interrupteur coupé).

## Lancer en local (sur ton PC)

Il te faut Node.js 18 ou plus et une base PostgreSQL.

```bash
npm install
PGSSL=false DATABASE_URL=postgres://postgres@localhost:5432/site ADMIN_PASSWORD=test npm start
# puis ouvre http://localhost:3000
```

### Tests

```bash
# Base de test (elle est VIDÉE à chaque fois : jamais la base de Render !)
TEST_DATABASE_URL=postgres://postgres@localhost:5432/site_test npm test
```

Les tests vérifient la connexion et la limite d'essais, les jetons (faux, expirés), que chaque route d'écriture est protégée, la migration sur une base « comme aujourd'hui » (relancée deux fois), et toutes les actions des légendes, du planning, des clips, des overlays et du kit média.

## Organisation des fichiers

```
server.js          démarrage (migration de la base puis serveur)
src/app.js         toutes les routes de l'API
src/db.js          connexion PostgreSQL, création des tables, textes par défaut
src/auth.js        mot de passe, sessions, limite d'essais
src/limite.js      limite de débit (liaison avec les alertes cadeaux)
src/outils.js      petites fonctions (lecture des nombres, liens YouTube…)
public/            tout ce qui est visible sur le site (pages, css, js, overlays)
test/              tests automatiques
captures/          captures d'écran pour ce README
```
