"use client";

import * as React from "react";
import { Check, ChevronsUpDown, Plus, Search } from "lucide-react";

import { cn } from "@/lib/utils";
import { matchesKoreanSearch, soundSimilarity } from "@/lib/hangul";

const CHOSUNG_ONLY = /^[ㄱ-ㅎ\s]+$/;

export interface ComboboxOption {
  value: string;
  label: string;
  description?: string;
  /** 화면에는 안 보이지만 검색에 함께 쓰는 말 (예: 거래처의 대표자·담당자 이름) */
  keywords?: string;
  /** true면 이름·설명을 빨간색으로(예: 재고 부족 품목) */
  danger?: boolean;
  /** 별칭(다른 표기·영문명·제품번호) — 검색에 쓰고, 별칭으로 찾았으면 "별칭: …" 으로 알려준다 */
  aliases?: string[];
  /** 검색어가 없을 때 묶어 보여줄 구역 이름(예: "최근 사용"). 바뀌는 곳마다 구역 제목이 붙는다 */
  group?: string;
  /** 검색 결과에서 일치 정도가 같을 때의 순서(작을수록 위 — 예: 최근 사용 순) */
  rank?: number;
}

interface ComboboxProps {
  id?: string;
  options: ComboboxOption[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyMessage?: string;
  disabled?: boolean;
  className?: string;
  /**
   * true면 목록에 없는 값을 검색창에 그대로 입력해 새로 등록할 수 있다
   * (예: 브랜드 할인율 설정 화면에서 새 브랜드 추가). 기본값 false — 기존
   * Combobox 호출부(장비 브랜드/카테고리/장비명 선택 등)는 전혀 영향 없다.
   */
  allowCustomValue?: boolean;
  /**
   * 검색 결과가 하나도 없을 때 "새로 등록할까요?" 안내와 [등록하기] 버튼을 보여준다.
   * 누르면(또는 Enter) 검색어를 넘겨준다. 지정하지 않으면 기존 동작 그대로.
   */
  onCreateNew?: (query: string) => void;
  /** onCreateNew 안내 문구 (기본: "목록에 없어요. 새로 등록할까요?") */
  createPrompt?: string;
  /**
   * 검색 결과가 없을 때 이름이 비슷한 항목을 "혹시 이것인가요?" 로 보여주고,
   * 고르면 (값, 검색어, 검색어를 별칭으로 추가할지) 를 넘겨준다. 지정하지 않으면 제안하지 않음.
   */
  onPickSimilar?: (value: string, query: string, addAlias: boolean) => void;
}

const normalize = (t: string) => t.toLowerCase().replace(/\s+/g, "");

/** 검색 결과 순서: 이름 앞부분 일치(0) > 이름 일치(1) > 별칭 일치(2) > 설명·숨은 검색어 일치(3), 안 맞으면 -1 */
function matchTier(option: ComboboxOption, query: string): { tier: number; alias?: string } {
  const q = normalize(query);
  if (q && normalize(option.label).startsWith(q)) return { tier: 0 };
  if (matchesKoreanSearch(option.label, query)) return { tier: 1 };
  const alias = option.aliases?.find((a) => matchesKoreanSearch(a, query));
  if (alias) return { tier: 2, alias };
  if (option.description && matchesKoreanSearch(option.description, query)) return { tier: 3 };
  if (option.keywords && matchesKoreanSearch(option.keywords, query)) return { tier: 3 };
  // 띄어 쓴 검색어가 이름·별칭·설명에 나뉘어 있을 때 (예: "마레스 꽈뜨로")
  if (/\s/.test(query.trim())) {
    const hay = [option.label, ...(option.aliases ?? []), option.description, option.keywords].filter(Boolean).join(" ");
    if (matchesKoreanSearch(hay, query)) return { tier: 3 };
  }
  return { tier: -1 };
}

/**
 * 검색 가능한 드롭다운(Combobox).
 * (Radix Popover/Command 를 쓰지 않고 최소 의존성으로 구현한 버전입니다.)
 */
export function Combobox({
  id,
  options,
  value,
  onChange,
  placeholder = "선택하세요",
  searchPlaceholder = "검색...",
  emptyMessage = "일치하는 항목이 없습니다.",
  disabled,
  className,
  allowCustomValue = false,
  onCreateNew,
  createPrompt = "목록에 없어요. 새로 등록할까요?",
  onPickSimilar,
}: ComboboxProps) {
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const containerRef = React.useRef<HTMLDivElement>(null);
  const searchInputRef = React.useRef<HTMLInputElement>(null);

  const selectedOption = options.find((option) => option.value === value);
  // allowCustomValue 로 등록된 값은 options 목록에 없을 수 있으니, 그 경우
  // value 자체를 라벨처럼 그대로 보여준다(placeholder 로 잘못 표시되지 않도록).
  const displayLabel = selectedOption?.label ?? (allowCustomValue && value ? value : undefined);

  // 별칭으로 찾은 항목은 어떤 별칭으로 찾았는지 함께 보여준다
  const { filteredOptions, aliasHit } = React.useMemo(() => {
    const hits = new Map<string, string>();
    if (!query.trim()) return { filteredOptions: options, aliasHit: hits };
    const scored = options
      .map((option, index) => ({ option, index, ...matchTier(option, query) }))
      .filter((x) => x.tier >= 0)
      .sort(
        (a, b) =>
          a.tier - b.tier ||
          (a.option.rank ?? Number.MAX_SAFE_INTEGER) - (b.option.rank ?? Number.MAX_SAFE_INTEGER) ||
          a.index - b.index
      );
    for (const x of scored) if (x.alias) hits.set(x.option.value, x.alias);
    return { filteredOptions: scored.map((x) => x.option), aliasHit: hits };
  }, [options, query]);

  const trimmedQuery = query.trim();
  // 검색어가 기존 옵션 중 어느 것과도 정확히 같지 않을 때만 "새로 추가" 를 보여준다
  // (대소문자 무시 비교 — "Scubapro" 를 입력했는데 이미 "scubapro" 값이 있으면 중복 추가를 막는다).
  const showCreateOption =
    allowCustomValue &&
    trimmedQuery.length > 0 &&
    !options.some((option) => option.value.toLowerCase() === trimmedQuery.toLowerCase());

  // 검색어와 이름이 똑같은 항목이 없으면 "새로 등록" 을 늘 보여준다.
  // (비슷한 이름이 검색돼도 — 예: "마스크" 가 있는데 "마스크 실리콘" 을 입력 — 새로 등록할 수 있게.)
  // 초성만 친 검색어(ㅁㅅㅋ)는 이름이 아니라 찾기용이라 제외한다.
  const normalizedQuery = trimmedQuery.replace(/\s+/g, " ").toLowerCase();
  const exactLabelMatch = options.some(
    (option) => option.label.trim().replace(/\s+/g, " ").toLowerCase() === normalizedQuery
  );
  const showCreateNew =
    !!onCreateNew && trimmedQuery.length > 0 && !exactLabelMatch && !CHOSUNG_ONLY.test(trimmedQuery);
  // 결과가 하나도 없으면 큰 안내 상자, 비슷한 결과가 있으면 목록 맨 위에 "새로 등록" 줄
  const showCreateBox = showCreateNew && filteredOptions.length === 0;
  const showCreateRow = showCreateNew && filteredOptions.length > 0;

  // 결과가 없을 때 이름이 비슷한 항목 최대 3개 (소리 키 기준 — 오타·다른 표기)
  const similarOptions = React.useMemo(() => {
    if (!onPickSimilar || !showCreateBox) return [];
    return options
      .map((option) => ({
        option,
        score: Math.max(
          soundSimilarity(option.label, trimmedQuery),
          ...(option.aliases ?? []).map((a) => soundSimilarity(a, trimmedQuery))
        ),
      }))
      .filter((x) => x.score >= 0.4)
      .sort((a, b) => b.score - a.score)
      .slice(0, 3)
      .map((x) => x.option);
  }, [onPickSimilar, showCreateBox, options, trimmedQuery]);
  const [addAlias, setAddAlias] = React.useState(true);

  // 키보드로 고를 항목. 검색어가 바뀌면 맨 위(0)로 돌아간다.
  // Enter 를 누르면 이 항목이 바로 입력된다 — 결과가 하나면 그것, 여러 개면 맨 위.
  // ("새로 추가" 줄이 보이면 그게 맨 위라 index -1 로 친다.)
  const [activeIndex, setActiveIndex] = React.useState(0);
  // "새로 등록" 줄은 ↑ 로 고를 수 있지만, 기본 선택은 맨 위 검색 결과(Enter 빠른 입력 유지)
  const firstIndex = showCreateOption || showCreateRow ? -1 : 0;
  const defaultIndex = showCreateOption ? -1 : 0;
  const lastIndex = filteredOptions.length - 1;
  const [prevQuery, setPrevQuery] = React.useState(query);
  if (prevQuery !== query) {
    setPrevQuery(query);
    setActiveIndex(defaultIndex);
  }
  const listRef = React.useRef<HTMLUListElement>(null);
  React.useEffect(() => {
    if (!open) return;
    listRef.current
      ?.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, open]);

  // 드롭다운을 닫을 때는 항상 이 함수를 통해서 닫아, 검색어도 함께 초기화합니다.
  // (useEffect 안에서 open 변화에 반응해 setQuery 를 호출하는 대신, 닫는 동작이
  // 일어나는 이벤트 핸들러 시점에 바로 초기화합니다.)
  const closeDropdown = React.useCallback(() => {
    setOpen(false);
    setQuery("");
    setActiveIndex(0);
    setAddAlias(true);
  }, []);

  React.useEffect(() => {
    if (!open) return;

    const handleClickOutside = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        closeDropdown();
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      // event.isComposing: 한글 입력 중 일부 IME가 조합 취소 신호로 Escape를
      // 내부적으로 흘려보내는 경우가 있다 — 이때 그대로 닫아버리면 검색어
      // (query) 가 통째로 지워져 지금까지 입력한 한글이 사라지고, 다음
      // 입력이 자모가 분리된 채로 새로 시작되는 것처럼 보일 수 있다.
      if (event.key === "Escape" && !event.isComposing) closeDropdown();
    };

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    // 열리자마자 검색창에 포커스
    requestAnimationFrame(() => searchInputRef.current?.focus());

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, closeDropdown]);

