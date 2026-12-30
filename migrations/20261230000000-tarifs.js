'use strict';

module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.query(`
      CREATE TABLE tarifs_assignation (
        assignation_id BIGINT UNSIGNED NOT NULL,
        fin DATE NOT NULL,
        ponctuel BOOLEAN NOT NULL,
        unite_tarif ENUM('SEANCE','HEURE','MOIS') NOT NULL,
        tarif_client DECIMAL(12,2) NOT NULL,
        tarif_prof DECIMAL(12,2) NOT NULL,
        PRIMARY KEY (assignation_id, fin, ponctuel),
        FOREIGN KEY (assignation_id) REFERENCES assignations(id)
      ) ENGINE=InnoDB
    `);
  },
  async down() {
    throw new Error('Retour automatique interdit pour préserver les tarifs historiques');
  },
};
