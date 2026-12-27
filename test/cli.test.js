const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } =
  require('node:fs');
const { join } = require('node:path');
const { test: nodeTest } = require('node:test');
const { tmpdir } = require('node:os');

const cli = join(__dirname, '..', 'dist', 'cli.js');

const repository = t => {
  const cwd = mkdtempSync(join(tmpdir(), 'git-sanitize-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));

  // Git hooks can export paths that would redirect Git to the caller's repo.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key))
  );
  env.GIT_CONFIG_NOSYSTEM = '1';
  env.GIT_CONFIG_GLOBAL = join(cwd, '.git', 'empty-global-config');
  const options = { cwd, env, encoding: 'utf8', stdio: 'pipe' };
  const git = (...args) => execFileSync('git', args, options).trim();
  const runCli = () => execFileSync(process.execPath, [cli], options).trim();
  const write = (name, contents) => writeFileSync(join(cwd, name), contents);

  git('init', '--quiet');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.com');
  write('tracked', 'original');
  write('.gitignore', 'ignored\n');
  git('add', '.');
  git('commit', '-qm', 'Initial commit');

  return { cwd, git, runCli, write };
};

nodeTest('leaves a clean repository alone', t => {
  const { git, runCli } = repository(t);
  const head = git('rev-parse', 'HEAD');

  assert.equal(runCli(), 'Already sanitized.');
  assert.equal(git('rev-parse', 'HEAD'), head);
  assert.equal(git('status', '--porcelain'), '');
});

nodeTest('resets the index and worktree and removes untracked files', t => {
  const { cwd, git, runCli, write } = repository(t);
  write('tracked', 'staged');
  git('add', 'tracked');
  write('tracked', 'unstaged');
  write('untracked', 'temporary');

  runCli();

  assert.equal(readFileSync(join(cwd, 'tracked'), 'utf8'), 'original');
  assert.equal(existsSync(join(cwd, 'untracked')), false);
  assert.equal(git('status', '--porcelain'), '');
});

nodeTest('cleans ignored files even when the working tree looks clean', t => {
  const { cwd, git, runCli, write } = repository(t);
  write('ignored', 'temporary');
  assert.equal(git('status', '--porcelain'), '');

  runCli();

  assert.equal(existsSync(join(cwd, 'ignored')), false);
});
