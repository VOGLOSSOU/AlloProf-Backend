'use strict';

module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.query('ALTER TABLE villes ADD COLUMN code_insee CHAR(5) NULL UNIQUE');
  },
  async down() {
    throw new Error('Conserver la colonne pour préserver les données existantes');
  },
};
