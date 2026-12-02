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
      'dev와 자동으로 합칠 수 없습니다. 기준 이력과 충돌을 확인하세요.',
    );
  }
}
