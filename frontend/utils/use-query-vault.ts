"use client";

import { useCallback, useSyncExternalStore } from "react";
import { QUERY_VAULT_EVENT, QueryVault, emptyVault, parseVault, vaultKey, writeVault } from "./query-vault";

const EMPTY_VAULT = emptyVault();
// 같은 저장 값이면 같은 객체를 돌려줘야 useSyncExternalStore가 불필요하게 다시 그리지 않는다.
const snapshotCache = new Map<string, { raw: string | null; vault: QueryVault }>();
// 저장소를 쓸 수 없는 브라우저(사이트 데이터 차단, 용량 초과)에서는 이 창이 열려 있는 동안만 메모리에 보관한다.
const memoryVaults = new Map<string, QueryVault>();

function browserStorage(): Storage | null {
    try {
        return typeof window === "undefined" ? null : window.localStorage;
    } catch {
        return null;
    }
}

function readSnapshot(key: string): QueryVault {
    const inMemory = memoryVaults.get(key);
    if (inMemory) return inMemory;
    let raw: string | null = null;
    try {
        raw = browserStorage()?.getItem(key) ?? null;
    } catch {
        raw = null;
    }
    const cached = snapshotCache.get(key);
    if (cached && cached.raw === raw) return cached.vault;
    const vault = parseVault(raw);
    snapshotCache.set(key, { raw, vault });
    return vault;
}

function subscribe(onChange: () => void) {
    window.addEventListener(QUERY_VAULT_EVENT, onChange);
    window.addEventListener("storage", onChange); // 다른 탭에서 바뀐 경우
    return () => {
        window.removeEventListener(QUERY_VAULT_EVENT, onChange);
        window.removeEventListener("storage", onChange);
    };
}

const subscribeNothing = () => () => { };

export function vaultUserKey(user: { supabase_id?: string; username?: string } | null | undefined): string {
    return user?.supabase_id || user?.username || "anonymous";
}

/** 입력창과 보관함 목록이 같은 질의 보관함을 보도록 맞춘다. */
export function useQueryVault(userKey: string) {
    const key = vaultKey(userKey);
    const vault = useSyncExternalStore(subscribe, () => readSnapshot(key), () => EMPTY_VAULT);
    // 서버 렌더와 첫 화면 맞추기(hydration)가 끝나 실제 저장 값을 읽었는지.
    const ready = useSyncExternalStore(subscribeNothing, () => true, () => false);

    /** 저장소의 최신 값을 기준으로 바꿔 쓴다(다른 화면이 방금 쓴 내용을 덮지 않도록). */
    const update = useCallback((change: (current: QueryVault) => QueryVault) => {
        const current = readSnapshot(key);
        const next = change(current);
        if (next === current) return current;
        if (memoryVaults.has(key) || !writeVault(browserStorage(), key, next)) memoryVaults.set(key, next);
        window.dispatchEvent(new CustomEvent(QUERY_VAULT_EVENT));
        return next;
    }, [key]);

    /** 호출하는 시점에 저장된 보관함(비동기 콜백에서 렌더 당시의 값 대신 쓴다). */
    const read = useCallback(() => readSnapshot(key), [key]);

    return { vault, update, read, persistOk: !memoryVaults.has(key), ready, key };
}
