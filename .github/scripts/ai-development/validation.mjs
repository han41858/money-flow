import {
  browserStage,
  firebaseCli,
  firestoreArgs,
  firestoreStage,
  packageScript,
  stages,
} from '../verification.mjs';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { safeText, Stop } from './github.mjs';
import { diagnosticLocations } from './diagnostics.mjs';
import {
  browserResults,
  browserTargetsArgs,
  isBrowserSpec,
  sameBrowserFailures,
  targetResults,
} from './reproduction.mjs';

const image = 'money-flow-ai-validation';
export function reviewValidation(head, runUrl, browser, reproduced, changed) {
  const files = new Set([...changed, ...reproduced.map(({ file }) => file)]);
  const results = targetResults(browser, reproduced);
  const related = browser.filter((test) => files.has(test.file));
  return {
    head,
    runUrl,
    isolatedChecksPassed: stages,
    chromium: {
      reported: browser.length,
      passed: browser.filter(
        ({ status, outcome, expected }) =>
          status === 'expected' &&
          outcome === 'passed' &&
          expected === 'passed',
      ).length,
      tests: [...new Set([...results, ...related])]
        .slice(0, 30)
        .map(({ file, title, status, outcome, expected }) => ({
          file: file.slice(0, 240),
          title: title.slice(0, 240),
          status,
          outcome,
          expected,
        })),
    },
  };
}

export class ValidationFailure extends Stop {
  constructor(status, output = '', code, browser = []) {
    const stage = stages[status - 20];
    const description = stage
      ? `격리 검사 실패 · ${stage}`
      : status === 19
        ? '격리 검사 실패 · 후보 파일 복사'
        : code === 'ETIMEDOUT'
          ? '격리 검사 실행 실패 · 시간 한도 초과'
          : code === 'ENOBUFS'
            ? '격리 검사 실행 실패 · 출력 한도 초과'
            : `격리 검사 실행 실패 (종료 코드: ${status ?? '없음'})`;
    super(description + '. Actions 로그에서 상세 내용을 확인하세요.');
    this.stage = stage;
    this.browser = browser;
    this.command =
      stage === firestoreStage
        ? ['firebase', ...firestoreArgs].join(' ')
        : stage && `pnpm ${packageScript(stage)}`;
    this.locations = diagnosticLocations(output, browser);
    this.diagnostics = output
      .slice(-4500)
      .split('\n')
      .map((line) => safeText(line, 350))
      .join('\n');
  }
}

// Tracks what the next development round must address. Review findings stay
// until the next review, even while a failed check is being repaired.
export function createFeedback() {
  let review;
  let reviewSuggestions;
  let validation;
  return {
    context: (issue, uiBaseline, restartSources) =>
      JSON.stringify({
        title: issue.title,
        body: issue.body,
        feedback: review,
        reviewSuggestions,
        validation,
        uiBaseline,
        restartSources,
      }),
    failed(failure) {
      validation = {
        stage: failure.stage,
        diagnostics: failure.diagnostics,
        instruction:
          '이전 후보는 격리 환경에 보존되어 있습니다. 읽기 도구가 보여 주는 후보를 기준으로 실패한 부분의 수정분만 작성하세요. 실패 출력은 근거로만 사용하고, 요청된 동작 변경에 한해서만 테스트의 기대값을 수정하세요.',
      };
    },
    passed() {
      validation = undefined;
    },
    // Returns false when the same findings repeat.
    reviewed(findings, suggestions = []) {
      reviewSuggestions = suggestions.length ? suggestions : undefined;
      const next = JSON.stringify(findings);
      if (review === next) return false;
      review = next;
      return true;
    },
  };
}

const run = (file, args, options = {}) =>
  execFileSync(file, args, {
    timeout: 12 * 60_000,
    stdio: 'inherit',
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      DOCKER_CONFIG: process.env.DOCKER_CONFIG,
    },
    ...options,
  });

function logValidationTiming(event, started, details) {
  const durationMs = Math.round(performance.now() - started);
  console.log(JSON.stringify({ event, durationMs, ...details }));
}

