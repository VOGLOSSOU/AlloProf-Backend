'use strict';

module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.query('ALTER TABLE assignations ADD COLUMN devise CHAR(3) NULL');
  },
  async down() {
    throw new Error('Conserver la colonne pour préserver les données existantes');
  },
};
