"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Archive, Check, CheckCircle2, Copy, CornerDownLeft, FileText, Loader2, Trash2, Unplug } from "lucide-react";
import api from "@/utils/api";
import { useAuth } from "@/context/AuthContext";
import { LOAD_QUERY_EVENT, ServerJob, VaultItem, vaultItems, withoutItem } from "@/utils/query-vault";
import { useQueryVault, vaultUserKey } from "@/utils/use-query-vault";

const COLLAPSED_COUNT = 6;

const STATE_META: Record<VaultItem["state"], { label: string; chip: string; Icon: typeof Loader2; fallbackNote?: string }> = {
    sending: { label: "생성 중", chip: "bg-accent/10 text-accent border-accent/25", Icon: Loader2 },
    interrupted: {
        label: "중단됨",
        chip: "bg-amber-500/10 text-amber-700 border-amber-500/25",
        Icon: Unplug,
        fallbackNote: "응답을 받기 전에 창이 닫혔거나 연결이 끊겼습니다.",
    },
    failed: { label: "실패", chip: "bg-red-500/[0.08] text-red-700 border-red-500/20", Icon: AlertTriangle },
    done: { label: "완료", chip: "bg-emerald-600/[0.08] text-emerald-700 border-emerald-600/20", Icon: CheckCircle2 },
};

