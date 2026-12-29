const { nodeConfigs, testConfigs } = require('@devpow112/eslint-config');
const { defineConfig, includeIgnoreFile } = require('eslint/config');
const { resolve } = require('node:path');

const gitignorePath = resolve(__dirname, '.gitignore');

module.exports = defineConfig([
  includeIgnoreFile(gitignorePath, { gitignoreResolution: true }),
  ...nodeConfigs,
  ...testConfigs
]);
