'use strict';

// Preferences detaillees de la demande (heures, rythme, duree, sexe du prof, lieu)
// + sexe du prof, pour filtrer les profs compatibles selon la preference du client.
// Colonnes ajoutees avec une valeur par defaut : l'ancien code continue de fonctionner.
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.query(`
      ALTER TABLE demandes
        ADD COLUMN plages_horaires      JSON NULL AFTER jours_souhaites,
        ADD COLUMN seances_par_semaine  TINYINT UNSIGNED NULL AFTER plages_horaires,
        ADD COLUMN duree_seance_minutes SMALLINT UNSIGNED NULL AFTER seances_par_semaine,
        ADD COLUMN sexe_prof_souhaite   ENUM('HOMME','FEMME','INDIFFERENT') NOT NULL DEFAULT 'INDIFFERENT' AFTER duree_seance_minutes,
        ADD COLUMN lieu_cours           ENUM('DOMICILE','EN_LIGNE','INDIFFERENT') NOT NULL DEFAULT 'DOMICILE' AFTER sexe_prof_souhaite,
        ADD CONSTRAINT chk_demandes_seances_semaine CHECK (seances_par_semaine IS NULL OR seances_par_semaine BETWEEN 1 AND 7),
        ADD CONSTRAINT chk_demandes_duree CHECK (duree_seance_minutes IS NULL OR duree_seance_minutes BETWEEN 30 AND 480)
    `);
    await queryInterface.sequelize.query(
      "ALTER TABLE professeurs ADD COLUMN sexe ENUM('HOMME','FEMME') NULL AFTER bio",
    );
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query('ALTER TABLE professeurs DROP COLUMN sexe');
    await queryInterface.sequelize.query(`
      ALTER TABLE demandes
        DROP CONSTRAINT chk_demandes_duree,
        DROP CONSTRAINT chk_demandes_seances_semaine,
        DROP COLUMN lieu_cours,
        DROP COLUMN sexe_prof_souhaite,
        DROP COLUMN duree_seance_minutes,
        DROP COLUMN seances_par_semaine,
        DROP COLUMN plages_horaires
    `);
  },
};
