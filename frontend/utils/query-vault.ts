// 법률 검토 질의 보관함.
// 질의는 입력하는 즉시 이 기기(localStorage)에 저장되고, 보낸 뒤에도 보고서가 만들어질 때까지
// 지워지지 않는다. 서버가 멈추거나 연결이 끊기거나 창이 닫혀도 질의문은 남는다.
// 계정별 키에 저장하므로 다른 계정으로 로그인하면 보이지 않는다.

export type VaultStatus = "sending" | "failed" | "done";

export type VaultEntry = {
    id: string;
    text: string;
    createdAt: number;
    updatedAt: number;
    status: VaultStatus;
    jobId?: string;
    reportId?: number;
    note?: string;
};

export type QueryVault = {
    draft: { text: string; savedAt: number } | null;
    entries: VaultEntry[];
    /** 보관함에서 지운 서버 작업 ID. 서버 기록 자체는 남지만 다시 표시하지 않는다. */
    dismissedJobIds: string[];
};

/** 화면에 표시하는 항목. 이 기기의 기록과 서버의 실패 작업을 합친 것이다. */
export type VaultItem = {
    key: string;
    text: string;
    at: number;
    state: "sending" | "interrupted" | "failed" | "done";
    source: "local" | "server";
    entryId?: string;
    jobId?: string;
    reportId?: number;
    note?: string;
};

export type ServerJob = {
    id: string;
    query?: string;
    kind?: string;
    status?: string;
    report_id?: number | null;
    error?: string | null;
    created_at?: string;
    updated_at?: string;
};

type KeyValueStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export const QUERY_VAULT_EVENT = "jonglaw:query-vault";
export const LOAD_QUERY_EVENT = "jonglaw:load-query";
export const QUERY_VAULT_PREFIX = "jonglaw_query_vault:";
/** 사용자가 직접 로그아웃할 때 보낸다. 입력창은 작성 중인 질의를 비우고 다시 저장하지 않는다. */
export const SIGNED_OUT_EVENT = "jonglaw:signed-out";

const MAX_ENTRIES = 12;
const MAX_TEXT_CHARS = 20000;
const MAX_DISMISSED = 50;
// 보고서 생성은 서버에서 최대 5분까지 걸린다. 그보다 오래 '생성 중'이면 창이 닫혔거나 연결이 끊긴 것이다.
export const SENDING_STALE_MS = 6 * 60 * 1000;

export const vaultKey = (userKey: string) => `${QUERY_VAULT_PREFIX}${userKey || "anonymous"}`;

export function emptyVault(): QueryVault {
    return { draft: null, entries: [], dismissedJobIds: [] };
}

function isEntry(value: unknown): value is VaultEntry {
    const entry = value as VaultEntry;
    return Boolean(entry) && typeof entry.id === "string" && typeof entry.text === "string"
        && typeof entry.createdAt === "number" && ["sending", "failed", "done"].includes(entry.status);
}

export function readVault(storage: KeyValueStorage | null, key: string): QueryVault {
    if (!storage) return emptyVault();
    try {
        return parseVault(storage.getItem(key));
    } catch {
        return emptyVault();
    }
}

/** 저장된 문자열을 보관함으로 읽는다. 깨진 값은 빈 보관함으로 본다. */
export function parseVault(raw: string | null): QueryVault {
    try {
        const parsed = JSON.parse(raw || "null");
        if (!parsed || typeof parsed !== "object") return emptyVault();
        const draft = parsed.draft && typeof parsed.draft.text === "string" && parsed.draft.text.trim()
            ? { text: parsed.draft.text, savedAt: Number(parsed.draft.savedAt) || 0 }
            : null;
        const entries = Array.isArray(parsed.entries) ? parsed.entries.filter(isEntry) : [];
        const dismissedJobIds = Array.isArray(parsed.dismissedJobIds)
            ? parsed.dismissedJobIds.filter((id: unknown) => typeof id === "string")
            : [];
        return { draft, entries, dismissedJobIds };
    } catch {
        return emptyVault();
    }
}

/** 저장 공간이 꽉 찼거나 사생활 보호 모드라 저장하지 못하면 false. */
export function writeVault(storage: KeyValueStorage | null, key: string, vault: QueryVault): boolean {
    if (!storage) return false;
    try {
        if (!vault.draft && vault.entries.length === 0 && vault.dismissedJobIds.length === 0) storage.removeItem(key);
        else storage.setItem(key, JSON.stringify(vault));
        return true;
    } catch {
        return false;
    }
}

const clip = (text: string) => text.slice(0, MAX_TEXT_CHARS);
const sameText = (a: string, b: string) => a.trim() === b.trim();

/** 결과를 기다리는 질의는 모두 남기고, 남는 자리만큼 최근 완료 질의를 남긴다. */
function prune(entries: VaultEntry[]): VaultEntry[] {
    const sorted = [...entries].sort((a, b) => b.createdAt - a.createdAt);
    const open = sorted.filter((entry) => entry.status !== "done");
    const done = sorted.filter((entry) => entry.status === "done");
    const kept = new Set([...open, ...done].slice(0, MAX_ENTRIES).map((entry) => entry.id));
    return sorted.filter((entry) => kept.has(entry.id));
}

export function withDraft(vault: QueryVault, text: string, now: number): QueryVault {
    return { ...vault, draft: text.trim() ? { text: clip(text), savedAt: now } : null };
}

