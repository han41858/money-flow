import type { Diagram } from '../../types/diagram';
import { decodeDiagram } from './format';

type CloudDraft = { diagram: Diagram; revision: number; key?: string };
const key = (uid: string) => `money-flow:cloud-draft:${uid}`;

export function readCloudDraft(uid: string): CloudDraft | null {
  const raw = sessionStorage.getItem(key(uid));
  if (!raw) return null;
  const draft = JSON.parse(raw);
  if (!Number.isSafeInteger(draft.revision) || draft.revision < 1)
    throw new Error('임시 저장본의 버전을 확인할 수 없습니다.');
  return {
    diagram: decodeDiagram(draft.diagram),
    revision: draft.revision,
    key: typeof draft.key === 'string' ? draft.key : undefined,
  };
}

export function retainCloudDraft(uid: string, draft: CloudDraft) {
  sessionStorage.setItem(key(uid), JSON.stringify(draft));
}

export function clearCloudDraft(uid: string) {
  try {
    sessionStorage.removeItem(key(uid));
  } catch {
    // The browser may deny session storage even when Firestore is available.
  }
}
