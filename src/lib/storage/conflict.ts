export class Conflict extends Error {
  constructor(readonly revision: number | null) {
    super('다른 탭에서 다이어그램이 변경되었습니다.');
  }
}
