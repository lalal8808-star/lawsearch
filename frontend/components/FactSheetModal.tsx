"use client";

import { useEffect, useRef, useState } from "react";
import { ClipboardList, CornerDownLeft, RotateCcw, X } from "lucide-react";
import {
    CATEGORY_OPTIONS,
    DOCUMENT_OPTIONS,
    FIELD_LIMITS,
    FactSheet,
    SIDE_OPTIONS,
    composeFactQuery,
    emptyFactSheet,
    isFactSheetEmpty,
    parseFactSheet,
    questionFromQuery,
} from "@/utils/fact-sheet";

type FactSheetModalProps = {
    storageKey: string;
    /** 입력창에 이미 적힌 질의. 저장된 요청 사항이 없으면 그것으로 채워 시작한다. */
    initialQuestion?: string;
    onClose: () => void;
    /** 정리한 질의문을 입력창에 넣는다. 넣었으면 true(사용자가 덮어쓰기를 취소하면 false). */
    onInsert: (text: string) => boolean;
};

function readSheet(key: string): FactSheet {
    try {
        return parseFactSheet(window.localStorage.getItem(key));
    } catch {
        return emptyFactSheet();
    }
}

function persistSheet(key: string, sheet: FactSheet) {
    try {
        if (isFactSheetEmpty(sheet)) window.localStorage.removeItem(key);
        else window.localStorage.setItem(key, JSON.stringify(sheet));
    } catch {
        // 저장이 막힌 브라우저에서는 창을 닫을 때까지만 유지된다.
    }
}

const inputClass = "w-full rounded-lg border border-border bg-white/70 px-3 py-2 text-[13px] text-secondary placeholder:text-secondary/35 focus:outline-none focus:border-accent/60 focus:ring-2 focus:ring-accent/20";
const labelClass = "block text-[11.5px] font-bold text-secondary mb-1.5";

function Chip({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: React.ReactNode }) {
    return (
        <button
            type="button"
            aria-pressed={selected}
            onClick={onClick}
            className={`rounded-full border px-3 py-1 text-[11.5px] font-semibold transition-colors ${selected ? "border-secondary bg-secondary text-white" : "border-border bg-white/60 text-secondary/80 hover:border-accent/50 hover:text-secondary"}`}
        >
            {children}
        </button>
    );
}

