const { Op } = require('sequelize');
const { Ville, Specialite, Niveau } = require('../models');
const AppError = require('../utils/AppError');

// Formulaire de demande : uniquement les valeurs actives
async function listActifs(req, res) {
  const [villes, specialites, niveaux] = await Promise.all([
    Ville.findAll({ where: { estActive: true, codeInsee: { [Op.ne]: null } }, order: [['nom', 'ASC']] }),
    Specialite.findAll({ where: { estActive: true }, order: [['libelle', 'ASC']] }),
    Niveau.findAll({ where: { estActive: true }, order: [['ordre', 'ASC']] }),
  ]);
  res.json({ villes, specialites, niveaux });
}

// CRUD admin, identique pour les trois referentiels.
// Pas de suppression : on desactive (estActive = false) pour garder l'historique.
function crudFor(Model, order) {
  return {
    async list(req, res) {
      res.json(await Model.findAll({ order, ...(Model === Ville && { where: { codeInsee: { [Op.ne]: null } } }) }));
    },

    async create(req, res) {
      if (Model === Ville) throw AppError.badRequest('Sélectionnez une commune française dans le catalogue');
      res.status(201).json(await Model.create(req.body));
    },

    async update(req, res) {
      const item = await Model.findByPk(req.params.id);
      if (!item) throw AppError.notFound();
      if (Model === Ville && item.codeInsee && req.body.nom && req.body.nom !== item.nom) {
        throw AppError.conflict('Le nom officiel de la commune ne peut pas être modifié');
      }
      res.json(await item.update(req.body));
    },
  };
}

module.exports = {
  listActifs,
  villes: crudFor(Ville, [['nom', 'ASC']]),
  specialites: crudFor(Specialite, [['libelle', 'ASC']]),
  niveaux: crudFor(Niveau, [['ordre', 'ASC']]),
};
