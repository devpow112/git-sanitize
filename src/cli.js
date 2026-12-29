#!/usr/bin/env node

import { execute } from './coa.js';

execute().catch(error => {
  console.error(error.message.trim());

  process.exitCode = 1;
});
