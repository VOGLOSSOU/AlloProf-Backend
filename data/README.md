# Communes françaises

Source : API Découpage administratif, geo.api.gouv.fr, extraction du 30 décembre 2026.
https://geo.api.gouv.fr/decoupage-administratif/communes

Le fichier communes-fr.json contient 34 875 entrées réparties entre la métropole
et les départements 971, 972, 973, 974 et 976. Chaque ligne représente un tableau
de quatre éléments : code INSEE, nom, département, liste des codes postaux.

Pour renouveler le catalogue, récupérer les champs nom, code, codeDepartement,
codesPostaux de https://geo.api.gouv.fr/communes puis conserver les départements
à deux caractères et les cinq départements ci-dessus. Garder les codes en texte.
Les changements de codes et fusions de communes nécessitent une revue avant publication.
