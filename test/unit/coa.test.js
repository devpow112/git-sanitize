import { describe, it } from 'node:test';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { execute } from '../../src/coa.js';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const createGit = (t, {
  dirtySubmodules = '',
  files = [],
  ignored,
  isRepo = true,
  notAdded = [],
  root = 'root',
  submodules = ''
} = {}) => {
  const subModule = async args => {
    if (args === 'status') {
      return submodules;
    }

    return args.includes('--quiet') ? dirtySubmodules : '';
  };

  return {
    checkIsRepo: t.mock.fn(async () => isRepo),
    clean: t.mock.fn(async () => {}),
    cwd: t.mock.fn(async () => {}),
    reset: t.mock.fn(async () => {}),
    revparse: t.mock.fn(async () => root),
    status: t.mock.fn(async () => ({
      files: files.map(path => ({ path })),
      ignored,
      not_added: notAdded
    })),
    subModule: t.mock.fn(subModule),
    submoduleUpdate: t.mock.fn(async () => {})
  };
};

const captureLogs = t => {
  const log = t.mock.method(console, 'log', () => {});

  return () => log.mock.calls.map(({ arguments: [message] }) => message);
};

const getArguments = mock => mock.mock.calls.map(call => call.arguments);

const createRoot = async (t, ...files) => {
  const root = await mkdtemp(join(tmpdir(), 'git-sanitize-'));

  t.after(() => rm(root, { recursive: true, force: true }));

  for (const file of files) {
    await writeFile(join(root, file), 'temporary');
  }

  return root;
};

const failCleanOnce = git => {
  git.clean.mock.mockImplementationOnce(async () => {
    throw new Error('Filename too long');
  });
};

describe('coa', () => {
  describe('errors', () => {
    it('throws outside of a git repository', async t => {
      const git = createGit(t, { isRepo: false });

      await assert.rejects(execute(git), { message: 'Not a git repository.' });
      assert.equal(git.revparse.mock.callCount(), 0);
    });
  });

  describe('already sanitized', () => {
    it('skips a clean repository', async t => {
      const logs = captureLogs(t);
      const git = createGit(t);

      await execute(git);

      assert.deepEqual(logs(), ['Already sanitized.']);
      assert.deepEqual(getArguments(git.cwd), [['root']]);
      assert.deepEqual(getArguments(git.subModule), [['status']]);
      assert.equal(git.clean.mock.callCount(), 0);
      assert.equal(git.reset.mock.callCount(), 0);
    });

    it('skips a clean repository with clean submodules', async t => {
      const logs = captureLogs(t);
      const git = createGit(t, { submodules: ' abc123 library' });

      await execute(git);

      assert.deepEqual(logs(), ['Already sanitized.']);
      assert.equal(git.subModule.mock.callCount(), 2);
      assert.equal(git.clean.mock.callCount(), 0);
      assert.equal(git.reset.mock.callCount(), 0);
    });
  });

  describe('sanitizes', () => {
    it('cleans and resets changed files', async t => {
      const logs = captureLogs(t);
      const git = createGit(t, { files: ['tracked'] });

      await execute(git);

      assert.deepEqual(logs(), ['Cleaning...', 'Resetting...', 'Sanitized.']);
      assert.deepEqual(getArguments(git.clean), [['fdfx']]);
      assert.deepEqual(getArguments(git.reset), [['hard']]);
      assert.deepEqual(getArguments(git.subModule), [['status']]);
      assert.equal(git.submoduleUpdate.mock.callCount(), 0);
    });

    it('cleans ignored files', async t => {
      const logs = captureLogs(t);
      const git = createGit(t, { ignored: ['ignored'] });

      await execute(git);

      assert.deepEqual(logs(), ['Cleaning...', 'Resetting...', 'Sanitized.']);
      assert.equal(git.clean.mock.callCount(), 1);
    });

    it('cleans and resets dirty submodules', async t => {
      const logs = captureLogs(t);
      const git = createGit(t, {
        dirtySubmodules: '!! ignored',
        submodules: ' abc123 library'
      });

      await execute(git);

      assert.deepEqual(logs(), [
        'Cleaning...',
        'Cleaning submodules...',
        'Resetting...',
        'Resetting submodules...',
        'Sanitized.'
      ]);
      assert.deepEqual(getArguments(git.subModule).slice(2), [
        [['foreach', '--recursive', 'git', 'clean', '-xfdf']],
        [['foreach', '--recursive', 'git', 'reset', '--hard']]
      ]);
      assert.deepEqual(getArguments(git.submoduleUpdate), [
        [['--recursive', '--init']]
      ]);
    });
  });

  describe('clean fallback', () => {
    it('removes untracked and ignored files when clean fails', async t => {
      captureLogs(t);

      const root = await createRoot(t, 'untracked', 'ignored');
      const git = createGit(t, {
        files: ['untracked'],
        ignored: ['ignored'],
        notAdded: ['untracked'],
        root
      });

      failCleanOnce(git);

      await execute(git);

      assert.deepEqual(await readdir(root), []);
      assert.equal(git.clean.mock.callCount(), 2);
    });

    it('removes untracked files when clean fails', async t => {
      captureLogs(t);

      const root = await createRoot(t, 'untracked');
      const git = createGit(t, {
        files: ['untracked'],
        notAdded: ['untracked'],
        root
      });

      failCleanOnce(git);

      await execute(git);

      assert.deepEqual(await readdir(root), []);
      assert.equal(git.clean.mock.callCount(), 2);
    });
  });
});
