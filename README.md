# Trouve Un Prof - Backend

API de la plateforme Trouve Un Prof (anciennement AlloProf, site : https://trouveunprof.com) : mise en relation de clients avec des professeurs de maison, planning des séances, émargement par code secret et suivi des paiements.

Stack : Node.js (>= 20), Express 5, Sequelize 6, MySQL 8.0.16+ ou MariaDB 10.5+ (dev : MariaDB 11.8 chez Hostinger).

## Démarrage

```bash
npm install
cp .env.example .env        # puis renseigner DB_* , JWT_SECRET et ADMIN_*
npm run db:create           # crée la base en utf8mb4 (inutile chez Hostinger : base créée dans hPanel)
npm run db:migrate          # initialisation manuelle uniquement sur une base neuve
npm run db:seed             # villes, spécialités et niveaux de départ
npm run admin:create        # crée le compte administrateur défini dans .env
npm run dev                 # http://localhost:4000/api/health
npm test                    # tests (sans base de données)
npm run jobs:run            # lance à la main les tâches quotidiennes
```

## Structure

```
config/        configuration Sequelize (app + sequelize-cli)
models/        modèles Sequelize et associations
migrations/    évolutions du schéma (source de vérité de la base)
seeders/       données de référence
controllers/   logique des routes
routes/        déclaration des routes (préfixe /api)
middleware/    auth, gestion d'erreurs...
services/      logique métier (planning, séances, paiements, notifications, emails...)
validators/    schémas Zod des entrées
jobs/          tâches planifiées (node-cron)
utils/         utilitaires (AppError, dates, fragments de requêtes...)
scripts/       scripts ponctuels (création admin)
tests/         tests Jest + Supertest
docs/          cahier des charges et modélisation
```

## Conventions

- Le schéma évolue **uniquement par migration** (`npx sequelize-cli migration:generate --name ...`), jamais avec `sequelize.sync()` : les contraintes `CHECK` et la colonne générée `assignations.active_demande_id` n'existent que dans les migrations.
- Les attributs JS sont en camelCase, les colonnes en snake_case (`underscored: true`).
- Les erreurs métier se lèvent avec `AppError` (`throw AppError.notFound('Demande introuvable')`) ; le middleware `errorHandler` traduit aussi les erreurs Zod et Sequelize en réponses JSON propres.
- `User.toJSON()` retire `passwordHash` et `Seance.toJSON()` retire `codeSecret` : le code n'est renvoyé explicitement qu'au client concerné.
- Dates métier (`date_seance`, `date_debut`...) manipulées en chaînes `AAAA-MM-JJ` ; « aujourd'hui » = date locale de Paris (`Europe/Paris`).
- Chaque connexion MySQL passe en mode strict (`config/database.js`) : certains hébergeurs ne l'activent pas et tronqueraient les valeurs invalides en silence.
- Inclure les relations via les fonctions de `utils/query.js` : Sequelize modifie les objets d'include, ne jamais partager le même objet entre deux includes.

## API

Toutes les routes sont préfixées par `/api`. JWT dans l'en-tête `Authorization: Bearer <token>` ; changer son mot de passe invalide les jetons émis avant. Les listes paginées acceptent `?page=&limit=` (max 100) et renvoient `{ data, total, page, limit }`.

### Public & authentification

| Méthode | Route | Rôle |
|---|---|---|
| GET | `/referentiels` | Villes, spécialités, niveaux actifs (formulaire de demande) |
| POST | `/auth/register` | Inscription d'un client |
| POST | `/auth/login` | Connexion par email **ou** téléphone (`identifiant`, `password`) |
| GET | `/auth/me` | Utilisateur connecté + profil |
| POST | `/auth/password/change` | Renvoie un nouveau jeton |
| POST | `/auth/password/forgot` | Lien de reset par email (valable 1 h) |
| POST | `/auth/password/reset` | `token` + nouveau `password` |
| POST | `/auth/invitation/accept` | Le prof choisit son mot de passe (lien valable 7 j) |
| GET | `/notifications?nonLues=true` | Notifications de l'utilisateur connecté (+ compteur `nonLues`) |
| POST | `/notifications/:id/lire` · `/notifications/lire-tout` | Marquer comme lu |

Connexion, inscription, reset et invitation sont limités à 10 requêtes / 15 min / IP.

### Emails

Envoyés par SMTP (boîte Hostinger) via `services/emailService.js`, au format HTML aux couleurs de la marque, avec une version texte. Variables : `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM` (même adresse que `SMTP_USER`). Tant que `SMTP_USER` ou `SMTP_PASSWORD` est vide, rien ne part : l'email est affiché dans la console (une seule ligne en production).

- **Vérification de l'email** : à l'inscription, un code à 6 chiffres (valable 15 min, 5 essais, un renvoi par minute). Un client ne peut pas créer de demande tant que son email n'est pas confirmé (`403`, `code: EMAIL_NON_VERIFIE`). Routes : `POST /auth/email/verifier`, `POST /auth/email/renvoyer`.
- **Invitation des profs** : par email, et lien renvoyé à l'admin pour WhatsApp.
- **Mot de passe oublié** : lien valable 1 h.
- **Notifications** : chaque notification de la liste `TYPES_AVEC_EMAIL` (`services/notificationService.js`) part aussi par email, après le commit de la transaction et sans bloquer la réponse. La séance validée n'est pas envoyée par email. Un échec d'envoi est journalisé et n'annule jamais l'action.

### Client (`/client`, rôle CLIENT)

| Méthode | Route | Rôle |
|---|---|---|
| POST | `/client/demandes` | Nouvelle demande (ville, niveau, spécialités, budget, jours souhaités...) |
| GET | `/client/demandes?statut=` | Ses demandes |
| GET | `/client/demandes/:id` | Détail + prof assigné et planning (sans le tarif prof) |
| POST | `/client/demandes/:id/annuler` | Possible tant que la demande n'est pas assignée |
| GET | `/client/seances?annee=&mois=` | Calendrier du mois |
| GET | `/client/seances/aujourdhui` | Séances du jour **avec le code secret** à transmettre au prof |
| GET | `/client/paiements` | Ses paiements |

### Professeur (`/prof`, rôle PROFESSEUR)

| Méthode | Route | Rôle |
|---|---|---|
| GET | `/prof/assignations?statut=` | Ses missions (client, adresse, planning ; sans le tarif client). Par défaut : hors terminées |
| GET | `/prof/seances?annee=&mois=` | Calendrier du mois |
| POST | `/prof/seances/:id/valider` | `{ code }` : valide la présence (le jour J uniquement, bloqué après 5 erreurs) |
| GET | `/prof/paiements` | Paiements reçus |

### Admin (`/admin`, rôle ADMIN)

| Méthode | Route | Rôle |
|---|---|---|
| GET · POST · PATCH | `/admin/villes` · `/admin/specialites` · `/admin/niveaux` | Référentiels (pas de suppression : `estActive: false`) |
| GET | `/admin/demandes?statut=&villeId=` | Demandes avec le client |
| GET · PATCH | `/admin/demandes/:id` | Détail · `statut` (EN_ATTENTE, EN_RECHERCHE, REJETEE) et `noteAdmin` |
| GET | `/admin/demandes/:id/professeurs-compatibles` | Profs disponibles de la ville et du niveau, triés par spécialités couvertes puis charge |
| GET · POST | `/admin/professeurs` | Liste (filtres `q`, `villeId`, `specialiteId`, `niveauId`, `disponibilite`) · création + invitation |
| GET · PATCH | `/admin/professeurs/:id` | Détail (avec assignations) · modification (infos, disponibilité, référentiels) |
| POST | `/admin/professeurs/:id/invitation` | Régénère l'invitation |
| GET | `/admin/clients?q=` · `/admin/clients/:id` | Clients et leurs demandes |
| PATCH | `/admin/users/:id/statut` | `ACTIF` / `SUSPENDU` (effet immédiat) |
| GET · POST | `/admin/assignations` | Liste · création (`creneaux` hebdo, tarifs, `uniteTarif`) : génère les séances du mois et du mois suivant |
| GET · PATCH | `/admin/assignations/:id` | Détail + paiements · `dateFin`, tarifs |
| PATCH | `/admin/assignations/:id/statut` | `SUSPENDUE` (annule les séances à venir), `ACTIVE` (les restaure), `TERMINEE` (+ `relancerDemande`) |
| PUT | `/admin/assignations/:id/creneaux` | Remplace le planning (séances futures recréées) |
| POST | `/admin/assignations/:id/seances` | `{ annee, mois }` : planifie un mois plus lointain |
| GET | `/admin/assignations/:id/recap?annee=&mois=` | Séances du mois, montants dus / payés / restants client et prof, marge, `moisComplet` |
| GET · PATCH | `/admin/seances?annee=&mois=` · `/admin/seances/:id` | Calendrier · correction (`statut`, `motifAnnulation`, `debloquer`) |
| GET · POST · PATCH · DELETE | `/admin/paiements` | Paiements (`sens` CLIENT_VERS_ADMIN / ADMIN_VERS_PROF, plusieurs tranches possibles) |

### Règles appliquées par l'API

- Un prof ne peut pas avoir deux créneaux qui se chevauchent sur ses assignations actives ; une demande n'a qu'une assignation active.
- Le code secret d'une séance est généré au premier affichage par le client le jour J. Le prof ne peut valider que ce jour-là ; après 5 codes faux la séance est bloquée et l'admin prévenu (déblocage : `PATCH /admin/seances/:id { debloquer: true }`).
- Chaque nuit à 00:05 (et au démarrage) : les séances non validées des jours passés passent `MANQUEE`, et les séances du mois courant et suivant sont générées. `DISABLE_JOBS=true` désactive ces tâches.
- Les notifications sont créées automatiquement : nouvelle demande / annulation (admin), changement de statut de demande (client), assignation et planning (client + prof), séance validée (client), blocage (admin), paiement réglé (destinataire).

## Documentation

La modélisation et les règles de gestion sont dans [docs/alloprof_modelisation.md](docs/alloprof_modelisation.md).

## Mise à niveau des tarifs et des paiements

Sur une base existante, le démarrage du backend (`node server.js` ou `npm start`)
vérifie les migrations avant de servir les requêtes et de lancer les tâches planifiées.
Le frontend ne touche jamais au schéma. Déployer le backend puis le frontend.
Ne pas ajouter de commande de migration à la compilation ni de deuxième processus de migration.

### Déploiement

1. Avant le déploiement, vérifier qu’une sauvegarde récente de la base cible est restaurable.
2. Inclure les fichiers de `migrations/`, `config/startupMigrations.json` et `services/startupMigrations.js`.
   Le compte MySQL doit pouvoir utiliser GET_LOCK, lire et compléter SequelizeMeta,
   créer la nouvelle table et référencer assignations. Aucun besoin de sequelize-cli au démarrage.
3. Redémarrer le backend. Contrôler le journal `[migration] Schéma à jour` et la réponse de
   `GET /api/health`. Un redémarrage sans changement applique zéro migration.

La migration `20261230000000-tarifs.js` ajoute `tarifs_assignation` sans modifier les lignes
existantes. Les tarifs écrasés avant la mise à niveau ne sont pas récupérables par cette migration.
En cas de retour à l’ancienne version, conserver cette table et son historique.

### Préparer les migrations suivantes

Les quatre migrations du socle doivent déjà figurer dans `SequelizeMeta`.
Sur une base entièrement neuve uniquement, utiliser la procédure d’initialisation en début de fichier.
Ne jamais modifier une migration déjà déployée. Créer un nouveau fichier JS daté, avec
une seule instruction SQL additive dans `up(queryInterface)` via `queryInterface.sequelize.query`.
Limiter les changements automatiques à une création de table ou un ajout de colonne compatible
avec les données et l'ancienne version. Éviter les suppressions en cascade et les retours destructifs.
Tester sur une copie isolée, examiner le SQL, puis ajouter le nom du fichier et son empreinte
(`sha256sum migrations/<fichier>.js`) à la fin de `approved` dans `config/startupMigrations.json`.
Livrer les deux fichiers ensemble. L’empreinte lie la validation au fichier relu.
Pour une transformation de données, préparer une intervention distincte avec sauvegarde et contrôle.

### En cas d'arrêt

Le serveur refuse de démarrer si un fichier manque, si l’historique est incohérent, si le
verrou de démarrage est indisponible ou si la migration échoue. Le verrou MySQL protège
les instances connectées au même serveur. Les DDL MySQL peuvent être validés avant
l’écriture dans SequelizeMeta. Après une interruption, comparer le schéma réel et
`SELECT name FROM SequelizeMeta ORDER BY name` avant toute correction. Ne pas supprimer
une table ni lancer un undo pour débloquer le démarrage. Aucun rollback ou seed automatique.

### Règles de facturation

- Lors d’un changement, les mois passés et les mois ayant déjà un paiement PAYE conservent les deux tarifs et leur unité. Les autres mois utilisent le nouveau tarif.
- Le forfait mensuel est nul hors période ou sans séance. Sinon, multiplier le forfait par la proportion de séances non annulées parmi les séances enregistrées du mois. Une séance manquée compte dans le forfait.
- Le paiement d’un professeur peut rester en attente. Le passage à PAYE exige un mois terminé sans séance PREVUE. Hors période, la création d’un paiement renvoie 409.
- Une prolongation ou une reprise vérifie les conflits de créneaux. La modification du planning pendant une suspension prend effet à la reprise.

En recette, vérifier le changement de tarif après paiement, le refus d’un règlement
professeur anticipé, la prolongation sur un créneau occupé et le remplacement du planning
pendant une suspension. Contrôler les calendriers des deux utilisateurs après reprise.

## Lancement France

Les cinq migrations `20261230000100` à `20261230000104` ajoutent des colonnes
facultatives sans réécrire les données métier. Le compte SQL du backend doit avoir
le droit ALTER sur les tables concernées. Déployer aussi `data/communes-fr.json`
et le manifeste de migrations. Les nouvelles demandes sont en EUR. Leur devise
suit les assignations et les paiements. Une devise nulle désigne les anciens FCFA.
Aucun taux de change n’est appliqué. Les horaires de cours sont en heure de Paris,
y compris pour les départements d’outre-mer. Les heures déjà saisies restent inchangées.

- `GET /api/communes?q=...` recherche par nom ou code postal, 50 suggestions maximum.
  Sans saisie, une sélection de grandes villes est affichée.
- `POST /api/communes` avec `{"code":"75056"}` sélectionne une commune par code INSEE.
  Ces deux routes sont réservées aux clients et administrateurs. Le catalogue est local.
  La ville est créée une seule fois, à sa première sélection, et peut être désactivée.
  Les villes historiques sans code INSEE restent visibles sur leurs dossiers.
- `PATCH /api/client/seances/:id/decaler` reçoit `dateSeance` et `heureDebut`.
  Le cours conserve sa durée. Le code du jour éventuel est invalidé.
- `PUT /api/client/assignations/:id/creneaux` reçoit une liste `creneaux` comme
  l’éditeur admin. La famille conserve le nombre et les durées des séances.
  Les deux modifications du planning prennent effet directement et déclenchent
  des notifications pour le professeur et les administrateurs actifs.
