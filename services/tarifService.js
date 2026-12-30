const { Op, QueryTypes } = require('sequelize');
const { sequelize, Paiement } = require('../models');
const { today, monthOf, addMonths, monthBounds } = require('../utils/dates');

// Une version couvre tous les mois jusqu'à sa borne, sauf ceux déjà archivés.
async function archiverTarif(a, values, transaction) {
  const changed = (values.uniteTarif && values.uniteTarif !== a.uniteTarif)
    || ['tarifClient', 'tarifProf'].some((key) => key in values && Number(values[key]) !== Number(a[key]));
  if (!changed) return;

  const current = monthOf(today());
  const paiements = await Paiement.findAll({
    attributes: ['annee', 'mois'],
    where: { assignationId: a.id, statut: 'PAYE', annee: { [Op.gte]: current.annee } },
    transaction,
  });
  const limite = monthBounds(addMonths(current, -1)).fin;
  const regles = new Set(paiements.map((p) => monthBounds(p).fin).filter((fin) => fin > limite));
  // Un paiement anticipé ne doit pas figer les mois intermédiaires.
  for (const fin of [limite, ...regles]) {
    if (fin < a.dateDebut) continue;
    await sequelize.query(`
      INSERT INTO tarifs_assignation (assignation_id, fin, ponctuel, unite_tarif, tarif_client, tarif_prof)
      VALUES (?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE fin = fin
    `, { replacements: [a.id, fin, fin !== limite, a.uniteTarif, a.tarifClient, a.tarifProf], transaction });
  }
}

async function tarifDuMois(a, periode, transaction) {
  const [tarif] = await sequelize.query(`
    SELECT unite_tarif AS uniteTarif, tarif_client AS tarifClient, tarif_prof AS tarifProf
    FROM tarifs_assignation WHERE assignation_id = ? AND (fin = ? OR (ponctuel = 0 AND fin > ?))
    ORDER BY fin, ponctuel DESC LIMIT 1
  `, { replacements: [a.id, monthBounds(periode).fin, monthBounds(periode).fin], type: QueryTypes.SELECT, transaction });
  return tarif ? { ...a.get({ plain: true }), ...tarif } : a;
}

module.exports = { archiverTarif, tarifDuMois };
