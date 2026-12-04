import { execFileSync } from 'node:child_process';
import { Stop } from './github.mjs';

export function gitText(args, cwd) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 30_000,
  }).trim();
}

export function cleanMergeTree(previousBase, head, base, cwd) {
  try {
    gitText(['merge-base', '--is-ancestor', previousBase, base], cwd);
    return gitText(['merge-tree', '--write-tree', head, base], cwd);
  } catch {
    throw new Stop(
      'main와 자동으로 합칠 수 없습니다. 기준 이력과 충돌을 확인하세요.',
    );
  }
}

// Requests a merge of the base into the PR branch and waits for the new HEAD.
// `expected_head_sha` makes the request safe to repeat: GitHub rejects it once
// the branch has moved. A lost response is resolved by reading the PR again.
export async function updatePullBranch({
  gh,
  path,
  previous,
  wait,
  retries = 2,
  polls = 15,
}) {
  for (let attempt = 0; ; attempt++) {
    let failure;
    try {
      await gh.repo(`${path}/update-branch`, {
        method: 'PUT',
        publish: true,
        data: { expected_head_sha: previous },
      });
    } catch (error) {
      if (attempt === 0 && !error.transport) throw error;
      failure = error;
    }
    let pull = await gh.repo(path);
    for (let poll = 0; poll < polls && pull.head.sha === previous; poll++) {
      await wait(2_000);
      pull = await gh.repo(path);
    }
    if (pull.head.sha !== previous || !failure) return pull;
    if (!failure.transport || attempt >= retries)
      throw new Stop(
        `작업 브랜치 갱신 요청을 ${attempt + 1}회 보냈지만 반영을 확인하지 못했습니다. ${failure.message}`,
      );
    console.log(`${failure.message}. 작업 브랜치 갱신을 다시 요청합니다.`);
    await wait(5_000 * (attempt + 1));
  }
}
