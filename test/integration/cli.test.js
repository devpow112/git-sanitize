import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile
} from 'node:fs/promises';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';

const execFileAsync = promisify(execFile);
const cli = join(import.meta.dirname, '..', '..', 'src', 'cli.js');
const longPath = join(...Array.from({ length: 30 }, () => 'directory'));

// Git hooks can export paths that would redirect Git to the caller's repo.
const baseEnv = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key))
);

const exists = path => access(path).then(() => true, () => false);

const setup = async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'git-sanitize-')));

  t.after(() => rm(root, { recursive: true, force: true }));

  const env = {
    ...baseEnv,
    GIT_AUTHOR_EMAIL: 'test@example.com',
    GIT_AUTHOR_NAME: 'Test',
    GIT_CEILING_DIRECTORIES: root,
    GIT_COMMITTER_EMAIL: 'test@example.com',
    GIT_COMMITTER_NAME: 'Test',
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_GLOBAL: join(root, '.gitconfig'),
    GIT_CONFIG_KEY_0: 'protocol.file.allow',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_VALUE_0: 'always'
  };

  const directory = async name => {
    const cwd = join(root, name);
    const exec = async (file, ...args) => {
      const { stdout } = await execFileAsync(file, args, { cwd, env });

      return stdout.trim();
    };

    await mkdir(cwd);

    return {
      cwd,
      exists: path => exists(join(cwd, path)),
      git: (...args) => exec('git', ...args),
      read: path => readFile(join(cwd, path), 'utf8'),
      sanitize: async () => (await exec(process.execPath, cli)).split('\n'),
      write: (path, contents) => writeFile(join(cwd, path), contents)
    };
  };

  const repository = async name => {
    const repo = await directory(name);

    await repo.git('init', '--quiet');
    await repo.write('tracked', 'original');
    await repo.write('.gitignore', 'ignored\n');
    await repo.git('add', '.');
    await repo.git('commit', '--quiet', '--message', 'Initial commit');

    return repo;
  };

  return { directory, repo: await repository('repo'), repository };
};

