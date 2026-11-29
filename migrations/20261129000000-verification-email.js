'use strict';

// Verification de l'email a l'inscription (code a 6 chiffres envoye par email).
// Les comptes deja existants sont consideres comme verifies, pour ne bloquer personne.
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.query(
      'ALTER TABLE users ADD COLUMN email_verifie_le DATETIME NULL AFTER email',
    );
    await queryInterface.sequelize.query('UPDATE users SET email_verifie_le = created_at');
    await queryInterface.sequelize.query(
      "ALTER TABLE user_tokens MODIFY COLUMN type ENUM('INVITATION','RESET_PASSWORD','OTP','VERIFICATION_EMAIL') NOT NULL",
    );
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query("DELETE FROM user_tokens WHERE type = 'VERIFICATION_EMAIL'");
    await queryInterface.sequelize.query(
      "ALTER TABLE user_tokens MODIFY COLUMN type ENUM('INVITATION','RESET_PASSWORD','OTP') NOT NULL",
    );
    await queryInterface.sequelize.query('ALTER TABLE users DROP COLUMN email_verifie_le');
  },
};
