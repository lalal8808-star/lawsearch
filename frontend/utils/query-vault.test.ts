import { describe, expect, it } from "vitest";
import {
    SENDING_STALE_MS,
    emptyVault,
    readVault,
    unsettledJobIds,
    vaultItems,
    vaultKey,
    withDraft,
    withEntryUpdate,
    withJobDone,
    withSent,
    withoutItem,
    writeVault,
} from "./query-vault";

function memoryStorage() {
    const data = new Map<string, string>();
    return {
        data,
        getItem: (key: string) => data.get(key) ?? null,
        setItem: (key: string, value: string) => { data.set(key, value); },
        removeItem: (key: string) => { data.delete(key); },
    };
}

describe("query vault", () => {
    it("keeps the sent query until its report is done", () => {
        let vault = withDraft(emptyVault(), "공사대금 지연이자 청구 가능 여부", 1);
        vault = withSent(vault, { id: "a", text: "공사대금 지연이자 청구 가능 여부", now: 2 });
        expect(vault.draft).toBeNull();
        expect(vault.entries[0]).toMatchObject({ id: "a", status: "sending" });

        vault = withEntryUpdate(vault, "a", { status: "failed", note: "서버 오류" }, 3);
        expect(vaultItems(vault, [], 3)[0]).toMatchObject({ state: "failed", text: "공사대금 지연이자 청구 가능 여부" });

        vault = withEntryUpdate(vault, "a", { status: "done", reportId: 71 }, 4);
        expect(vaultItems(vault, [], 4)[0]).toMatchObject({ state: "done", reportId: 71 });
    });

    it("shows a query still marked as sending after the server time limit as interrupted", () => {
        const vault = withSent(emptyVault(), { id: "a", text: "질의", now: 0 });
        expect(vaultItems(vault, [], SENDING_STALE_MS - 1)[0].state).toBe("sending");
        expect(vaultItems(vault, [], SENDING_STALE_MS + 1)[0].state).toBe("interrupted");
    });

    it("replaces an unfinished copy of the same query when it is sent again", () => {
        let vault = withSent(emptyVault(), { id: "a", text: "같은 질의", now: 1 });
        vault = withEntryUpdate(vault, "a", { status: "failed" }, 2);
        vault = withSent(vault, { id: "b", text: "같은 질의 ", now: 3 });
        expect(vault.entries.map((entry) => entry.id)).toEqual(["b"]);
    });

    it("drops old finished queries first when the vault is full", () => {
        let vault = withSent(emptyVault(), { id: "open", text: "결과 없는 질의", now: 0 });
        vault = withEntryUpdate(vault, "open", { status: "failed" }, 0);
        for (let i = 1; i <= 15; i += 1) {
            vault = withSent(vault, { id: `d${i}`, text: `완료 ${i}`, now: i });
            vault = withEntryUpdate(vault, `d${i}`, { status: "done" }, i);
        }
        expect(vault.entries).toHaveLength(12);
        expect(vault.entries.some((entry) => entry.id === "open")).toBe(true);
        expect(vault.entries.some((entry) => entry.id === "d1")).toBe(false);
    });

    it("adds failed server jobs that this device does not know about", () => {
        let vault = withSent(emptyVault(), { id: "a", text: "이 기기 질의", now: 1 });
        vault = withEntryUpdate(vault, "a", { jobId: "job-a" }, 1);
        const jobs = [
            { id: "job-a", query: "이 기기 질의", status: "error" },
            { id: "job-b", query: "다른 기기 질의", status: "error", error: "작업 중단", updated_at: "2026-12-03T05:00:00" },
            { id: "job-c", query: "완료된 질의", status: "complete", report_id: 9 },
            { id: "job-d", query: "계약서", kind: "analysis", status: "error" },
        ];
        const items = vaultItems(vault, jobs, 2);
        expect(items.map((item) => item.key)).toEqual(["server:job-b", "local:a"]);
        expect(items[0]).toMatchObject({ source: "server", note: "작업 중단", at: Date.parse("2026-12-03T05:00:00Z") });

        vault = withoutItem(vault, items[0]);
        expect(vaultItems(vault, jobs, 2).map((item) => item.key)).toEqual(["local:a"]);
    });

    it("follows the server when a job finished after this window lost track of it", () => {
        let vault = withSent(emptyVault(), { id: "a", text: "질의", now: 0 });
        vault = withEntryUpdate(vault, "a", { jobId: "job-a" }, 0);
        const later = SENDING_STALE_MS + 1;
        expect(vaultItems(vault, [], later)[0].state).toBe("interrupted");
        expect(vaultItems(vault, [{ id: "job-a", status: "complete", report_id: 70 }], later)[0])
            .toMatchObject({ state: "done", reportId: 70 });
        expect(vaultItems(vault, [{ id: "job-a", status: "running" }], later)[0].state).toBe("sending");
    });

    it("lists the server jobs of queries whose result this device has not shown yet", () => {
        let vault = withSent(emptyVault(), { id: "a", text: "보낸 뒤 새로고침된 질의", now: 1 });
        vault = withEntryUpdate(vault, "a", { jobId: "job-a" }, 2);
        vault = withSent(vault, { id: "b", text: "수신이 끊긴 질의", now: 3 });
        vault = withEntryUpdate(vault, "b", { jobId: "job-b", status: "failed", note: "연결 끊김" }, 4);
        vault = withSent(vault, { id: "c", text: "답변을 본 질의", now: 5 });
        vault = withEntryUpdate(vault, "c", { jobId: "job-c", status: "done" }, 6);
        vault = withSent(vault, { id: "d", text: "작업 등록 전 실패한 질의", now: 7 });

        expect([...unsettledJobIds(vault)].sort()).toEqual(["job-a", "job-b"]);
    });

    it("marks the query of a restored answer done and leaves other queries alone", () => {
        let vault = withSent(emptyVault(), { id: "a", text: "질의", now: 1 });
        vault = withEntryUpdate(vault, "a", { jobId: "job-a", status: "failed", note: "연결 끊김" }, 2);

        const restored = withJobDone(vault, "job-a", 3);
        expect(restored.entries[0]).toMatchObject({ id: "a", status: "done", updatedAt: 3 });
        expect(restored.entries[0].note).toBeUndefined();
        expect(withJobDone(restored, "job-a", 4)).toBe(restored);
        expect(withJobDone(vault, "job-unknown", 3)).toBe(vault);
    });

    it("survives a reload and ignores corrupt storage", () => {
        const storage = memoryStorage();
        const key = vaultKey("user-1");
        const vault = withDraft(emptyVault(), "작성 중인 질의", 5);
        expect(writeVault(storage, key, vault)).toBe(true);
        expect(readVault(storage, key).draft?.text).toBe("작성 중인 질의");

        storage.setItem(key, "{not json");
        expect(readVault(storage, key)).toEqual(emptyVault());

        writeVault(storage, key, emptyVault());
        expect(storage.data.has(key)).toBe(false);
    });

    it("reports a failed write instead of throwing", () => {
        const storage = { ...memoryStorage(), setItem: () => { throw new Error("QuotaExceededError"); } };
        expect(writeVault(storage, vaultKey("u"), withDraft(emptyVault(), "질의", 1))).toBe(false);
    });
});
