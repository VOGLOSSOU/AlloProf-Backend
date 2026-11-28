const { z } = require('zod');
const { id, ids, montant, texteOptionnel, pagination } = require('./common');

const JOURS = ['LUNDI', 'MARDI', 'MERCREDI', 'JEUDI', 'VENDREDI', 'SAMEDI', 'DIMANCHE'];
const STATUTS = ['EN_ATTENTE', 'EN_RECHERCHE', 'ASSIGNEE', 'ANNULEE', 'REJETEE'];
const PLAGES = ['MATIN', 'APRES_MIDI', 'SOIR'];

const create = z.object({
  villeId: id,
  quartier: texteOptionnel(120),
  niveauId: id,
  typeBeneficiaire: z.enum(['ENFANT', 'SOI_MEME']),
  description: z.string().trim().min(10, 'Decrivez votre besoin (10 caracteres minimum)').max(5000),
  budget: montant.optional().nullable(),
  joursSouhaites: z.array(z.enum(JOURS)).max(7).transform((jours) => [...new Set(jours)]).optional().nullable(),
  // Preferences : toutes facultatives (null ou absent = pas de preference)
  plagesHoraires: z.array(z.enum(PLAGES)).max(3).transform((plages) => [...new Set(plages)]).optional().nullable(),
  seancesParSemaine: z.coerce.number().int().min(1, 'Au moins 1 seance par semaine').max(7, '7 seances par semaine maximum').optional().nullable(),
  dureeSeanceMinutes: z.coerce.number().int().min(30, 'Duree minimale : 30 minutes').max(480, 'Duree maximale : 8 heures').optional().nullable(),
  sexeProfSouhaite: z.enum(['HOMME', 'FEMME', 'INDIFFERENT']).default('INDIFFERENT'),
  lieuCours: z.enum(['DOMICILE', 'EN_LIGNE', 'INDIFFERENT']).default('DOMICILE'),
  caracteristiquesProf: texteOptionnel(2000),
  specialiteIds: ids,
});

const list = z.object({
  statut: z.enum(STATUTS).optional(),
  villeId: id.optional(),
  ...pagination,
});

// L'admin fait avancer la demande ; ASSIGNEE est pose par la creation d'une assignation
const adminUpdate = z.object({
  statut: z.enum(['EN_ATTENTE', 'EN_RECHERCHE', 'REJETEE']).optional(),
  noteAdmin: texteOptionnel(5000),
});

module.exports = { create, list, adminUpdate };
