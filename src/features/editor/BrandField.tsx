import { useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { institutions } from '../../lib/brands/registry';
import type { Diagram, MoneyNode } from '../../types/diagram';
import { editor } from './store';

export function BrandField({
  node,
  diagram,
}: {
  node: MoneyNode;
  diagram: Diagram;
}) {
  const id = useId();
  const picker = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(-1);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [color, setColor] = useState('#31816c');
  const [error, setError] = useState('');

  const brands = [...institutions, ...diagram.customInstitutions];
  const brand = brands.find((entry) => entry.id === node.institutionId);
  const normalized = query.trim().toLowerCase();
  const matches = brands.filter((entry) =>
    entry.name.toLowerCase().includes(normalized),
  );
  const options = [...matches, { id: undefined, name: '미지정' }];
  const optionId = (index: number) => `${id}-option-${index}`;

  useEffect(() => {
    if (!open) return;
    search.current?.focus({ preventScroll: true });
    menu.current?.scrollIntoView({ block: 'nearest' });
    function dismiss(event: PointerEvent) {
      if (
        event.target instanceof Node &&
        !picker.current?.contains(event.target)
      ) {
        setOpen(false);
      }
    }
    document.addEventListener('pointerdown', dismiss, true);
    return () => document.removeEventListener('pointerdown', dismiss, true);
  }, [open]);

  useEffect(() => {
    if (open && active >= 0) {
      list.current?.children.item(active)?.scrollIntoView({ block: 'nearest' });
    }
  }, [active, open]);

  useEffect(() => {
    if (adding) nameInput.current?.focus();
  }, [adding]);

  function showMenu() {
    composing.current = false;
    setAdding(false);
    setQuery('');
    setActive(-1);
    setOpen(true);
  }

  function choose(institutionId: string | undefined) {
    if (institutionId !== node.institutionId) {
      editor.editNode({ ...node, institutionId });
    }
    setOpen(false);
    trigger.current?.focus();
  }

  function finishRegistration() {
    setAdding(false);
    trigger.current?.focus();
  }

  return (
    <>
      <div
        className="field brand-picker"
        ref={picker}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget))
            setOpen(false);
        }}
        onKeyDown={(event) => {
          if (!open || event.key !== 'Escape') return;
          event.stopPropagation();
          if (
            composing.current ||
            event.nativeEvent.isComposing ||
            event.keyCode === 229
          )
            return;
          event.preventDefault();
          setOpen(false);
          trigger.current?.focus();
        }}
      >
        <span id={`${id}-label`}>금융사</span>
        <button
          type="button"
          ref={trigger}
          className="brand-trigger"
          aria-labelledby={`${id}-label ${id}-value`}
          aria-expanded={open}
          aria-controls={open ? `${id}-menu` : undefined}
          onClick={() => (open ? setOpen(false) : showMenu())}
          onKeyDown={(event) => {
            if (!open && event.key === 'ArrowDown') {
              event.preventDefault();
              showMenu();
            }
          }}
        >
          <span id={`${id}-value`}>{brand?.name ?? '금융사 선택'}</span>
          <ChevronDown size={16} aria-hidden="true" />
        </button>
        {open && (
          <div className="brand-menu" id={`${id}-menu`} ref={menu}>
            <input
              ref={search}
              role="combobox"
              aria-label="금융사 이름 검색"
              aria-autocomplete="list"
              aria-expanded="true"
              aria-controls={`${id}-list`}
              aria-activedescendant={
                options[active] ? optionId(active) : undefined
              }
              placeholder="금융사 이름 검색"
              autoComplete="off"
              value={query}
              onCompositionStart={() => {
                composing.current = true;
              }}
              onCompositionEnd={() => {
                composing.current = false;
              }}
              onChange={(event) => {
                setQuery(event.target.value);
                setActive(-1);
                if (list.current) list.current.scrollTop = 0;
              }}
              onKeyDown={(event) => {
                if (
                  composing.current ||
                  event.nativeEvent.isComposing ||
                  event.keyCode === 229
                )
                  return;
                if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                  event.preventDefault();
                  const direction = event.key === 'ArrowDown' ? 1 : -1;
                  setActive((index) =>
                    index === -1 && direction === -1
                      ? options.length - 1
                      : Math.max(
                          0,
                          Math.min(options.length - 1, index + direction),
                        ),
                  );
                } else if (event.key === 'Enter') {
                  event.preventDefault();
                  const option = options[active];
                  if (option) choose(option.id);
                }
              }}
            />
            {matches.length === 0 && <p role="status">검색 결과가 없습니다.</p>}
            <div
              id={`${id}-list`}
              ref={list}
              role="listbox"
              aria-label="금융사 목록"
            >
              {options.map((option, index) => {
                const selected = option.id === brand?.id;
                return (
                  <div
                    key={
                      option.id === undefined ? 'unset' : `brand-${option.id}`
                    }
                    id={optionId(index)}
                    role="option"
                    aria-selected={selected}
                    data-active={index === active ? '' : undefined}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => choose(option.id)}
                  >
                    <span>{option.name}</span>
                    {selected && <Check size={15} aria-hidden="true" />}
                  </div>
                );
              })}
            </div>
            <button
              type="button"
              className="text-button brand-register"
              onClick={() => {
                setName('');
                setColor('#31816c');
                setError('');
                setOpen(false);
                setAdding(true);
              }}
            >
              + 새 금융사 등록
            </button>
          </div>
        )}
      </div>
      {adding && (
        <form
          className="brand-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (editor.addInstitution(node.id, name, color))
              finishRegistration();
            else setError('중복되지 않는 새 금융사 이름을 입력하세요.');
          }}
        >
          <label className="field">
            새 금융사 이름
            <input
              ref={nameInput}
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                setError('');
              }}
              required
            />
          </label>
          <label className="field">
            대표 색상
            <input
              type="color"
              value={color}
              onChange={(event) => setColor(event.target.value)}
            />
          </label>
          <button type="submit">등록 후 적용</button>{' '}
          <button type="button" onClick={finishRegistration}>
            등록 취소
          </button>
          {error && <small role="alert">{error}</small>}
        </form>
      )}
    </>
  );
}