  return (
    <div ref={containerRef} className={cn("relative", className)}>
      <button
        id={id}
        type="button"
        disabled={disabled}
        onClick={() => (open ? closeDropdown() : setOpen(true))}
        className={cn(
          "flex h-9 w-full items-center justify-between rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
          !displayLabel && "text-muted-foreground"
        )}
      >
        <span className="truncate" title={displayLabel}>
          {displayLabel ?? placeholder}
        </span>
        <ChevronsUpDown className="ml-2 size-4 shrink-0 opacity-50" />
      </button>

      {open && (
        <div className="absolute z-20 mt-1 w-full min-w-56 rounded-md border bg-popover text-popover-foreground shadow-md">
          <div className="flex items-center gap-2 border-b px-3 py-2">
            <Search className="size-4 shrink-0 text-muted-foreground" />
            <input
              ref={searchInputRef}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === "ArrowDown") {
                  event.preventDefault();
                  setActiveIndex((i) => Math.min(Math.max(i, firstIndex) + 1, lastIndex));
                  return;
                }
                if (event.key === "ArrowUp") {
                  event.preventDefault();
                  setActiveIndex((i) => Math.max(i - 1, firstIndex));
                  return;
                }
                if (event.key !== "Enter") return;
                event.preventDefault();
                if (showCreateBox || (showCreateRow && activeIndex === -1)) {
                  onCreateNew?.(trimmedQuery);
                  closeDropdown();
                  return;
                }
                // 검색어가 없으면 Enter 로 아무것도 고르지 않는다(실수 방지).
                if (!trimmedQuery) return;
                if (activeIndex === -1 && showCreateOption) {
                  onChange(trimmedQuery);
                  closeDropdown();
                  return;
                }
                const picked = filteredOptions[Math.min(Math.max(activeIndex, 0), lastIndex)];
                if (picked) {
                  onChange(picked.value);
                  closeDropdown();
                }
              }}
              placeholder={searchPlaceholder}
              className="w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
            />
          </div>
          <ul ref={listRef} className="max-h-56 overflow-y-auto p-1" role="listbox">
            {showCreateBox && (
              <li className="flex flex-col items-center gap-2 px-2 py-3 text-center text-sm">
                {similarOptions.length > 0 && (
                  <div className="flex w-full flex-col gap-1 rounded-md border bg-muted/40 p-2 text-left">
                    <span className="text-xs font-medium text-muted-foreground">혹시 이 항목인가요?</span>
                    {similarOptions.map((option) => (
                      <button
                        key={option.value}
                        type="button"
                        onClick={() => {
                          onPickSimilar?.(option.value, trimmedQuery, addAlias);
                          closeDropdown();
                        }}
                        className="flex flex-col rounded-sm px-2 py-1 text-left hover:bg-accent"
                      >
                        <span className="truncate">{option.label}</span>
                        {option.description && (
                          <span className="truncate text-xs text-muted-foreground">{option.description}</span>
                        )}
                      </button>
                    ))}
                    <label className="mt-1 flex items-center gap-1.5 px-2 text-xs text-muted-foreground">
                      <input
                        type="checkbox"
                        className="size-3.5"
                        checked={addAlias}
                        onChange={(e) => setAddAlias(e.target.checked)}
                      />
                      &quot;{trimmedQuery}&quot; 을(를) 별칭으로 추가 — 다음부터 바로 찾아져요
                    </label>
                  </div>
                )}
                <span>
                  <b>&quot;{trimmedQuery}&quot;</b> — {createPrompt}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    onCreateNew?.(trimmedQuery);
                    closeDropdown();
                  }}
                  className="inline-flex h-9 items-center gap-1 rounded-md bg-primary px-3 font-medium text-primary-foreground hover:bg-primary/90"
                >
                  <Plus className="size-4" /> 등록하기
                </button>
              </li>
            )}
            {showCreateRow && (
              <li data-index={-1}>
                <button
                  type="button"
                  onClick={() => {
                    onCreateNew?.(trimmedQuery);
                    closeDropdown();
                  }}
                  onMouseEnter={() => setActiveIndex(-1)}
                  title={createPrompt}
                  className={cn(
                    "flex w-full items-center gap-2 rounded-sm border-b px-2 py-1.5 text-left text-sm text-primary hover:bg-accent",
                    activeIndex === -1 && "bg-accent"
                  )}
                >
                  <Plus className="size-4 shrink-0" />
                  <span className="truncate">
                    &quot;{trimmedQuery}&quot; 새로 등록하기
                  </span>
                </button>
              </li>
            )}
            {filteredOptions.length === 0 && !showCreateOption && !showCreateNew && (
              <li className="px-2 py-3 text-center text-sm text-muted-foreground">
                {emptyMessage}
              </li>
            )}
            {showCreateOption && (
              <li data-index={-1}>
                <button
                  type="button"
                  onClick={() => {
                    onChange(trimmedQuery);
                    closeDropdown();
                  }}
                  onMouseEnter={() => setActiveIndex(-1)}
                  className={cn(
                    "flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm text-primary hover:bg-accent",
                    trimmedQuery && activeIndex === -1 && "bg-accent"
                  )}
                >
                  <Plus className="size-4 shrink-0" />
                  <span className="truncate">&quot;{trimmedQuery}&quot; 새로 추가</span>
                </button>
              </li>
            )}
            {filteredOptions.map((option, index) => (
              <React.Fragment key={option.value}>
              {!trimmedQuery && option.group && option.group !== filteredOptions[index - 1]?.group && (
                <li className="px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground" aria-hidden>
                  {option.group}
                </li>
              )}
              <li data-index={index}>
                <button
                  type="button"
                  role="option"
                  aria-selected={option.value === value}
                  onClick={() => {
                    onChange(option.value);
                    closeDropdown();
                  }}
                  onMouseEnter={() => setActiveIndex(index)}
                  className={cn(
                    "flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent hover:text-accent-foreground",
                    option.value === value && "bg-accent/60",
                    trimmedQuery && activeIndex === index && "bg-accent text-accent-foreground"
                  )}
                >
                  <Check
                    className={cn(
                      "size-4 shrink-0",
                      option.value === value ? "opacity-100" : "opacity-0"
                    )}
                  />
                  <span className="flex min-w-0 flex-col">
                    <span
                      className={cn("truncate", option.danger && "font-medium text-rose-600 dark:text-rose-400")}
                      title={option.label}
                    >
                      {option.label}
                    </span>
                    {option.description && (
                      <span
                        className={cn(
                          "truncate text-xs",
                          option.danger ? "text-rose-600 dark:text-rose-400" : "text-muted-foreground"
                        )}
                        title={option.description}
                      >
                        {option.description}
                      </span>
                    )}
                    {aliasHit.has(option.value) && (
                      <span className="truncate text-xs text-primary">별칭: {aliasHit.get(option.value)}</span>
                    )}
                  </span>
                </button>
              </li>
              </React.Fragment>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
