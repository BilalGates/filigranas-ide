import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export function validateSource({ channel, candidate, revision, ref, api, asset, git }) {
  if (ref !== 'refs/heads/main') throw Error('Dispatch from main only');
  if (!['stable', 'development'].includes(channel)) throw Error('Invalid channel');
  if (api('').visibility !== 'public') throw Error('Public repository required');
  let sha = revision;
  if (channel === 'stable') {
    if (!/^v0\.2\.[0-9]+-dev\.0$/.test(candidate || '')) throw Error('Development candidate required');
    const release = api(`releases/tags/${candidate}`);
    if (release.draft || !release.prerelease) throw Error('Candidate must be published development');
    const provenance = release.assets.find(a => a.name === 'release-info.json');
    if (!provenance) throw Error('Candidate provenance missing');
    const info = asset(provenance.id);
    if (info.channel !== 'development' || `v${info.version}` !== candidate || !/^[0-9a-f]{40}$/.test(info.sha)) throw Error('Candidate provenance mismatch');
    sha = git(['rev-parse', `${candidate}^{commit}`]);
    if (sha !== info.sha) throw Error('Candidate tag moved');
  } else if (candidate) throw Error('Candidate only applies to stable');
  if (!/^[0-9a-f]{40}$/.test(sha || '')) throw Error('Full commit SHA required');
  git(['merge-base', '--is-ancestor', sha, 'origin/main']);
  const runs = api(`actions/workflows/ci.yml/runs?head_sha=${sha}&branch=main&status=success&per_page=100`).workflow_runs;
  const ci = runs.find(r => r.head_sha === sha && r.head_branch === 'main' && ['push', 'workflow_dispatch'].includes(r.event) && r.conclusion === 'success');
  if (!ci) throw Error('Successful CI on this exact main SHA required; run CI first');
  return { channel, sha, ci: ci.id };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const run = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8' }).trim();
  const route = suffix => ['repos', process.env.GITHUB_REPOSITORY, suffix].filter(Boolean).join('/');
  const result = validateSource({
    channel: process.env.CHANNEL, candidate: process.env.CANDIDATE,
    revision: process.env.REVISION, ref: process.env.GITHUB_REF,
    api: suffix => JSON.parse(run('gh', ['api', route(suffix)])),
    asset: id => JSON.parse(run('gh', ['api', '-H', 'Accept: application/octet-stream', route(`releases/assets/${id}`)])),
    git: args => run('git', args),
  });
  fs.appendFileSync(process.env.GITHUB_OUTPUT, `channel=${result.channel}\nsha=${result.sha}\n`);
  console.log(`Validated ${result.sha} with CI ${result.ci} for ${result.channel}`);
}
