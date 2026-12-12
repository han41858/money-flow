import { modelUsageFields } from './model-usage.mjs';
import { setTimeout as wait } from 'node:timers/promises';
import { CorrectableEditError } from './workspace.mjs';
import { diagnosticPath } from './diagnostics.mjs';
import {
  agents,
  ClaudeThinkingRejection,
  config,
  uiSpecUnreadMessage,
} from './config.mjs';

import {
  ModelError,
  developmentSchema,
  developmentSummaryLimit,
  reviewSchema,
  tools,
  isCheckpoint,
  validateDevelopment,
  validateReview,
  parseJSON,
  invokeTool,
} from './model-results.mjs';
import {
  providerReason,
  providerField,
  claudeAssistantContent,
  claudeCacheBreakpoint,
  claudeReviewMessages,
  withTurnNote,
  serverEvents,
  readCodexStream,
  readClaudeStream,
} from './model-streams.mjs';

export function createModels({
  keys,
  modelNames,
  limits = config.limits,
  request = fetch,
  beforeRequest = async () => {},
  sleep = wait,
  log = console.log,
  usageTracker,
}) {
  function verify() {
    if (!keys.codex || !keys.claude)
      throw new ModelError(
        'OPENAI_API_KEY와 ANTHROPIC_API_KEY Actions Secrets를 모두 설정한 뒤 수동 재개하세요.',
      );
  }

  async function call(agent, body, mode, turn) {
    const isCodex = agent === 'codex';
    const requestTimeout =
      mode === 'development'
        ? limits.developmentRequestTimeout
        : limits.requestTimeout;
    const name = agents[agent].name;
    const endpoint = isCodex
      ? 'https://api.openai.com/v1/responses'
      : 'https://api.anthropic.com/v1/messages';
    const headers = {
      'content-type': 'application/json',
      ...(isCodex
        ? { authorization: `Bearer ${keys[agent]}` }
        : { 'x-api-key': keys[agent], 'anthropic-version': '2023-06-01' }),
    };
    // The provider may already have processed a request with an unknown transport outcome.
    const stage = `${mode === 'review' ? '리뷰' : '개발'} 요청 ${turn}회차`;
    for (let attempt = 0; attempt < 2; attempt++) {
      await beforeRequest({ agent, mode });
      const idle = new AbortController();
      let timer;
      const touch = () => {
        clearTimeout(timer);
        timer = setTimeout(() => idle.abort(), limits.idleTimeout);
      };
      let response;
      let rejectionReason;
      const observed = {};
      let complete = false;
      const observe = (data) => {
        if (typeof data?.model === 'string') observed.model = data.model;
        if (data?.usage) observed.usage = modelUsageFields(data.usage);
      };
      let thinkingRejection;
      const timeout = AbortSignal.timeout(requestTimeout);
      try {
        touch();
        const signal = AbortSignal.any([idle.signal, timeout]);
        response = await request(endpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify({ ...body, stream: true }),
          signal,
        });
        if (response.ok) {
          let data;
          if (
            !response.headers.get('content-type')?.includes('text/event-stream')
          ) {
            data = await response.json();
          } else {
            const events = serverEvents(response.body, touch, signal);
            data = await (isCodex
              ? readCodexStream(events, observe)
              : readClaudeStream(events, observe));
          }
          observe(data);
          complete = true;
          return data;
        }
        const payload = await response.json().catch(() => null);
        observe(payload);
        const reason = providerReason(payload?.error);
        thinkingRejection =
          !isCodex &&
          response.status === 400 &&
          reason === '추론 블록 또는 서명';
        rejectionReason = reason + providerField(payload?.error);
      } catch (error) {
        const reason = timeout.aborted
          ? '요청 시간 초과'
          : idle.signal.aborted
            ? '응답 대기 시간 초과'
            : (error?.streamReason ??
              (response
                ? '응답 본문 수신 또는 해석 실패'
                : 'HTTP 응답 수신 실패'));
        throw new ModelError(
          `${name} API 응답을 확인할 수 없습니다. (${stage}, ${reason})`,
        );
      } finally {
        clearTimeout(timer);
        usageTracker?.record({
          agent,
          mode,
          requestedModel: body.model,
          responseModel: observed.model,
          usage: observed.usage,
          complete,
          httpStatus: response?.status,
          turn,
          requireResult:
            body.tool_choice === 'none' || body.tool_choice?.type === 'none',
          attempt: attempt + 1,
        });
      }
      const id = response.headers.get(isCodex ? 'x-request-id' : 'request-id');
      const requestId =
        id && /^[A-Za-z0-9_-]{1,100}$/.test(id) ? `, request_id=${id}` : '';
      const status = response.status;
      if (thinkingRejection)
        throw new ClaudeThinkingRejection(
          `${name} API HTTP ${status}. (${stage}, ${rejectionReason}${requestId})`,
        );
      const retryAfter = response.headers.get('retry-after');
      if (!attempt && (status === 429 || status === 503 || status === 529)) {
        const seconds = retryAfter === null ? 2 : Number(retryAfter);
        if (Number.isFinite(seconds) && seconds >= 0 && seconds <= 10) {
          await sleep(seconds * 1000);
          continue;
        }
      }
      throw Object.assign(
        new Error(
          `${name} API HTTP ${status}. (${stage}, ${rejectionReason}${requestId})`,
        ),
        {
          diagnostic: `${name} API HTTP ${status} (${stage}, ${rejectionReason}${requestId})`,
          requestRejected: [400, 401, 403, 404, 422, 429].includes(status),
        },
      );
    }
  }

  return {
    verify,
    async run({
      agent,
      mode,
      candidateRound,
      instructions,
      context,
      inspect,
      issueTitle,
      prepareChanges,
      needsUiSpec,
    }) {
      const schema = mode === 'development' ? developmentSchema : reviewSchema;
      const verifyResult =
        mode === 'development'
          ? (value) => validateDevelopment(value, limits.edits, issueTitle)
          : validateReview;
      const input = [{ role: 'user', content: context }];
      const isCodex = agent === 'codex';
      const model = modelNames[agent];
      const turnLimit =
        mode === 'review' ? (limits.reviewTurns ?? limits.turns) : limits.turns;
      const reviewFormat =
        '한국어 요약은 400자 미만으로 작성하세요. 지적 사항은 최대 6개로 제한하고, 각 문자열은 250자 미만, 줄 번호는 양수로 작성하세요. 확인한 결함은 이번 리뷰에서 모두 보고하고 이슈의 완료 기준을 기준으로 판단하세요. 완료 기준 위반이나 회귀, 보안·접근성을 실제로 저해하는 문제는 blocking이고, 동작을 깨뜨리지 않는 개선 제안은 minor입니다. pass에는 minor만 허용하며 changes_requested에는 근거 있는 blocking 지적을 하나 이상 적으세요. verification_needed는 현재 증거로 확인할 수 없는 검사에 사용하고 요약에 필요한 검사, 재현 조건과 이유를 적으세요. needs_human은 제품 동작 등 사람의 판단이나 정보가 필요한 경우에 사용하고 요약에 결정할 질문이나 필요한 정보를 적으세요.';
      const developmentFormat = `비어 있지 않은 한국어 요약을 UTF-16 코드 단위 ${developmentSummaryLimit}개 이내로 작성하고, 편집을 최대 ${limits.edits}개 반환하세요. completed 요약은 PR 본문과 진행 기록에 그대로 쓰이므로 이 편집이 만드는 변경만 설명하세요. 이전 편집안이나 교정 과정, 테스트 실행 여부는 쓰지 마세요. 검증 결과는 실행기가 따로 표시합니다. 각 편집에서 원문을 정확히 지정하세요. GitMoji 형식의 한 줄 한국어 제목을 쓰고, UTF-16 코드 단위 100개를 넘기지 마세요. 개발이 끝나지 않았으면 in_progress를 사용하세요. 수정이 필요한 보호 파일이 있으면 needs_human의 protectedPaths에 경로를 최대 6개 반환하세요. 해당 파일이 없으면 빈 배열을 지정하세요. 완전한 코드와 테스트 편집 후보를 준비했다면 completed로 반환하세요. completed는 검증 통과나 게시를 뜻하지 않습니다. 모델에는 테스트 실행 도구가 없으며 실행기가 격리 검사를 수행합니다. 직접 실행할 수 없다는 이유만으로 후보 제출을 멈추지 마세요. 중간 확인에는 읽기 도구를 사용하세요. 사용자의 판단이나 정보가 있어야 진행할 수 있을 때만 needs_human을 사용하세요. 전체 변경을 주어진 한도 안에 안전하게 담을 수 없으면 구체적인 사유를 밝히고 편집 없이 needs_human을 반환하세요.`;
      const taskInstructions =
        instructions +
        '\n' +
        (mode === 'review' ? reviewFormat : developmentFormat) +
        '\nUI를 변경하거나 리뷰하는 경우 탐색 초반에 관련 tests/*.spec.ts 본문을 read_file로 읽으세요.';
      // Per the OpenAI documentation cited in #285, GPT-6.2 and later place the
      // top-level instructions after the input and leave them out of the
      // prompt cache. The fixed task instructions therefore open the input as
      // a developer message, and only the note for this request stays in
      // instructions. This is unverified here; #323 compares real runs.
      if (isCodex)
        input.unshift({ role: 'developer', content: taskInstructions });
      const uiSpecInstruction =
        'read_file을 사용해 관련 tests/*.spec.ts를 읽으세요. 역할, 접근성 이름, 사용자 조작을 포함해 테스트의 로케이터와 검증문을 변경된 동작과 비교하세요. 그런 다음 완전한 편집 계획이나 리뷰 판정을 반환하세요. 테스트가 이전 동작을 검증하거나 필요한 검증이 빠졌으면 수정을 요청하세요.';
      let correction;
      let uiSpecReadTurn;
      let finalReviewCorrectionTurn;
      let reviewCanPass = true;
      const missingBlocker =
        '자동화가 사람 확인을 요청했지만 구체적인 중단 사유를 제공하지 않았습니다.';
      const unexplainedStop = {
        status: 'needs_human',
        ...(mode === 'review' ? { findings: [] } : { title: '', edits: [] }),
        summary: missingBlocker,
      };
      let toolCalls = 0;
      let retriedOutputLimit = false;
      const outputTokens =
        mode === 'development'
          ? limits.developmentOutputTokens[agent]
          : limits.reviewOutputTokens;
      const tokenField = isCodex ? 'max_output_tokens' : 'max_tokens';
      const retryOutputTokens = limits.developmentRetryOutputTokens[agent];
      async function callTurn(body, turn) {
        const response = await call(agent, body, mode, turn);
        const truncated = isCodex
          ? response.incomplete_details?.reason === 'max_output_tokens'
          : response.stop_reason === 'max_tokens';
        if (mode !== 'development' || retriedOutputLimit || !truncated)
          return response;

        retriedOutputLimit = true;
        log(
          JSON.stringify({
            agent,
            mode,
            turn,
            diagnostic:
              '출력 토큰 한도에 도달해 같은 요청을 한 번 다시 실행합니다.',
            outputTokens,
            retryOutputTokens,
          }),
        );
        // Retry from the same input. A truncated structured response is not
        // part of the conversation and must not reach validation or publishing.
        return call(
          agent,
          { ...body, [tokenField]: retryOutputTokens },
          mode,
          turn,
        );
      }
      // Claude keeps a fixed system prompt so earlier thinking blocks stay
      // valid. The turn note goes on the newest user message instead, which
      // has not been sent yet; a message already sent is never edited.
      const sentMessages = new WeakSet();
      function claudeTurnMessages(note, cache) {
        if (mode === 'review') {
          // The turn note changes on every request, so the breakpoint goes on
          // the last evidence block before it.
          const messages = claudeReviewMessages(input, { cache });
          return [
            ...messages.slice(0, -1),
            withTurnNote(messages.at(-1), note),
          ];
        }
        const last = input.at(-1);
        if (last?.role === 'user' && !sentMessages.has(last))
          input[input.length - 1] = withTurnNote(last, note);
        else input.push({ role: 'user', content: note });
        sentMessages.add(input.at(-1));
        return input;
      }
      for (
        let turn = 1;
        turn <=
        Math.max(
          uiSpecReadTurn ? uiSpecReadTurn + 1 : turnLimit,
          finalReviewCorrectionTurn ?? 0,
        );
        turn++
      ) {
        const started = performance.now();
        const readUiSpec = turn === uiSpecReadTurn;
        const finalTurn =
          turn === finalReviewCorrectionTurn ||
          (uiSpecReadTurn
            ? !readUiSpec
            : turn === turnLimit ||
              (Boolean(correction) && correction !== 'edits'));
        // Reserve the last review request for repairing an invalid verdict.
        const remainingReads = readUiSpec
          ? 1
          : Math.min(
              limits.toolCallsPerTurn,
              limits.toolCallsTotal - toolCalls,
            );
        const requireResult =
          !readUiSpec &&
          (remainingReads === 0 || finalTurn || turn === turnLimit - 1);
        // Claude validates earlier thinking blocks against an unchanged tools
        // array, so it keeps every tool and the runner limits calls instead.
        const availableTools =
          readUiSpec && isCodex ? { read_file: tools.read_file } : tools;
        const turnNote = readUiSpec
          ? '이번 요청에서 관련 UI 테스트 본문을 read_file로 한 번 읽으세요. 최종 결과는 다음 요청에서 반환하세요.'
          : requireResult
            ? `지금 최종 구조화 결과를 반환하세요.${mode === 'development' ? ' in_progress는 사용할 수 없습니다. 지금까지의 근거로 완전한 편집 후보를 completed로 반환하세요.' : ''} 근거가 부족하면 구체적인 사유와 함께 needs_human을 반환하세요.`
            : `이번 요청을 포함해 남은 API 요청은 ${turnLimit - turn + 1}회입니다. 이번 요청에서 읽기 도구를 최대 ${remainingReads}회 호출할 수 있습니다. 필요한 읽기는 이번 요청에서 한꺼번에 호출하세요. 하나씩 나눠 호출하면 남은 요청이 부족해집니다. 근거가 충분해지면 최종 구조화 결과를 반환하세요.`;
        // Counts the reads executed in this request; skipped calls use no slot.
        let turnReads = 0;
        function readTool(index, name, args) {
          if (requireResult)
            throw new ModelError(
              '최종 결과 요청 중 탐색 호출이 반환되었습니다.',
            );
          if (readUiSpec && name !== 'read_file') {
            if (isCodex)
              throw new ModelError(
                'UI 테스트 확인 중에는 read_file만 호출할 수 있습니다.',
              );
            return '이번 요청에서는 관련 UI 테스트 본문을 read_file로만 읽을 수 있어 이 호출은 실행되지 않았습니다.';
          }
          if (turnReads >= remainingReads)
            return '이번 요청의 읽기 호출 한도에 도달해 실행되지 않았습니다. 이미 반환된 근거를 사용하거나, 호출 여유가 있으면 다음 요청에서 이 읽기 작업을 우선하세요.';
          turnReads++;
          toolCalls++;
          const input = isCodex ? parseJSON(args) : args;
          const output = invokeTool(
            (tool, args) =>
              inspect(tool, args, (file, line) => {
                const path = diagnosticPath(file);
                if (path)
                  console.log(
                    JSON.stringify({
                      event: 'model_file_read',
                      agent,
                      mode,
                      candidate: candidateRound,
                      request: turn,
                      tool,
                      path,
                      line,
                    }),
                  );
              }),
            name,
            input,
          );
          return output;
        }
        const data = await callTurn(
          isCodex
            ? {
                model,
                instructions: turnNote,
                input,
                store: false,
                include: ['reasoning.encrypted_content'],
                max_output_tokens: outputTokens,
                reasoning: { effort: limits.codexEffort },
                text: {
                  format: {
                    type: 'json_schema',
                    name: mode,
                    schema,
                    strict: true,
                  },
                },
                ...(requireResult ? { tool_choice: 'none' } : {}),
                tools: Object.entries(availableTools).map(
                  ([name, { description, input }]) => ({
                    type: 'function',
                    name,
                    description,
                    parameters: input,
                    strict: true,
                  }),
                ),
              }
            : {
                model,
                // tools and system are fixed, so one breakpoint on the system
                // block caches both. A forced final result changes tool_choice,
                // which keeps this prefix but invalidates the message cache, so
                // that request adds no message breakpoint that nothing would read.
                system: [
                  {
                    type: 'text',
                    text: taskInstructions,
                    cache_control: claudeCacheBreakpoint,
                  },
                ],
                messages: claudeTurnMessages(turnNote, !requireResult),
                // Development only appends messages, so automatic caching
                // moves the breakpoint to the newest block on every request.
                ...(mode === 'development' && !requireResult
                  ? { cache_control: claudeCacheBreakpoint }
                  : {}),
                max_tokens: outputTokens,
                output_config: { format: { type: 'json_schema', schema } },
                ...(requireResult ? { tool_choice: { type: 'none' } } : {}),
                tools: Object.entries(availableTools).map(
                  ([name, { description, input }]) => ({
                    name,
                    description,
                    input_schema: input,
                    strict: true,
                  }),
                ),
              },
          turn,
        ).catch((error) => {
          log(
            JSON.stringify({
              agent,
              mode,
              model,
              turn,
              ok: false,
              diagnostic: error.diagnostic,
              elapsedMs: Math.round(performance.now() - started),
            }),
          );
          if (correction === 'blocker') return null;
          throw error;
        });
        if (
          correction === 'blocker' &&
          (!data ||
            (isCodex
              ? data.status !== 'completed' ||
                data.output?.some(({ type }) => type === 'function_call')
              : data.stop_reason !== 'end_turn') ||
            data.incomplete_details?.reason === 'max_output_tokens')
        )
          return unexplainedStop;
        const usage = modelUsageFields(data.usage);
        log(
          JSON.stringify({
            agent,
            mode,
            model,
            turn,
            usage,
            elapsedMs: Math.round(performance.now() - started),
          }),
        );
        if (
          data.incomplete_details?.reason === 'max_output_tokens' ||
          data.stop_reason === 'max_tokens'
        )
          throw Object.assign(
            new ModelError(
              `${agents[agent].name} 응답이 출력 토큰 한도에 도달했습니다.`,
            ),
            { outputLimitReached: true },
          );
        let text;
        const output = (isCodex ? data.output : data.content) ?? [];
        if (isCodex) {
          if (data.status !== 'completed')
            throw new ModelError('Codex 응답이 완료되지 않았습니다.');
          const calls = output.filter(({ type }) => type === 'function_call');
          if (calls.length) {
            if (!readUiSpec && correction && correction !== 'edits')
              throw new ModelError('결과 교정 중 도구 호출이 반환되었습니다.');
            input.push(
              ...output,
              ...calls.map(({ name, arguments: args, call_id }, index) => ({
                type: 'function_call_output',
                call_id,
                output: readTool(index, name, args),
              })),
            );
            continue;
          }
          text = output
            .flatMap(({ content }) => content ?? [])
            .filter(({ type }) => type === 'output_text')
            .map(({ text }) => text)
            .join('');
        } else {
          if (data.stop_reason === 'tool_use') {
            if (!readUiSpec && correction && correction !== 'edits')
              throw new ModelError('결과 교정 중 도구 호출이 반환되었습니다.');
            const calls = output.filter(({ type }) => type === 'tool_use');
            if (!calls.length)
              throw new ModelError(
                'Claude 도구 호출 응답에 실행할 도구가 없습니다.',
              );
            const results = calls.map(({ name, input: args, id }, index) => ({
              type: 'tool_result',
              tool_use_id: id,
              content: readTool(index, name, args) || '일치하는 줄이 없습니다.',
            }));
            input.push(
              { role: 'assistant', content: claudeAssistantContent(output) },
              { role: 'user', content: results },
            );
            continue;
          }
          if (data.stop_reason !== 'end_turn')
            throw new ModelError('Claude 응답이 완료되지 않았습니다.');
          text = output
            .filter((block) => block.type === 'text')
            .map((block) => block.text)
            .join('');
        }
        let result;
        try {
          result = parseJSON(text);
          if (correction === 'blocker' && result?.status !== 'needs_human')
            return unexplainedStop;
          if (mode === 'development' && result?.status === 'in_progress') {
            // An unfinished plan is not published, so its summary may be empty.
            validateDevelopment(result, limits.edits, issueTitle, {
              requireSummary: false,
            });
            if (finalTurn || correction)
              return {
                status: 'needs_human',
                title: '',
                summary: '개발 호출 한도 내에 최종 변경을 확인하지 못했습니다.',
                candidateIncomplete: true,
                edits: [],
              };
            input.push(
              ...(isCodex
                ? output
                : [
                    {
                      role: 'assistant',
                      content: claudeAssistantContent(output),
                    },
                  ]),
              {
                role: 'user',
                content:
                  '이 대화에서 작업을 이어가세요. 완전한 편집 후보를 반환하면 실행기가 검증합니다.',
              },
            );
            continue;
          }
          if (
            result?.status === 'needs_human' &&
            (typeof result.summary !== 'string' ||
              isCheckpoint(result.summary) ||
              !/[\p{L}\p{N}]/u.test(result.summary))
          ) {
            if (finalTurn) return unexplainedStop;
            correction = 'blocker';
            throw new ModelError(missingBlocker);
          }
          if (mode === 'review' && result?.status === 'pass' && !reviewCanPass)
            throw new ModelError(
              '교정 과정에서 기존 수정 요청이나 지적을 승인으로 변경할 수 없습니다.',
            );
          const verified = verifyResult(result);
          if (
            ['completed', 'pass'].includes(verified.status) &&
            needsUiSpec?.(verified.edits?.map(({ path }) => path))
          ) {
            if (uiSpecReadTurn) {
              return {
                status: 'needs_human',
                summary: uiSpecUnreadMessage,
                blockedOnUiSpec: true,
                ...(mode === 'review'
                  ? { findings: [] }
                  : { title: '', edits: [] }),
              };
            }
            uiSpecReadTurn = turn + 1;
            input.push(
              ...(isCodex
                ? output
                : [
                    {
                      role: 'assistant',
                      content: claudeAssistantContent(output),
                    },
                  ]),
              {
                role: 'user',
                content: uiSpecInstruction,
              },
            );
            continue;
          }
          if (
            mode === 'development' &&
            verified.status === 'completed' &&
            prepareChanges
          )
            return {
              ...verified,
              changes: await prepareChanges(verified.edits),
            };
          return verified;
        } catch (error) {
          if (
            correction === 'blocker' &&
            finalTurn &&
            error instanceof ModelError
          )
            return unexplainedStop;
          const finalReviewError =
            mode === 'review' && finalTurn && error instanceof ModelError;
          if (finalReviewError && finalReviewCorrectionTurn)
            return {
              status: 'needs_human',
              summary: `리뷰 결과 형식을 교정하지 못했습니다. ${error.message}`,
              findings: [],
              invalidReviewResult: true,
            };
          if (finalReviewError) finalReviewCorrectionTurn = turn + 1;
          if (
            (mode !== 'review' &&
              correction !== 'blocker' &&
              result?.status !== 'completed') ||
            (finalTurn && !finalReviewError) ||
            correction === 'edits' ||
            !(
              error instanceof ModelError ||
              error instanceof CorrectableEditError
            )
          )
            throw error;
          if (
            mode === 'review' &&
            (['needs_human', 'verification_needed'].includes(result?.status) ||
              (result?.status === 'changes_requested' &&
                (!Array.isArray(result.findings) ||
                  result.findings.length === 0)) ||
              (Array.isArray(result?.findings) &&
                result.findings.some(
                  (finding) => finding?.severity !== 'minor',
                )))
          )
            reviewCanPass = false;
          correction ??= error instanceof CorrectableEditError ? 'edits' : mode;
          const responseItems = isCodex
            ? output
            : [{ role: 'assistant', content: claudeAssistantContent(output) }];
          input.push(...responseItems, {
            role: 'user',
            content:
              correction === 'blocker'
                ? 'needs_human 판정을 유지하세요. 작업을 막는 구체적인 사유와 사용자가 제공해야 할 정보를 한국어로 설명하세요. 이미 수집한 근거를 사용하세요.'
                : correction === 'edits'
                  ? `제안한 편집을 적용할 수 없습니다. 사유는 ${error.message}입니다. 필요하면 영향을 받는 소스를 읽고, 같은 HEAD를 기준으로 교정한 전체 편집 계획을 반환하세요. 계획에 나열된 순서대로 편집을 적용합니다. 요청된 변경을 모두 유지하세요. 진행할 수 없으면 이유를 설명하세요. ${developmentFormat}`
                  : correction === 'development'
                    ? `같은 근거로 개발 JSON을 교정하고 요청된 동작을 모두 유지하세요. 한도에 맞추기 위해 필요한 편집을 빼지 마세요. 검증 결과는 ${error.message}입니다. ${developmentFormat}`
                    : `같은 근거와 판정으로 교정한 리뷰 JSON을 반환하세요. 실질적인 지적 사항은 유지하세요. pass 판정과 지적 사항이 충돌하면 근거와 함께 changes_requested를 반환하고, 해결할 수 없으면 needs_human을 반환하세요. 지적 사항을 지어내지 마세요. 검증 결과는 ${error.message}입니다. ${reviewFormat}`,
          });
        }
      }
      throw new ModelError(
        'AI의 저장소 탐색 최대 횟수에 도달했습니다. Issue 범위를 좁힌 뒤 수동 재개하세요.',
      );
    },
  };
}
