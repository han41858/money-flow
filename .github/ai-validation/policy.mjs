import { writeFileSync } from 'node:fs';
import process from 'node:process';
import { requiredCheck } from '../scripts/ai-development/config.mjs';
import { previewEnvironment } from '../scripts/vercel-preview.mjs';

const [image] = process.argv.slice(2);
if (!/^[a-z0-9][a-z0-9./:_-]*@sha256:[a-f0-9]{64}$/.test(image ?? '')) {
  throw new Error(
    'Supply the published validation image with its manifest digest.',
  );
}
const policy = {
  version: 2,
  repository: 'han41858/money-flow',
  base: 'main',
  allow: ['src/', 'tests/', 'docs/', 'README.md'],
  dependencies: {
    body: true,
    githubCompletion: true,
    previousBases: ['dev'],
  },
  edits: {
    extensions: ['.md', '.ts', '.tsx', '.css'],
    extraFiles: ['tests/firestoreRules.mjs'],
    excludeHidden: true,
    excludePatterns: ['*.config', '*.config.*'],
    strictNames: true,
    maxPathLength: 250,
  },
  protect: [
    '.github/',
    'AGENTS.md',
    'firebase.json',
    'firestore.rules',
    'firestore.indexes.json',
    'package.json',
    'pnpm-lock.yaml',
    'pnpm-workspace.yaml',
    'vercel.json',
  ],
  image,
  format: {
    name: 'format',
    command: 'money-flow-check format "$@"',
    timeoutSeconds: 60,
  },
  checks: [
    { name: 'static', command: 'money-flow-check static', timeoutSeconds: 240 },
    {
      name: 'firestore',
      command: 'money-flow-check firestore',
      timeoutSeconds: 240,
    },
    {
      name: 'browser',
      command: 'money-flow-check browser',
      timeoutSeconds: 720,
    },
  ],
  ci: { workflow: 'ci.yml', jobs: [requiredCheck] },
  preview: {
    environment: previewEnvironment,
    vercel: { project: 'money-flow', scope: 'han41858' },
  },
  sequential: true,
  closeParent: true,
  limits: {
    turns: 15,
    reviewTurns: 15,
    outputTokens: 20000,
    inputBytes: 350000,
    edits: 25,
    idleTimeout: 120000,
    requestTimeout: 480000,
    requests: 55,
    repairs: 4,
    stageRepairs: 2,
    refreshes: 2,
    attempts: 10,
    minutes: 65,
  },
};

writeFileSync(
  '.github/ai-development.json',
  JSON.stringify(policy, null, 2) + '\n',
  {
    flag: 'wx',
  },
);
