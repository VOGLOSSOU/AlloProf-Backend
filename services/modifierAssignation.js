const { sequelize, Assignation, Professeur, Demande } = require('../models');
const AppError = require('../utils/AppError');

// Sérialiser les écritures de planning pour un même professeur avant toute lecture des créneaux.
async function modifierAssignation(id, operation) {
  const initial = await Assignation.findByPk(id);
  if (!initial) throw AppError.notFound();
  return sequelize.transaction(async (transaction) => {
    await Professeur.findByPk(initial.professeurId, { transaction, lock: true });
    const assignation = await Assignation.findByPk(id, {
      include: [{ model: Demande, as: 'demande' }], transaction, lock: true,
    });
    if (!assignation) throw AppError.notFound('Assignation introuvable');
    return operation(assignation, transaction);
  });
}

module.exports = { modifierAssignation };
