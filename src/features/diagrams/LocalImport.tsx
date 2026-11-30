import { useState } from 'react';
import type { Summary } from '../../lib/storage/database';
import { importLocal, listLocal, useLibrary } from './library';

export function LocalImport() {
  const busy = useLibrary((s) => s.busy);
  const [items, setItems] = useState<Summary[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);

  async function showLocal() {
    setLoading(true);
    setError(false);
    try {
      setItems(await listLocal());
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="local-import">
      <button
        disabled={busy || loading}
        aria-expanded={items !== null}
        onClick={() => {
          if (items) setItems(null);
          else void showLocal();
        }}
      >
        {loading ? '로컬 흐름 확인 중…' : '이 브라우저에서 가져오기'}
      </button>
      {error && (
        <p role="alert">이 브라우저에 저장된 흐름을 읽을 수 없습니다.</p>
      )}
      {items &&
        (items.length ? (
          <ul className="startup-flow-list" aria-label="가져올 로컬 흐름">
            {items.map((item) => (
              <li key={item.id}>
                <button
                  disabled={busy}
                  onClick={() => void importLocal(item.id)}
                >
                  {item.name} 가져오기
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p>이 브라우저에 저장된 흐름이 없습니다.</p>
        ))}
    </div>
  );
}
