import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export function assertAdvance(next, current) {
  const parse = info => {
    const m = /^0\.2\.(\d+)(-dev\.0)?$/.exec(info.version || '');
    if (!m || !/^[0-9a-f]{40}$/.test(info.sha || '') || !['development', 'stable'].includes(info.channel) || Boolean(m[2]) !== (info.channel === 'development')) throw Error('Invalid channel provenance');
    return BigInt(m[1]);
  };
  const n = parse(next);
  if (current && (parse(current) >= n || current.channel !== next.channel)) throw Error('Channel rollback or duplicate publication rejected');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const gh = args => execFileSync('gh', args, { encoding: 'utf8' });
  const repo = process.env.GITHUB_REPOSITORY;
  const next = JSON.parse(fs.readFileSync('release-info.json'));
  if (next.sha !== process.env.SOURCE_SHA || next.version !== process.env.VERSION || next.channel !== process.env.CHANNEL) throw Error('Publication inputs differ from artifacts');
  assertAdvance(next, null);
  // Listing succeeds even before the first channel exists. Authentication/API errors fail closed.
  const releases = JSON.parse(gh(['api', '--paginate', '--slurp', `repos/${repo}/releases?per_page=100`])).flat();
  const channel = releases.find(r => r.tag_name === `channel-${next.channel}`);
  if (channel) {
    const asset = channel.assets.find(a => a.name === 'latest.json');
    if (asset) {
      const current = JSON.parse(gh(['api', '-H', 'Accept: application/octet-stream', `repos/${repo}/releases/assets/${asset.id}`]));
      // Older manifests have no SHA; the immutable release supplies the provenance.
      const release = releases.find(r => r.tag_name === `v${current.version}`);
      const provenance = release?.assets.find(a => a.name === 'release-info.json');
      if (!provenance || release.draft) throw Error('Current channel provenance missing');
      const info = JSON.parse(gh(['api', '-H', 'Accept: application/octet-stream', `repos/${repo}/releases/assets/${provenance.id}`]));
      if (info.version !== current.version) throw Error('Channel provenance mismatch');
      assertAdvance(next, info);
      execFileSync('git', ['merge-base', '--is-ancestor', info.sha, next.sha]);
    } else if (channel.assets.length || channel.draft) throw Error('Unexpected channel state');
  }
  console.log(`Channel advance allowed: ${next.channel} ${next.version}`);
}
