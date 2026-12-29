import { nodeConfigs, testConfigs } from '@devpow112/eslint-config';
import { defineConfig } from 'eslint/config';
import { includeIgnoreFile } from '@eslint/compat';
import { resolve } from 'node:path';

const gitignorePath = resolve(import.meta.dirname, '.gitignore');

export default defineConfig([
  includeIgnoreFile(gitignorePath),
  ...nodeConfigs,
  ...testConfigs
]);
