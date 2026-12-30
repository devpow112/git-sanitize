import { ResetMode, simpleGit } from 'simple-git';

const getCompleteFileList = async git => {
  const status = await git.status(['--ignored']);

  return [
    ...status.files.map(({ path }) => path),
    ...(status.ignored ?? [])
  ];
};

const shouldClean = async git =>
  (await getCompleteFileList(git)).length !== 0;

const hasSubmodules = async git => {
  const result = await git.subModule('status');

  return result.trim() !== '';
};

const submoduleForEach = async (git, args) => {
  await git.subModule(['foreach', '--recursive', 'git', ...args]);
};

const isSubmoduleDirty = async git => {
  const result = await git.subModule([
    'foreach',
    '--quiet',
    '--recursive',
    'git',
    'status',
    '--porcelain',
    '--ignored'
  ]);

  return result.trim() !== '';
};

export const execute = async (
  // Windows git can't read or remove paths over MAX_PATH without this
  git = simpleGit({ config: ['core.longpaths=true'] })
) => {
  if (!(await git.checkIsRepo())) {
    throw new Error('Not a git repository.');
  }

  const root = await git.revparse(['--show-toplevel']);

  await git.cwd(root);

  const runSubmoduleCommands = await hasSubmodules(git);

  if (
    !(await shouldClean(git)) &&
    !(runSubmoduleCommands && await isSubmoduleDirty(git))
  ) {
    console.log('Already sanitized.');

    return;
  }

  console.log('Cleaning...');

  await git.clean('fdfx');

  if (runSubmoduleCommands) {
    console.log('Cleaning submodules...');

    await submoduleForEach(git, ['clean', '-xfdf']);
  }

  console.log('Resetting...');

  await git.reset(ResetMode.HARD);

  if (runSubmoduleCommands) {
    console.log('Resetting submodules...');

    await submoduleForEach(git, ['reset', '--hard']);
    await git.submoduleUpdate(['--recursive', '--init']);
  }

  console.log('Sanitized.');
};
