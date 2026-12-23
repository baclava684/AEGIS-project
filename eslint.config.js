import fs from 'node:fs';
import globals from 'globals';

/** Highest complexity of a function. Older files keep their own maximum, which only goes down (scripts/check-complexity.js). */
const complexity = JSON.parse(fs.readFileSync(new URL('config/complexity.json', import.meta.url), 'utf8'));

export default [
  // Fragments du client SPA : corps d'une IIFE unique, ils se référencent entre eux. ESLint analyse le fichier
  // assemblé src/web/appClient.js (npm run build:client), qui contient exactement le même code.
  { ignores: ['src/web/client/**'] },
  {
    files: ['src/**/*.js', 'scripts/**/*.js', 'tests/**/*.js', 'desktop/*.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: {
        ...globals.node,
        ...globals.browser,
      },
    },
    rules: {
      'no-undef': 'error',
      'no-debugger': 'error',
      'no-dupe-keys': 'error',
      'no-duplicate-case': 'error',
      'no-fallthrough': 'error',
      'no-irregular-whitespace': 'error',
      'no-self-assign': 'error',
      'no-unexpected-multiline': 'error',
      'no-unmodified-loop-condition': 'error',
      'no-unreachable': 'error',
      'no-unsafe-finally': 'error',
      'no-unused-labels': 'error',
      'no-useless-catch': 'error',
      'no-unused-vars': ['error', {
        args: 'none',
        caughtErrors: 'none',
        ignoreRestSiblings: true,
        varsIgnorePattern: '^_',
      }],
    },
  },
  { files: ['src/**/*.js', 'scripts/**/*.js', 'desktop/*.js'], rules: { complexity: ['error', complexity.limit] } },
  ...Object.entries(complexity.exceptions).map(([file, max]) => ({ files: [file], rules: { complexity: ['error', max] } })),
];