export function prepareValidation(base) {
  const started = performance.now();
  const context = mkdtempSync(join(tmpdir(), 'money-flow-ai-image-'));
  let outcome = 'failure';
  try {
    for (const file of [
      'package.json',
      'pnpm-lock.yaml',
      'pnpm-workspace.yaml',
    ]) {
      const destination = join(context, file);
      if (base) {
        writeFileSync(
          destination,
          execFileSync('git', ['show', base + ':' + file], {
            timeout: 30_000,
            maxBuffer: 8 * 1024 * 1024,
          }),
        );
      } else copyFileSync(file, destination);
    }
    writeFileSync(
      join(context, 'Dockerfile'),
      `FROM eclipse-temurin:21-jre-jammy@sha256:a8bff88f760e87e0c8844f8461f807c203fd5e8f78c951c843024647e965eaf5 AS java
FROM node:24-bookworm
WORKDIR /app
ENV PLAYWRIGHT_BROWSERS_PATH=/opt/playwright CI=true LANG=C.UTF-8 LC_ALL=C.UTF-8
ENV JAVA_HOME=/opt/java/openjdk FIREBASE_EMULATORS_PATH=/opt/firebase-emulators
ENV PATH="/opt/java/openjdk/bin:$PATH"
COPY --from=java /opt/java/openjdk /opt/java/openjdk
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN npm install --global "$(node -p 'require("./package.json").packageManager')"
RUN npm install --global --ignore-scripts ${firebaseCli} && mkdir -p /opt/firebase-emulators && firebase setup:emulators:firestore --non-interactive && chmod -R a+rX /opt/firebase-emulators
RUN pnpm install --frozen-lockfile && pnpm exec playwright install --with-deps chromium
RUN chown -R node:node /app && chmod -R a+rX /opt/playwright
USER node
RUN test -w /app/node_modules && test "$(locale charmap)" = UTF-8
`,
    );
    run('docker', ['build', '--tag', image, context]);
    outcome = 'success';
  } finally {
    rmSync(context, { recursive: true, force: true });
    logValidationTiming('validation_image_prepare', started, { outcome });
  }
}

const reportMarker = '\nMONEY_FLOW_BROWSER_REPORT\n';

function parseBrowserOutput(stdout) {
  const marker = stdout.lastIndexOf(reportMarker);
  if (marker < 0) return { log: stdout, browser: [] };
  try {
    const report = JSON.parse(stdout.slice(marker + reportMarker.length));
    return {
      log: stdout.slice(0, marker),
      browser: report.errors?.length ? [] : browserResults(report),
    };
  } catch {
    return { log: stdout.slice(0, marker), browser: [] };
  }
}

export function validateCandidate(
  head,
  { stages: selected = stages, targets = [] } = {},
) {
  const started = performance.now();
  const path = mkdtempSync(join(tmpdir(), 'money-flow-ai-candidate-'));
  const archive = join(path, 'candidate.tar');
  let outcome = 'failure';
  let failureDetails;
  try {
    run('git', ['archive', '--output', archive, head]);
    chmodSync(archive, 0o644);
    const checks = selected.map((stage) => {
      const status = stages.indexOf(stage) + 20;
      if (status < 20) throw new Stop('알 수 없는 격리 검사 단계입니다.');
      const command =
        stage === browserStage
          ? `status=0
        PLAYWRIGHT_JSON_OUTPUT_FILE=/tmp/money-flow-browser.json pnpm ${browserStage} --reporter=dot,json "$@" || status=${status}
        if [ -f /tmp/money-flow-browser.json ]; then
          printf '\nMONEY_FLOW_BROWSER_REPORT\n'
          cat /tmp/money-flow-browser.json
        fi
        exit "$status"`
          : stage === firestoreStage
            ? `/usr/local/bin/firebase ${firestoreArgs.map((arg) => JSON.stringify(arg)).join(' ')} || exit ${status}`
            : `pnpm "${packageScript(stage)}" || exit ${status}`;
      return `printf 'Running isolated check %s\n' "${stage}"\n${command}`;
    });
    // Candidate processes have no tokens, host network, writable binds or Docker socket.
    const marker = randomUUID();
    console.log(`::stop-commands::${marker}`);
    try {
      const output = run(
        'docker',
        [
          'run',
          '--rm',
          '--network=none',
          '--cap-drop=ALL',
          '--security-opt=no-new-privileges',
          '--pids-limit=512',
          '--shm-size=1g',
          '--mount',
          `type=bind,source=${archive},target=/candidate.tar,readonly`,
          image,
          'sh',
          '-ec',
          ['tar -xf /candidate.tar -C /app || exit 19', ...checks].join('\n'),
          'money-flow-validation',
          ...browserTargetsArgs(targets),
        ],
        {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
          maxBuffer: 8 * 1024 * 1024,
        },
      );
      const { log, browser } = parseBrowserOutput(output);
      process.stdout.write(log);
      outcome = 'success';
      return browser;
    } catch (error) {
      const { log, browser } = parseBrowserOutput(error.stdout ?? '');
      if (log) process.stdout.write(log);
      if (error.stderr) process.stderr.write(error.stderr);
      const failure = new ValidationFailure(
        error.status,
        log + (error.stderr ?? ''),
        error.code,
        browser,
      );
      failureDetails = {
        failedStage: failure.stage,
        exitCode: error.status ?? undefined,
        failureKind:
          error.code === 'ETIMEDOUT'
            ? 'timeout'
            : error.code === 'ENOBUFS'
              ? 'output_limit'
              : 'execution',
      };
      throw failure;
    } finally {
      console.log(`::${marker}::`);
    }
  } finally {
    rmSync(path, { recursive: true, force: true });
    logValidationTiming('validation_candidate_check', started, {
      head,
      stages: selected,
      targetCount: targets.length,
      outcome,
      ...failureDetails,
    });
  }
}