/** 사실관계를 칸별로 받아 검토 질의문으로 정리한다. 내용은 입력하는 대로 이 기기에 저장된다. */
export default function FactSheetModal({ storageKey, initialQuestion = "", onClose, onInsert }: FactSheetModalProps) {
    const [sheet, setSheet] = useState<FactSheet>(() => {
        const stored = readSheet(storageKey);
        const seed = questionFromQuery(initialQuestion);
        return stored.question.trim() || !seed ? stored : { ...stored, question: seed };
    });
    const [showMissingQuestion, setShowMissingQuestion] = useState(false);
    const dialogRef = useRef<HTMLDivElement>(null);
    const questionRef = useRef<HTMLTextAreaElement>(null);

    const update = (patch: Partial<FactSheet>) => {
        const next = { ...sheet, ...patch };
        setSheet(next);
        persistSheet(storageKey, next);
    };

    // 처음 열 때만 요청 사항 칸에 커서를 둔다(뒤 화면이 다시 그려져도 커서를 옮기지 않는다).
    useEffect(() => {
        const question = questionRef.current;
        if (!question) return;
        question.focus();
        question.setSelectionRange(question.value.length, question.value.length);
    }, []);

    useEffect(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === "Escape") {
                onClose();
                return;
            }
            // 대화상자 안에서만 탭 이동이 돌게 한다.
            if (event.key !== "Tab" || !dialogRef.current) return;
            const focusable = Array.from(dialogRef.current.querySelectorAll<HTMLElement>("button:not([disabled]), input, textarea, summary"));
            if (focusable.length === 0) return;
            const first = focusable[0];
            const last = focusable[focusable.length - 1];
            if (event.shiftKey && document.activeElement === first) {
                event.preventDefault();
                last.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault();
                first.focus();
            }
        };
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, [onClose]);

    const composed = composeFactQuery(sheet);
    const hasQuestion = Boolean(sheet.question.trim());

    const insert = () => {
        if (!hasQuestion) {
            setShowMissingQuestion(true);
            questionRef.current?.focus();
            return;
        }
        if (onInsert(composed)) onClose();
    };

    const reset = () => {
        if (!isFactSheetEmpty(sheet) && !window.confirm("적은 내용을 모두 지우고 새로 작성할까요?")) return;
        update(emptyFactSheet());
        setShowMissingQuestion(false);
        questionRef.current?.focus();
    };

    const toggleDocument = (item: string) => {
        update({ documents: sheet.documents.includes(item) ? sheet.documents.filter((doc) => doc !== item) : [...sheet.documents, item] });
    };

    return (
        <div className="fixed inset-0 z-[70] flex items-end justify-center sm:items-center sm:px-4">
            <div className="absolute inset-0 bg-secondary/40 backdrop-blur-sm" onClick={onClose} aria-hidden="true" />
            <div
                ref={dialogRef}
                role="dialog"
                aria-modal="true"
                aria-labelledby="fact-sheet-title"
                className="relative flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-[18px] border border-border bg-card text-secondary shadow-[0_30px_90px_rgba(23,34,57,0.25)] sm:max-w-2xl sm:rounded-[18px]"
            >
                <div className="flex items-start justify-between gap-4 border-b border-secondary/10 bg-secondary/[0.02] px-5 py-4 sm:px-7 sm:py-5">
                    <div className="flex items-start gap-3">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-accent/15 bg-accent/10">
                            <ClipboardList className="text-accent" size={19} />
                        </div>
                        <div>
                            <h2 id="fact-sheet-title" className="editorial-serif text-xl font-semibold tracking-tight text-secondary">사실관계 입력 도우미</h2>
                            <p className="mt-1 text-[11.5px] leading-relaxed text-muted">
                                칸을 채우면 검토 질의로 정리해 드립니다. 검토 요청 사항만 필수이고 나머지는 아는 만큼만 적으면 됩니다.
                            </p>
                        </div>
                    </div>
                    <button type="button" onClick={onClose} aria-label="닫기" className="rounded-full p-2 text-muted transition-colors hover:bg-secondary/5">
                        <X size={20} />
                    </button>
                </div>

                <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5 custom-scrollbar sm:px-7">
                    <div>
                        <label htmlFor="fact-question" className={labelClass}>
                            검토 요청 사항 <span className="text-red-600">*</span>
                        </label>
                        <textarea
                            id="fact-question"
                            ref={questionRef}
                            rows={3}
                            maxLength={FIELD_LIMITS.question}
                            value={sheet.question}
                            onChange={(event) => update({ question: event.target.value })}
                            placeholder="예: 미지급 기성금에 대해 지연이자와 발주자 직접지급을 청구할 수 있는지 검토해 주세요."
                            aria-invalid={showMissingQuestion && !hasQuestion}
                            aria-describedby={showMissingQuestion && !hasQuestion ? "fact-question-error" : undefined}
                            className={`${inputClass} resize-y leading-relaxed`}
                        />
                        {showMissingQuestion && !hasQuestion && (
                            <p id="fact-question-error" className="mt-1 text-[11px] font-semibold text-red-600">무엇을 검토받고 싶은지 적어 주세요.</p>
                        )}
                    </div>

                    <fieldset>
                        <legend className={labelClass}>검토 유형</legend>
                        <div className="flex flex-wrap gap-1.5">
                            {CATEGORY_OPTIONS.map((option) => (
                                <Chip key={option} selected={sheet.category === option} onClick={() => update({ category: sheet.category === option ? "" : option })}>
                                    {option}
                                </Chip>
                            ))}
                        </div>
                    </fieldset>

                    <fieldset className="space-y-3">
                        <legend className={labelClass}>당사자</legend>
                        <div>
                            <div className="mb-1.5 flex flex-wrap gap-1.5" role="group" aria-label="우리 측 빠른 선택">
                                {SIDE_OPTIONS.map((option) => (
                                    <Chip key={option} selected={sheet.ourSide === option} onClick={() => update({ ourSide: sheet.ourSide === option ? "" : option })}>
                                        {option}
                                    </Chip>
                                ))}
                            </div>
                            <input
                                aria-label="우리 측"
                                maxLength={FIELD_LIMITS.ourSide}
                                value={sheet.ourSide}
                                onChange={(event) => update({ ourSide: event.target.value })}
                                placeholder="우리 측 지위 (위에서 고르거나 직접 입력)"
                                className={inputClass}
                            />
                        </div>
                        <input
                            aria-label="상대방"
                            maxLength={FIELD_LIMITS.counterparty}
                            value={sheet.counterparty}
                            onChange={(event) => update({ counterparty: event.target.value })}
                            placeholder="상대방 (예: (주)한빛건설, 원사업자)"
                            className={inputClass}
                        />
                    </fieldset>

                    <fieldset>
                        <legend className={labelClass}>계약</legend>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                            <input aria-label="계약명·공사명" maxLength={FIELD_LIMITS.contractName} value={sheet.contractName} onChange={(event) => update({ contractName: event.target.value })} placeholder="계약명·공사명" className={inputClass} />
                            <input aria-label="계약일" maxLength={FIELD_LIMITS.contractDate} value={sheet.contractDate} onChange={(event) => update({ contractDate: event.target.value })} placeholder="계약일 (예: 2026-03-02)" className={inputClass} />
                            <input aria-label="계약금액" maxLength={FIELD_LIMITS.contractAmount} value={sheet.contractAmount} onChange={(event) => update({ contractAmount: event.target.value })} placeholder="계약금액 (예: 12억 원)" className={inputClass} />
                        </div>
                    </fieldset>

                    <div>
                        <label htmlFor="fact-timeline" className={labelClass}>경과 사실</label>
                        <textarea
                            id="fact-timeline"
                            rows={4}
                            maxLength={FIELD_LIMITS.timeline}
                            value={sheet.timeline}
                            onChange={(event) => update({ timeline: event.target.value })}
                            placeholder={"날짜순으로 한 줄씩 적어 주세요.\n2026.05.31 3회차 기성 3억 원 청구\n2026.08.01 지급기한 경과, 미지급"}
                            className={`${inputClass} resize-y leading-relaxed`}
                        />
                    </div>

                    <fieldset>
                        <legend className={labelClass}>보유 자료</legend>
                        <div className="flex flex-wrap gap-1.5">
                            {DOCUMENT_OPTIONS.map((option) => (
                                <Chip key={option} selected={sheet.documents.includes(option)} onClick={() => toggleDocument(option)}>
                                    {option}
                                </Chip>
                            ))}
                        </div>
                    </fieldset>

                    <div>
                        <label htmlFor="fact-goal" className={labelClass}>원하는 결과</label>
                        <input
                            id="fact-goal"
                            maxLength={FIELD_LIMITS.goal}
                            value={sheet.goal}
                            onChange={(event) => update({ goal: event.target.value })}
                            placeholder="예: 청구 가능 여부, 청구 금액 산정, 진행 절차"
                            className={inputClass}
                        />
                    </div>

                    <details className="rounded-lg border border-secondary/10 bg-secondary/[0.025] px-3 py-2">
                        <summary className="cursor-pointer text-[11.5px] font-bold text-secondary/80">정리된 질의 미리보기</summary>
                        <pre className="mt-2 whitespace-pre-wrap break-words font-sans text-[12px] leading-relaxed text-secondary/85">
                            {composed || "검토 요청 사항을 적으면 여기에 정리됩니다."}
                        </pre>
                    </details>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-secondary/10 bg-secondary/[0.02] px-5 py-3.5 sm:px-7">
                    <button type="button" onClick={reset} className="inline-flex items-center gap-1.5 text-[11.5px] font-bold text-muted transition-colors hover:text-secondary">
                        <RotateCcw size={13} /> 새로 작성
                    </button>
                    <span className="hidden text-[10.5px] text-muted sm:block">적은 내용은 이 기기에 자동 저장됩니다</span>
                    <div className="ml-auto flex items-center gap-2">
                        <button type="button" onClick={onClose} className="h-9 rounded-lg border border-secondary/15 px-3.5 text-[12px] font-bold text-secondary hover:bg-secondary/5">
                            닫기
                        </button>
                        <button type="button" onClick={insert} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-secondary px-4 text-[12px] font-bold text-white hover:bg-secondary/90">
                            <CornerDownLeft size={14} /> 질의에 넣기
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
}
