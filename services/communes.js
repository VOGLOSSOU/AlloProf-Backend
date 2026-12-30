const communes = require('../data/communes-fr.json');
const AppError = require('../utils/AppError');

const normaliser = (s) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
  .replace(/œ/g, 'oe').replace(/[^a-z0-9]/g, '');
const index = new Map(communes.map(([code, nom, departement, codesPostaux]) =>
  [code, { code, nom, departement, codesPostaux, cle: normaliser(nom) }]));
const noms = new Map();
for (const c of index.values()) {
  const cle = c.cle + c.departement;
  noms.set(cle, (noms.get(cle) || 0) + 1);
}
const principales = ['75056', '13055', '69123', '31555', '06088', '44109', '34172', '67482', '33063', '59350', '35238', '51454'];
const afficher = ({ code, nom, departement, codesPostaux }) => ({ code, nom, departement, codesPostaux });

function rechercher(q) {
  const cle = normaliser(q);
  if (!cle) return principales.map((code) => index.get(code)).filter(Boolean).map(afficher);
  const exacts = [];
  const debut = [];
  const autres = [];
  const postal = /^\d+$/.test(cle);
  for (const c of index.values()) {
    if (c.cle === cle) exacts.push(c);
    else if (postal ? c.codesPostaux.some((cp) => cp.startsWith(cle)) : c.cle.startsWith(cle)) debut.push(c);
    else if (!postal && c.cle.includes(cle)) autres.push(c);
  }
  return [...exacts, ...debut, ...autres].slice(0, 50).map(afficher);
}

async function selectionner(code, Ville) {
  const c = index.get(code);
  if (!c) throw AppError.badRequest('Commune française inconnue');
  const [ville] = await Ville.findOrCreate({
    where: { codeInsee: code },
    defaults: { nom: noms.get(c.cle + c.departement) > 1
      ? `${c.nom} (${c.departement} · ${code})` : `${c.nom} (${c.departement})` },
  });
  if (!ville.estActive) throw AppError.conflict('Cette commune est désactivée');
  return ville;
}

module.exports = { rechercher, selectionner };
