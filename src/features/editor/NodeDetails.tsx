import { useId } from 'react';
import { ArrowDownLeft, ArrowUpRight, ChevronRight } from 'lucide-react';
import type { Diagram, MoneyNode } from '../../types/diagram';
import { sum, exactAmount } from '../edges/money';
import { kindNames } from '../nodes/presentation';
import { BrandField } from './BrandField';
import { OutgoingConnection } from './OutgoingConnection';
import { editor, nodeOfType, type Kind, type Selection } from './store';
import { TextField } from './fields';

export function NodeDetails({
  node,
  diagram,
  select,
  error,
  setError,
}: {
  node: MoneyNode;
  diagram: Diagram;
  select: (s: Selection) => void;
  error: string;
  setError: (message: string) => void;
}) {
  const { nodes, edges } = diagram;
  const categoryLabelId = useId();
  const selectedKind =
    node.type === 'expense' && node.category === 'saving'
      ? 'saving'
      : node.type;
  return (
    <>
      <TextField
        key={node.name}
        label="이름"
        value={node.name}
        commit={(name) => {
          if (!name) return '이름을 입력하세요.';
          editor.editNode({ ...node, name });
        }}
      />
      <label className="field">
        유형
        <select
          value={selectedKind}
          onChange={(e) => {
            const value = e.target.value as Kind | 'saving';
            if (value === selectedKind) return;
            const next =
              value === 'saving'
                ? nodeOfType('expense', node, 'saving')
                : nodeOfType(value, node);
            setError(
              editor.editNode(next)
                ? ''
                : '이 유형과 맞지 않는 연결선을 먼저 삭제하세요.',
            );
          }}
        >
          <optgroup label="돈의 흐름">
            <option value="income">{kindNames.income}</option>
            <option value="expense">{kindNames.expense}</option>
            <option value="saving">저축/투자</option>
          </optgroup>
          <optgroup label="계좌·결제 수단">
            <option value="account">{kindNames.account}</option>
            <option value="card">{kindNames.card}</option>
          </optgroup>
        </select>
      </label>
      {error && <p role="alert">{error}</p>}
      {node.type !== 'expense' && (
        <BrandField key={node.id} node={node} diagram={diagram} />
      )}
      {node.type === 'income' && (
        <TextField
          key={'payer' + node.payer}
          label="지급처"
          value={node.payer ?? ''}
          commit={(payer) => {
            editor.editNode({ ...node, payer: payer || undefined });
          }}
        />
      )}
      {node.type === 'expense' && (
        <label className="field">
          <span id={categoryLabelId}>분류</span>
          <select
            aria-labelledby={categoryLabelId}
            value={node.category}
            onChange={(e) =>
              editor.editNode({
                ...node,
                category: e.target.value as typeof node.category,
              })
            }
          >
            <option value="consumption">일반 소비</option>
            <option value="saving">저축·투자</option>
            <option value="loan">대출 상환</option>
          </select>
        </label>
      )}
      <OutgoingConnection
        diagram={diagram}
        source={node}
        selectEdge={(id) => select({ nodes: [], groups: [], edges: [id] })}
      />
      <dl>
        <div className="property">
          <dt>소속 그룹</dt>
          <dd>
            {diagram.groups.find((g) => g.id === node.groupId)?.name ?? '없음'}
          </dd>
        </div>
        {(['target', 'source'] as const).map((end) => (
          <div className="property" key={end}>
            <dt>{end === 'target' ? '월 유입' : '월 유출'}</dt>
            <dd>{exactAmount(sum(edges.filter((e) => e[end] === node.id)))}</dd>
          </div>
        ))}
      </dl>
      {edges
        .filter((e) => e.source === node.id || e.target === node.id)
        .map((e) => (
          <button
            key={e.id}
            className="related"
            onClick={() => select({ groups: [], nodes: [], edges: [e.id] })}
          >
            {e.source === node.id ? (
              <ArrowUpRight size={15} />
            ) : (
              <ArrowDownLeft size={15} />
            )}
            {
              nodes.find(
                (n) => n.id === (e.source === node.id ? e.target : e.source),
              )?.name
            }
            <ChevronRight size={13} />
          </button>
        ))}
    </>
  );
}
