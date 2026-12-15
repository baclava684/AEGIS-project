import { reportRetentionFile } from '../src/db/retentionReport.js';

const help=`Diagnostic de rétention SQLite — lecture seule, aucune purge.
Usage : npm run db:retention-report -- --db <base existante> [--older-than-days 365] [--sample-limit 1000] [--as-of AAAA-MM-JJ]
Le seuil simule une ancienneté ; il n’autorise jamais une suppression.
Aucun chemin, secret, contenu financier ou identité de déclarant n’est affiché.
`;
const args=process.argv.slice(2);
if(args.length===1&&args[0]==='--help')console.log(help);
else {
  const values={};let valid=true;
  for(let i=0;i<args.length;i+=2){
    const flag=args[i],value=args[i+1];
    if(!['--db','--older-than-days','--sample-limit','--as-of'].includes(flag)||Object.hasOwn(values,flag)||!value||value.startsWith('--')){valid=false;break;}
    values[flag]=value;
  }
  const options={};
  for(const [flag,key] of [['--older-than-days','olderThanDays'],['--sample-limit','sampleLimit']]) {
    if(values[flag]!==undefined){if(!/^\d+$/.test(values[flag]))valid=false;options[key]=Number(values[flag]);}
  }
  if(values['--as-of']!==undefined)options.asOf=values['--as-of'];
  if(!valid||!values['--db']){console.error('Arguments invalides. Utiliser --help ; aucune option de suppression n’existe.');process.exitCode=2;}
  else try {console.log(JSON.stringify(reportRetentionFile(values['--db'],options),null,2));}
  catch {console.error('Diagnostic impossible : vérifier les paramètres et une base SQLite existante et lisible. Aucun traitement de purge effectué.');process.exitCode=1;}
}
