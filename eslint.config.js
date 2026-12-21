import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      'node_modules/',
      '**/node_modules/',
      '.wrangler/',
      'worker-configuration.d.ts',
      'recon/',
      'court-watch-docs/',
    ],
  },
  js.configs.recommended,
  tseslint.configs.recommended,
);
