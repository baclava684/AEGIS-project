/**
 * Classification prudente d'un texte de licence (outil de développement du registre de dépôts).
 * Retourne les licences reconnues, une famille (permissive, copyleft faible, copyleft fort, copyleft réseau,
 * source disponible / restrictions commerciales, inconnue) et une indication `requires_review`.
 * C'est une aide au tri, pas un avis juridique : toute licence non permissive ou ambiguë doit être relue.
 */
const RULES = [
  // Restrictions commerciales / non OSI : à tester en premier (elles accompagnent souvent un texte permissif).
  { spdx: 'Commons-Clause', family: 'source_available', re: /commons clause/i },
  { spdx: 'SSPL-1.0', family: 'source_available', re: /server side public license/i },
  { spdx: 'BUSL-1.1', family: 'source_available', re: /business source license/i },
  { spdx: 'Elastic-2.0', family: 'source_available', re: /elastic license/i },
  { spdx: 'Sustainable-Use-License', family: 'source_available', re: /sustainable use license/i },
  { spdx: 'FSL', family: 'source_available', re: /functional source license/i },
  { spdx: 'PolyForm', family: 'source_available', re: /polyform/i },
  // Volontairement étroit : « all rights reserved » apparaît aussi dans des avis tiers de projets permissifs.
  { spdx: 'Proprietary/Commercial', family: 'source_available', re: /commercial licen[cs]e is required|highsoft/i },
  // Titres de licence (« … PUBLIC LICENSE » suivi de « Version N ») et non simples mentions : la GPLv3 cite l'AGPL
  // (§13), la LGPL cite la GPL, la MPL-2.0 cite les trois comme « Secondary Licenses ».
  { spdx: 'AGPL-3.0', family: 'network_copyleft', re: /gnu affero general public license\s+version\s+3/i },
  { spdx: 'LGPL', family: 'weak_copyleft', re: /gnu (lesser|library) general public license\s+version\s+[23]/i },
  { spdx: 'GPL', family: 'strong_copyleft', re: /gnu general public license\s+version\s+[23]/i },
  { spdx: 'MPL-2.0', family: 'weak_copyleft', re: /mozilla public license/i },
  { spdx: 'EPL', family: 'weak_copyleft', re: /eclipse public license/i },
  { spdx: 'Apache-2.0', family: 'permissive', re: /apache license[,\s]+version 2\.0/i },
  // NCSA : préambule de la MIT, plus les conditions de redistribution de la BSD ; à distinguer de l'une et de l'autre.
  { spdx: 'NCSA', family: 'permissive', re: /permission is hereby granted, free of charge[\s\S]{0,900}redistributions of source code must (retain|reproduce)/i },
  { spdx: 'MIT', family: 'permissive', re: /permission is hereby granted, free of charge/i },
  { spdx: 'BSD-3-Clause', family: 'permissive', re: /neither the name of .{0,200} nor the names of/is },
  { spdx: 'BSD-2-Clause', family: 'permissive', re: /redistribution and use in source and binary forms, with or without\s+modification, are permitted/i },
  { spdx: 'ISC', family: 'permissive', re: /permission to use, copy, modify, and\/?or distribute this software for any\s+purpose/i },
  { spdx: 'PostgreSQL', family: 'permissive', re: /postgresql (database management system|global development group)[\s\S]{0,600}permission to use, copy, modify, and distribute/i },
  { spdx: 'Unlicense', family: 'permissive', re: /this is free and unencumbered software released into the public domain/i },
  { spdx: 'CC0-1.0', family: 'permissive', re: /creative commons.{0,40}cc0|cc0 1\.0 universal/i },
  { spdx: 'CC-BY-SA', family: 'strong_copyleft', re: /creative commons attribution-sharealike/i },
  { spdx: 'CC-BY', family: 'permissive', re: /creative commons attribution(?!-)/i },
  { spdx: 'Zlib', family: 'permissive', re: /this software is provided 'as-is', without any express or implied/i },
];

const FAMILY_RANK = { source_available: 5, network_copyleft: 4, strong_copyleft: 3, weak_copyleft: 2, permissive: 1, unknown: 0 };

export function classifyLicence(text, manifestLicence = null) {
  const body = String(text || '');
  const found = RULES.filter((r) => r.re.test(body));
  // « GPL » apparaît aussi dans les textes LGPL/AGPL (renvois) : ne garder GPL seul que s'il n'est pas expliqué par eux.
  let matches = found.filter((r) => !(r.spdx === 'GPL' && found.some((o) => o.spdx === 'LGPL' || o.spdx === 'AGPL-3.0')));
  if (matches.some((r) => r.spdx === 'NCSA')) matches = matches.filter((r) => !['MIT', 'BSD-3-Clause', 'BSD-2-Clause'].includes(r.spdx));
  if (matches.some((r) => r.spdx === 'BSD-3-Clause')) matches = matches.filter((r) => r.spdx !== 'BSD-2-Clause');
  const spdxList = [...new Set(matches.map((r) => r.spdx))];
  const manifest = typeof manifestLicence === 'string' && manifestLicence.trim() ? manifestLicence.trim() : null;
  if (!spdxList.length && manifest) {
    const fam = /AGPL/i.test(manifest) ? 'network_copyleft' : /LGPL|MPL|EPL/i.test(manifest) ? 'weak_copyleft' : /GPL/i.test(manifest) ? 'strong_copyleft'
      : /^(MIT|ISC|Apache-2\.0|BSD-[23]-Clause|0BSD|Unlicense|CC0-1\.0)$/i.test(manifest) ? 'permissive' : 'unknown';
    return { spdx: manifest, licences: [manifest], family: fam, source: 'manifest', requires_review: fam !== 'permissive' };
  }
  if (!spdxList.length) return { spdx: body.trim() ? 'UNRECOGNISED' : 'NONE_FOUND', licences: [], family: 'unknown', source: body.trim() ? 'licence_file' : 'none', requires_review: true };
  const family = matches.reduce((worst, r) => (FAMILY_RANK[r.family] > FAMILY_RANK[worst] ? r.family : worst), 'permissive');
  const dual = spdxList.length > 1;
  return {
    spdx: spdxList.join(' + '),
    licences: spdxList,
    family,
    source: 'licence_file',
    // Plusieurs licences (double licence, exceptions, sous-composants) ou famille non permissive : relecture humaine.
    requires_review: family !== 'permissive' || dual,
  };
}
