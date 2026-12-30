'use strict';

module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.query('ALTER TABLE seances ADD COLUMN origine VARCHAR(19) NULL');
  },
  async down() {
    throw new Error('Conserver la colonne pour préserver les données existantes');
  },
};