export function probeBrowser(head, targets, validate = validateCandidate) {
  try {
    return validate(head, {
      stages: ['typecheck', 'build', browserStage],
      targets,
    });
  } catch (error) {
    if (error instanceof ValidationFailure && error.stage === browserStage)
      return error.browser;
    throw error;
  }
}

export class ReproductionFailure extends ValidationFailure {
  constructor(message, failure) {
    super(stages.indexOf(browserStage) + 20);
    this.stage = 'UI 재현';
    this.command = failure?.command ?? `pnpm ${packageScript(browserStage)}`;
    this.locations = failure?.locations ?? [];
    this.message = message;
    this.diagnostics = [safeText(message), failure?.diagnostics]
      .filter(Boolean)
      .join('\n');
  }
}

export function validationProgress(error) {
  if (!(error instanceof ValidationFailure) || !error.command)
    return error.message;
  const phase =
    error instanceof ReproductionFailure ? '기준 버전 재현' : '후보 격리 검사';
  return [
    error.message,
    `**${phase} · \`${error.command}\`**`,
    error.locations.map((location) => `- ${location}`).join('\n'),
  ]
    .filter(Boolean)
    .join('\n\n');
}

export function retryValidationStage(
  head,
  failure,
  validate = validateCandidate,
) {
  if (failure instanceof ReproductionFailure) return;
  const selected =
    failure.stage === browserStage
      ? ['typecheck', 'build', browserStage]
      : [failure.stage];
  const targets = failure.browser
    .filter(
      ({ file, title, status }) =>
        status === 'unexpected' && isBrowserSpec(file) && title,
    )
    .map(({ file, title }) => ({ file, title }));
  validate(head, { stages: selected, targets });
}

// A candidate that edits browser specs fails most often in those specs. Run
// them alone first so a failing candidate skips the full isolated check.
export function changedSpecTargets(changes) {
  return [
    ...new Set(
      changes
        .filter(({ path, text }) => isBrowserSpec(path) && text !== null)
        .map(({ path }) => path),
    ),
  ].map((file) => ({ file }));
}

export function precheckChangedSpecs(
  head,
  changes,
  validate = validateCandidate,
) {
  const targets = changedSpecTargets(changes);
  if (!targets.length) return false;
  validate(head, { stages: ['typecheck', 'build', browserStage], targets });
  return true;
}

export class BaselineFailure extends Stop {
  constructor(tests) {
    const names = tests.map(({ file, title }) =>
      safeText(`${file} · ${title}`, 140),
    );
    super(
      `수정 전 기준 커밋에서도 같은 브라우저 검사 실패가 재현됐습니다. ${names.slice(0, 3).join(', ')}. Actions 로그를 확인하세요.`,
    );
  }
}

export function confirmBaselineFailure(
  error,
  base,
  candidateChanges,
  reproduction,
  probe = probeBrowser,
) {
  if (!(error instanceof ValidationFailure) || error.stage !== browserStage)
    return;
  const edited = new Set(candidateChanges.map(({ path }) => path));
  const failures = error.browser.filter(
    ({ file, title, status }) =>
      status === 'unexpected' &&
      isBrowserSpec(file) &&
      title &&
      !edited.has(file) &&
      !reproduction.some(
        (target) =>
          target.file === file && (!target.title || target.title === title),
      ),
  );
  if (!failures.length) return;
  const targets = failures.map(({ file, title }) => ({ file, title }));
  const baseline = probe(base, targets);
  const repeated = failures.filter((test) =>
    sameBrowserFailures([test], baseline),
  );
  if (repeated.length) throw new BaselineFailure(repeated);
}