/** 질의를 보낼 때 호출한다. 같은 내용의 미완료 기록은 새 기록으로 바꾸고, 입력 초안은 비운다. */
export function withSent(vault: QueryVault, entry: { id: string; text: string; now: number }): QueryVault {
    const next: VaultEntry = {
        id: entry.id, text: clip(entry.text), createdAt: entry.now, updatedAt: entry.now, status: "sending",
    };
    const others = vault.entries.filter((item) => item.status === "done" || !sameText(item.text, entry.text));
    return { ...vault, draft: null, entries: prune([next, ...others]) };
}

export function withEntryUpdate(
    vault: QueryVault,
    id: string,
    patch: Partial<Pick<VaultEntry, "status" | "jobId" | "reportId" | "note">>,
    now: number,
): QueryVault {
    if (!vault.entries.some((entry) => entry.id === id)) return vault;
    return {
        ...vault,
        entries: prune(vault.entries.map((entry) => entry.id === id ? { ...entry, ...patch, updatedAt: now } : entry)),
    };
}

/** 이 기기에서 보낸 뒤 아직 결과를 화면에 띄우지 못한(완료가 아닌) 질의의 서버 작업 ID. */
export function unsettledJobIds(vault: QueryVault): Set<string> {
    return new Set(vault.entries.flatMap((entry) => entry.status !== "done" && entry.jobId ? [entry.jobId] : []));
}

/** 서버 작업 ID로 찾은 미완료 기록을 완료로 바꾼다(새로고침 뒤 서버에 남은 답변을 띄웠을 때). */
export function withJobDone(vault: QueryVault, jobId: string, now: number): QueryVault {
    const entry = vault.entries.find((item) => item.jobId === jobId && item.status !== "done");
    return entry ? withEntryUpdate(vault, entry.id, { status: "done", note: undefined }, now) : vault;
}

export function withoutItem(vault: QueryVault, item: Pick<VaultItem, "source" | "entryId" | "jobId">): QueryVault {
    if (item.source === "server" && item.jobId) {
        const dismissed = [item.jobId, ...vault.dismissedJobIds.filter((id) => id !== item.jobId)].slice(0, MAX_DISMISSED);
        return { ...vault, dismissedJobIds: dismissed };
    }
    return { ...vault, entries: vault.entries.filter((entry) => entry.id !== item.entryId) };
}

function parseServerTime(value?: string): number {
    if (!value) return 0;
    // 백엔드는 시간대 없이 UTC 시각을 준다.
    const normalized = /[zZ]|[+-]\d{2}:?\d{2}$/.test(value) ? value : `${value}Z`;
    const time = Date.parse(normalized);
    return Number.isFinite(time) ? time : 0;
}

/**
 * 이 기기의 기록에 서버에서 실패·취소된 질의를 더해 화면용 목록을 만든다.
 * 서버 기록은 다른 기기에서 보냈거나 이 기기의 저장소가 비워진 경우에도 질의를 되찾게 해 준다.
 */
export function vaultItems(vault: QueryVault, serverJobs: ServerJob[], now: number): VaultItem[] {
    const serverById = new Map(serverJobs.map((job) => [job.id, job]));
    const local: VaultItem[] = vault.entries.map((entry) => {
        const item: VaultItem = {
            key: `local:${entry.id}`,
            text: entry.text,
            at: entry.updatedAt || entry.createdAt,
            state: entry.status === "sending" && now - entry.updatedAt > SENDING_STALE_MS ? "interrupted" : entry.status,
            source: "local",
            entryId: entry.id,
            jobId: entry.jobId,
            reportId: entry.reportId,
            note: entry.note,
        };
        // 창이 닫힌 뒤 서버가 마저 끝냈거나 다른 화면에서 복구·저장한 경우 서버 상태를 따른다.
        const job = entry.status === "done" || !entry.jobId ? undefined : serverById.get(entry.jobId);
        if (job?.report_id) return { ...item, state: "done", reportId: job.report_id, note: undefined };
        if (job?.status === "complete") return { ...item, state: "done", note: undefined };
        if (job && ["queued", "running"].includes(job.status || "") && item.state === "interrupted") {
            return { ...item, state: "sending" };
        }
        return item;
    });
    const knownJobIds = new Set(vault.entries.map((entry) => entry.jobId).filter(Boolean));
    const dismissed = new Set(vault.dismissedJobIds);
    const server: VaultItem[] = serverJobs
        .filter((job) => (job.kind || "consultation") === "consultation"
            && ["error", "cancelled"].includes(job.status || "")
            && !job.report_id
            && typeof job.query === "string" && job.query.trim()
            && !knownJobIds.has(job.id)
            && !dismissed.has(job.id)
            && !vault.entries.some((entry) => sameText(entry.text, job.query as string)))
        .map((job) => ({
            key: `server:${job.id}`,
            text: job.query as string,
            at: parseServerTime(job.updated_at || job.created_at),
            state: "failed" as const,
            source: "server" as const,
            jobId: job.id,
            note: job.status === "cancelled" ? "취소된 질의입니다." : job.error || "생성이 끝나지 않은 질의입니다.",
        }));
    // 결과가 없는 질의(실패·중단·생성 중)를 먼저, 그다음 최근 순으로 보여 준다.
    const rank = (item: VaultItem) => item.state === "done" ? 1 : 0;
    return [...local, ...server].sort((a, b) => rank(a) - rank(b) || b.at - a.at);
}
