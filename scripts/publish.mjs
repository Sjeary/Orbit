// One-off, opt-in publication for a new private repo. Never update an existing remote.
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const cwd = fileURLToPath(new URL('../', import.meta.url));
function run(tool, ...args) {
  return execFileSync(tool, args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...process.env, GH_PROMPT_DISABLED: '1', GH_HOST: 'github.com' },
  }).trim();
}
const git = (...args) => run('git', ...args);
const gh = (...args) => run('gh', ...args);
function check(ok, why) {
  if (!ok) throw Error(why);
}
const [flag, target, ...other] = process.argv.slice(2);
check(
  flag === '--create-private' && /^[a-zA-Z0-9-]{1,39}\/Orbit$/.test(target) && !other.length,
  'Usage: node scripts/publish.mjs --create-private OWNER/Orbit',
);
const user = target.split('/')[0];
check(
  realpathSync(cwd) === realpathSync(git('rev-parse', '--show-toplevel')),
  'Run from the restored Git repository.',
);
check(!git('remote'), 'Refusing to alter a repository that already has a remote.');
check(
  !git('status', '--porcelain') && git('branch', '--show-current') === 'main',
  'A clean main branch is required.',
);
check(
  git('ls-files', 'server.mjs', 'store.mjs', '.github/workflows/quality.yml').split('\n').length === 3,
  'Not an Orbit project.',
);
check(
  gh('api', 'user', '--jq', '.login').toLowerCase() === user.toLowerCase(),
  'Account mismatch. Check gh auth status.',
);
const expected = git('rev-parse', 'HEAD');
// gh creates the repo first and fails if it already exists. No force push or visibility changes.
console.log(gh('repo', 'create', target, '--private', '--source=.', '--remote=origin', '--push'));
const details = JSON.parse(gh('repo', 'view', target, '--json', 'visibility,url'));
check(details.visibility === 'PRIVATE', 'Review the newly created repository.');
check(
  gh('api', 'repos/' + target + '/commits/main', '--jq', '.sha') === expected,
  'Remote main does not match local HEAD.',
);
console.log('Verified private repository', details.url, expected);
