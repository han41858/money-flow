// Paths and diagnostics are published in a public repository. Only emit known
// source roots, bounded locations and structured codes, never raw tool output.
export function diagnosticPath(path) {
  if (typeof path !== 'string' || path.length > 220) return undefined;
  const relative = path.replace(/^\/app\//, '');
  const [root, ...parts] = relative.split('/');
  if (
    ['src', 'tests', 'docs'].includes(root) &&
    parts.every(
      (part) =>
        /^[\p{L}\p{N}_-][\p{L}\p{N}_.-]*$/u.test(part) &&
        part !== 'node_modules',
    ) &&
    /\.(?:[cm]?[jt]sx?|css|md)$/.test(parts.at(-1) ?? '')
  )
    return relative;
  if (
    /^(?:AGENTS\.md|README\.md|package\.json|firestore\.rules|firebase\.json|firestore\.indexes\.json)$/.test(
      relative,
    )
  )
    return relative;
}

const compilerErrors = {
  2305: '모듈에 지정된 내보내기가 없습니다.',
  2307: '모듈을 찾을 수 없습니다.',
  2322: '값을 대상 타입에 할당할 수 없습니다.',
  2339: '타입에 지정된 속성이 없습니다.',
};
const lintRules = new Set([
  'no-undef',
  'no-unused-vars',
  '@typescript-eslint/no-unused-vars',
  'react-hooks/exhaustive-deps',
  'react-hooks/rules-of-hooks',
]);

export function diagnosticLocations(output, browser = []) {
  const entries = [];
  let lintFile;
  for (const line of output.slice(-16_000).split('\n')) {
    const compiler =
      /^([^\s(]+)\((\d{1,7}),\d{1,7}\):\s+error TS(\d{4,5}):/.exec(line);
    if (compiler) {
      const path = diagnosticPath(compiler[1]);
      const code = compiler[3];
      if (path)
        entries.push(
          `${path}:${compiler[2]} · TS${code} ${compilerErrors[code] ?? '타입 검사 오류'}`,
        );
    }
    const bundle =
      /^(?:error during build:\s*)?([^\s(]+)\s+\((\d{1,7}):\d{1,7}\):\s+"[^"]+" is not exported by /.exec(
        line,
      );
    if (bundle) {
      const path = diagnosticPath(bundle[1]);
      if (path)
        entries.push(
          `${path}:${bundle[2]} · 모듈에 지정된 내보내기가 없습니다.`,
        );
    }
    const format = /^\[warn\]\s+(\S+)\s*$/.exec(line);
    if (format) {
      const path = diagnosticPath(format[1]);
      if (path) entries.push(`${path} · 포맷 불일치`);
    }
    if (/^\S+\s*$/.test(line)) lintFile = diagnosticPath(line.trim());
    const lint = /^\s+(\d{1,7}):\d{1,7}\s+error\s+.*\s+(\S+)\s*$/.exec(line);
    if (lintFile && lint && lintRules.has(lint[2]))
      entries.push(`${lintFile}:${lint[1]} · ESLint ${lint[2]}`);
  }
  for (const result of browser) {
    const path = diagnosticPath(result.file);
    if (path && result.status === 'unexpected')
      entries.push(
        `${path}${Number.isSafeInteger(result.line) && result.line > 0 ? ':' + result.line : ''} · 브라우저 검사 실패`,
      );
  }
  return [...new Set(entries)].slice(0, 4);
}
