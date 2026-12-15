import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { FlatCompat } = require('@eslint/eslintrc');
const compat = new FlatCompat({ baseDirectory: import.meta.dirname });
const config = [
 ...compat.extends('next/core-web-vitals'),
 { ignores: ['.next/**', 'node_modules/**'] },
 { rules: {
  // Base64 camera captures and the separately cached featured endpoint intentionally
  // bypass Next Image optimization (avoids duplicate transforms and bandwidth).
  '@next/next/no-img-element': 'off',
 } },
];

export default config;