const timeFormat = new Intl.DateTimeFormat("ko-KR", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

/** 보낸 법률 검토 질의를 결과와 함께 보여 주고, 실패·중단된 질의를 입력창에 다시 불러오게 한다. */
export default function QueryVault() {
    const { user } = useAuth();
    const ownerKey = vaultUserKey(user);
    const { vault, update } = useQueryVault(ownerKey);
    // 서버 기록은 불러온 계정의 것만 쓴다(로그아웃·계정 전환 직후 남은 목록을 보이지 않게).
    const [server, setServer] = useState<{ owner: string; jobs: ServerJob[] }>({ owner: "", jobs: [] });
    const [refreshTick, setRefreshTick] = useState(0);
    const [now, setNow] = useState(() => Date.now());
    const [expanded, setExpanded] = useState(false);
    const [copiedKey, setCopiedKey] = useState<string | null>(null);

    // 다른 기기에서 보냈거나 이 기기의 저장소가 비워진 경우를 위해 서버의 최근 작업도 확인한다.
    useEffect(() => {
        if (!user) return;
        let active = true;
        api.get("/jobs", { params: { limit: 20, summary: true } })
            .then((res) => {
                if (active) setServer({ owner: ownerKey, jobs: Array.isArray(res.data?.items) ? res.data.items : [] });
            })
            .catch(() => { /* 서버 기록을 못 가져와도 이 기기에 저장된 질의는 그대로 보여 준다. */ });
        return () => { active = false; };
    }, [user, ownerKey, refreshTick]);

    useEffect(() => {
        const refresh = () => setRefreshTick((tick) => tick + 1);
        const onVisible = () => { if (document.visibilityState === "visible") refresh(); };
        window.addEventListener("report-generated", refresh);
        document.addEventListener("visibilitychange", onVisible);
        return () => {
            window.removeEventListener("report-generated", refresh);
            document.removeEventListener("visibilitychange", onVisible);
        };
    }, []);

    // '생성 중'이 오래되면 '중단됨'으로 바뀌도록 시각을 갱신한다.
    useEffect(() => {
        const timer = window.setInterval(() => setNow(Date.now()), 30000);
        return () => window.clearInterval(timer);
    }, []);

    const signedIn = Boolean(user);
    const items = useMemo(
        () => vaultItems(vault, signedIn && server.owner === ownerKey ? server.jobs : [], now),
        [vault, signedIn, server, ownerKey, now],
    );
    if (items.length === 0) return null;

    const visible = expanded ? items : items.slice(0, COLLAPSED_COUNT);
    const openCount = items.filter((item) => item.state === "failed" || item.state === "interrupted").length;

    const loadIntoInput = (item: VaultItem) => {
        window.dispatchEvent(new CustomEvent(LOAD_QUERY_EVENT, { detail: { text: item.text } }));
    };

    const copy = async (item: VaultItem) => {
        try {
            await navigator.clipboard.writeText(item.text);
            setCopiedKey(item.key);
            window.setTimeout(() => setCopiedKey((key) => key === item.key ? null : key), 1500);
        } catch {
            window.prompt("아래 질의를 복사해 주세요.", item.text);
        }
    };

    const remove = (item: VaultItem) => {
        if (item.state !== "done" && !window.confirm("결과를 받지 못한 질의입니다. 보관함에서 지울까요?")) return;
        update((current) => withoutItem(current, item));
    };

    return (
        <section aria-labelledby="query-vault-title" className="bg-card border border-border p-5 sm:p-6 shadow-[0_10px_30px_rgba(42,37,29,0.045)]">
            <div className="flex flex-wrap items-end justify-between gap-3 mb-4">
                <div className="flex items-start gap-3">
                    <div className="w-9 h-9 shrink-0 bg-secondary/[0.055] rounded-lg flex items-center justify-center">
                        <Archive className="text-accent" size={17} />
                    </div>
                    <div>
                        <div className="editorial-eyebrow">Query Vault</div>
                        <h2 id="query-vault-title" className="editorial-serif text-lg font-semibold text-secondary tracking-tight leading-tight mt-0.5">
                            질의 보관함
                        </h2>
                        <p className="text-[11px] text-muted leading-relaxed mt-1">
                            작성한 질의는 이 기기에 자동 보관됩니다. 서버 오류나 연결 끊김으로 보고서가 나오지 않아도 다시 불러올 수 있습니다.
                        </p>
                    </div>
                </div>
                {openCount > 0 && (
                    <span className="text-[10px] font-bold text-amber-700 bg-amber-500/10 border border-amber-500/20 rounded-full px-2.5 py-1">
                        결과를 받지 못한 질의 {openCount}건
                    </span>
                )}
            </div>

            <ul className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                {visible.map((item) => {
                    const meta = STATE_META[item.state];
                    const note = item.note || meta.fallbackNote;
                    return (
                        <li key={item.key} className={`flex flex-col rounded-[10px] border p-4 ${item.state === "done" ? "border-secondary/[0.08] bg-secondary/[0.02]" : "border-secondary/15 bg-background/60"}`}>
                            <div className="flex items-center justify-between gap-2 mb-2">
                                <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold ${meta.chip}`}>
                                    <meta.Icon size={11} className={item.state === "sending" ? "animate-spin" : ""} />
                                    {meta.label}
                                </span>
                                <span className="text-[10px] text-muted tabular-nums">
                                    {item.source === "server" && <span className="mr-1.5 font-semibold text-secondary/50">서버 기록</span>}
                                    {item.at ? timeFormat.format(item.at) : ""}
                                </span>
                            </div>
                            <p className="text-[12.5px] leading-relaxed text-secondary whitespace-pre-wrap break-words line-clamp-4" title={item.text}>
                                {item.text}
                            </p>
                            {note && item.state !== "done" && (
                                <p className="mt-2 text-[10.5px] leading-snug text-muted line-clamp-2">{note}</p>
                            )}
                            <div className="mt-auto pt-3 flex items-center gap-1.5">
                                {item.state !== "sending" && (
                                    <button
                                        type="button"
                                        onClick={() => loadIntoInput(item)}
                                        className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[11px] font-bold transition-colors ${item.state === "done" ? "border border-secondary/15 text-secondary hover:bg-secondary/5" : "bg-secondary text-white hover:bg-secondary/90"}`}
                                    >
                                        <CornerDownLeft size={13} /> 입력창에 불러오기
                                    </button>
                                )}
                                {item.reportId && (
                                    <a
                                        href={`/report?id=${item.reportId}`}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-secondary/15 px-3 text-[11px] font-bold text-secondary hover:bg-secondary/5"
                                    >
                                        <FileText size={13} /> 보고서
                                    </a>
                                )}
                                <div className="ml-auto flex items-center">
                                    <button type="button" onClick={() => copy(item)} aria-label="질의 복사" title="복사" className="p-2 rounded-lg text-muted hover:text-secondary hover:bg-secondary/5">
                                        {copiedKey === item.key ? <Check size={14} className="text-emerald-700" /> : <Copy size={14} />}
                                    </button>
                                    {item.state !== "sending" && (
                                        <button type="button" onClick={() => remove(item)} aria-label="보관함에서 지우기" title="지우기" className="p-2 rounded-lg text-muted hover:text-red-600 hover:bg-red-500/10">
                                            <Trash2 size={14} />
                                        </button>
                                    )}
                                </div>
                            </div>
                        </li>
                    );
                })}
            </ul>

            {items.length > COLLAPSED_COUNT && (
                <button type="button" onClick={() => setExpanded((value) => !value)} className="mt-3 text-[11px] font-bold text-primary hover:text-secondary">
                    {expanded ? "접기" : `전체 ${items.length}건 보기`}
                </button>
            )}
        </section>
    );
}