describe('git sanitize', { concurrency: true }, () => {
  it('leaves a clean repository alone', async t => {
    const { repo } = await setup(t);
    const head = await repo.git('rev-parse', 'HEAD');

    assert.deepEqual(await repo.sanitize(), ['Already sanitized.']);
    assert.equal(await repo.git('rev-parse', 'HEAD'), head);
    assert.equal(await repo.git('status', '--porcelain'), '');
  });

  it('resets staged and unstaged changes', async t => {
    const { repo } = await setup(t);

    await repo.write('tracked', 'staged');
    await repo.git('add', 'tracked');
    await repo.write('tracked', 'unstaged');

    assert.deepEqual(await repo.sanitize(), [
      'Cleaning...',
      'Resetting...',
      'Sanitized.'
    ]);
    assert.equal(await repo.read('tracked'), 'original');
    assert.equal(await repo.git('status', '--porcelain'), '');
  });

  it('restores deleted tracked files', async t => {
    const { repo } = await setup(t);

    await rm(join(repo.cwd, 'tracked'));
    await repo.sanitize();

    assert.equal(await repo.read('tracked'), 'original');
  });

  it('removes newly staged files', async t => {
    const { repo } = await setup(t);

    await repo.write('added', 'temporary');
    await repo.git('add', 'added');
    await repo.sanitize();

    assert.equal(await repo.exists('added'), false);
    assert.equal(await repo.git('status', '--porcelain'), '');
  });

  it('removes untracked files and directories', async t => {
    const { repo } = await setup(t);

    await mkdir(join(repo.cwd, 'nested', 'deeper'), { recursive: true });
    await repo.write(join('nested', 'deeper', 'untracked'), 'temporary');
    await repo.write('untracked', 'temporary');
    await repo.sanitize();

    assert.equal(await repo.exists('nested'), false);
    assert.equal(await repo.exists('untracked'), false);
  });

  it('removes untracked paths longer than MAX_PATH', async t => {
    const { repo } = await setup(t);

    await mkdir(join(repo.cwd, longPath), { recursive: true });
    await repo.write(join(longPath, 'untracked'), 'temporary');
    await repo.sanitize();

    assert.equal(await repo.exists('directory'), false);
  });

  it('sanitizes the whole repository from a subdirectory', async t => {
    const { directory, repo } = await setup(t);
    const nested = await directory(join('repo', 'nested'));

    await nested.write('tracked', 'original');
    await repo.git('add', '.');
    await repo.git('commit', '--quiet', '--message', 'Add nested');
    await repo.write('tracked', 'modified');
    await repo.write('untracked', 'temporary');
    await nested.write('untracked', 'temporary');
    await nested.sanitize();

    assert.equal(await repo.read('tracked'), 'original');
    assert.equal(await repo.exists('untracked'), false);
    assert.equal(await nested.exists('untracked'), false);
  });

  it('removes ignored files when the working tree looks clean', async t => {
    const { repo } = await setup(t);

    await repo.write('ignored', 'temporary');

    assert.equal(await repo.git('status', '--porcelain'), '');
    assert.deepEqual(await repo.sanitize(), [
      'Cleaning...',
      'Resetting...',
      'Sanitized.'
    ]);
    assert.equal(await repo.exists('ignored'), false);
  });

  it('cleans and resets submodules', async t => {
    const { repo, repository } = await setup(t);
    const library = await repository('library');

    await repo.git('submodule', 'add', '--quiet', library.cwd, 'library');
    await repo.git('commit', '--quiet', '--message', 'Add submodule');
    await repo.write(join('library', 'tracked'), 'modified');
    await repo.write(join('library', 'untracked'), 'temporary');
    await repo.write(join('library', 'ignored'), 'temporary');

    assert.deepEqual(await repo.sanitize(), [
      'Cleaning...',
      'Cleaning submodules...',
      'Resetting...',
      'Resetting submodules...',
      'Sanitized.'
    ]);
    assert.equal(await repo.read(join('library', 'tracked')), 'original');
    assert.equal(await repo.exists(join('library', 'untracked')), false);
    assert.equal(await repo.exists(join('library', 'ignored')), false);
    assert.equal(await repo.git('status', '--porcelain'), '');
  });

  it('removes ignored files in otherwise clean submodules', async t => {
    const { repo, repository } = await setup(t);
    const library = await repository('library');

    await repo.git('submodule', 'add', '--quiet', library.cwd, 'library');
    await repo.git('commit', '--quiet', '--message', 'Add submodule');
    await repo.write(join('library', 'ignored'), 'temporary');

    assert.equal(await repo.git('status', '--porcelain'), '');
    assert.deepEqual(await repo.sanitize(), [
      'Cleaning...',
      'Cleaning submodules...',
      'Resetting...',
      'Resetting submodules...',
      'Sanitized.'
    ]);
    assert.equal(await repo.exists(join('library', 'ignored')), false);
  });

  it('removes untracked paths longer than MAX_PATH in submodules', async t => {
    const { repo, repository } = await setup(t);
    const library = await repository('library');

    await repo.git('submodule', 'add', '--quiet', library.cwd, 'library');
    await repo.git('commit', '--quiet', '--message', 'Add submodule');
    await mkdir(join(repo.cwd, 'library', longPath), { recursive: true });
    await repo.write(join('library', longPath, 'untracked'), 'temporary');
    await repo.sanitize();

    assert.equal(await repo.exists(join('library', 'directory')), false);
  });

  it('fails outside of a git repository', async t => {
    const { directory } = await setup(t);
    const plain = await directory('plain');

    await assert.rejects(plain.sanitize(), {
      code: 1,
      stderr: 'Not a git repository.\n'
    });
  });
});
