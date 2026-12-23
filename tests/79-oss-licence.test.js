import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyLicence } from '../scripts/oss-licence.js';

test('Registre OSS : classification prudente des licences', () => {
  const mit = 'MIT License\n\nPermission is hereby granted, free of charge, to any person obtaining a copy';
  assert.deepEqual([classifyLicence(mit).spdx, classifyLicence(mit).family, classifyLicence(mit).requires_review], ['MIT', 'permissive', false]);
  assert.equal(classifyLicence('                                 Apache License\n                           Version 2.0, January 2004').spdx, 'Apache-2.0', 'en-tête réel du fichier LICENSE');
  assert.equal(classifyLicence('Licensed under the Apache License, Version 2.0').spdx, 'Apache-2.0');
  const commons = `${'Licensed under the Apache License, Version 2.0'}\n"Commons Clause" License Condition v1.0 ... the right to Sell`;
  const c = classifyLicence(commons);
  assert.equal(c.family, 'source_available', 'Commons Clause l’emporte sur Apache');
  assert.equal(c.requires_review, true);
  const lgpl = 'GNU LESSER GENERAL PUBLIC LICENSE\nVersion 3 ... incorporates the terms of version 3 of the GNU General Public License';
  assert.deepEqual([classifyLicence(lgpl).spdx, classifyLicence(lgpl).family], ['LGPL', 'weak_copyleft'], 'renvoi à la GPL non compté comme GPL');
  assert.equal(classifyLicence('GNU AFFERO GENERAL PUBLIC LICENSE Version 3').family, 'network_copyleft');
  assert.equal(classifyLicence('Business Source License 1.1').family, 'source_available');
  assert.equal(classifyLicence('Sustainable Use License Version 1.0').family, 'source_available');
  const bsd3 = 'Redistribution and use in source and binary forms, with or without\nmodification, are permitted ... Neither the name of the copyright holder nor the names of its contributors';
  assert.equal(classifyLicence(bsd3).spdx, 'BSD-3-Clause');
  assert.deepEqual(classifyLicence('', 'MIT'), { spdx: 'MIT', licences: ['MIT'], family: 'permissive', source: 'manifest', requires_review: false });
  assert.equal(classifyLicence('', null).spdx, 'NONE_FOUND');
  assert.equal(classifyLicence('Some custom terms').requires_review, true);
  // Faux positif corrigé : un avis tiers « All rights reserved » dans un projet MIT n'en fait pas un logiciel propriétaire.
  assert.equal(classifyLicence(`${mit}\nThird party: Copyright (c) 2010 Foo. All rights reserved. Use is not permitted without notice.`).family, 'permissive');
  assert.equal(classifyLicence('Highcharts is licensed by Highsoft AS').family, 'source_available');
  // Mentions sans titre : MPL-2.0 (« Secondary Licenses », « end user license agreements ») et §13 de la GPLv3.
  const mpl = 'Mozilla Public License Version 2.0 ... means either the GNU General Public License, Version 2.0, the GNU Lesser General Public License, Version 2.1 ... end user license agreements';
  assert.deepEqual(classifyLicence(mpl).licences, ['MPL-2.0']);
  const gpl3 = 'GNU GENERAL PUBLIC LICENSE\n                       Version 3, 29 June 2007 ... version 3 of the GNU Affero General Public License into a single combined work';
  assert.deepEqual([classifyLicence(gpl3).licences, classifyLicence(gpl3).family], [['GPL'], 'strong_copyleft']);
  // NCSA (bibliothèque `arch`) : était annoncée MIT. Un titre seul, sans texte ni auteur, n'accorde aucun droit.
  const ncsa = `${mit}\nRedistributions of source code must retain the above copyright notice.\nNeither the names of the author, nor the names of its contributors may be used`;
  assert.deepEqual(classifyLicence(ncsa).licences, ['NCSA']);
  assert.equal(classifyLicence('MIT License').requires_review, true);
  const dual = `${mit}\n\nLicensed under the Apache License, Version 2.0`;
  assert.equal(classifyLicence(dual).requires_review, true, 'double licence relue');
});
