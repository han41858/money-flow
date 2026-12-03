import { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, Plus } from 'lucide-react';
import type { ExpenseCategory, Kind } from '../features/editor/store';
import { kindIcons, kindNames } from '../features/nodes/presentation';

type AddNode = (kind: Kind, category?: ExpenseCategory) => void;

const groups: {
  title: string;
  items: { kind: Kind; label?: string; category?: ExpenseCategory }[];
}[] = [
  {
    title: '돈의 흐름',
    items: [
      { kind: 'income' },
      { kind: 'expense', category: 'consumption' },
      { kind: 'expense', label: '저축/투자', category: 'saving' },
    ],
  },
  {
    title: '계좌·결제 수단',
    items: [{ kind: 'account' }, { kind: 'card' }],
  },
];

export function AddNodeMenu({ add }: { add: AddNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    function dismissOutside(event: PointerEvent) {
      if (event.target instanceof Node && !root.current?.contains(event.target))
        setOpen(false);
    }
    function dismissWithEscape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      trigger.current?.focus();
    }
    document.addEventListener('pointerdown', dismissOutside, true);
    document.addEventListener('keydown', dismissWithEscape, true);
    return () => {
      document.removeEventListener('pointerdown', dismissOutside, true);
      document.removeEventListener('keydown', dismissWithEscape, true);
    };
  }, [open]);

  return (
    <div
      className="add-tools"
      ref={root}
      onBlur={(event) => {
        if (
          event.relatedTarget &&
          !event.currentTarget.contains(event.relatedTarget)
        )
          setOpen(false);
      }}
    >
      <button
        type="button"
        className="add-node-trigger"
        ref={trigger}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((current) => !current)}
      >
        <Plus size={16} aria-hidden="true" />
        노드 추가
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      <div className="add-node-options" id={id} hidden={!open}>
        {groups.map(({ title, items }, index) => (
          <div key={title} role="group" aria-labelledby={`${id}-${index}`}>
            <h3 id={`${id}-${index}`}>{title}</h3>
            {items.map(({ kind, label, category }) => {
              const Icon = kindIcons[kind];
              return (
                <button
                  type="button"
                  key={label ?? kind}
                  onClick={() => {
                    setOpen(false);
                    trigger.current?.focus();
                    add(kind, category);
                  }}
                >
                  <Icon size={16} aria-hidden="true" />
                  {label ?? kindNames[kind]}
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
