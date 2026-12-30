export function isStructuredReport(answer: string, intent?: string): boolean {
    if (intent === "REPORT") return true;
    const headingCount = (answer.match(/(^|\n)#{2,6}\s+\S/g) || []).length;
    const reportKeywords = /(사건\s*개요|법률\s*분석|판례\s*분석|핵심\s*결론|향후\s*조치|법적\s*근거|결론)/;
    return headingCount >= 2 || (headingCount >= 1 && reportKeywords.test(answer));
}

/** 새로고침 뒤 되살릴 후보(백엔드 /jobs?recoverable=true 항목)에서 고르는 데 쓰는 필드. */
export type RecoverableJob = {
    id: string;
    result?: string | null;
    report_id?: number | null;
    intent?: string | null;
};

/**
 * 새로고침 뒤 다시 띄울 작업을 최근 것부터 고른다.
 * - report: 히스토리에 저장되지 않은 보고서. 다시 저장할 수 있게 띄운다.
 *   intent가 CHAT이어도 답변이 구조화된 보고서면 보고서로 본다(intent가 없으면 예전처럼 보고서로 본다).
 * - answer: 보고서가 아닌 일반 답변 중 이 기기에서 아직 띄우지 못한 것(unseenJobIds).
 *   답변을 받는 도중 창이 새로고침되었거나 수신이 끊겨 서버에만 답변이 남은 경우다.
 * 이미 본 일반 답변이나 다른 기기에서 받은 일반 답변은 되살리지 않는다(일반 답변은 저장 대상이 아니다).
 */
export function pickRecoverableJob<T extends RecoverableJob>(
    jobs: readonly T[],
    unseenJobIds: ReadonlySet<string>,
): { kind: "report" | "answer"; job: T } | null {
    for (const job of jobs) {
        if (!job?.id || typeof job.result !== "string" || !job.result.trim() || job.report_id) continue;
        if (job.intent !== "CHAT" || isStructuredReport(job.result, job.intent)) return { kind: "report", job };
        if (unseenJobIds.has(job.id)) return { kind: "answer", job };
    }
    return null;
}

/**
 * 보고서가 아닌 일반 답변을 상태 패널에 글로 보여 주기 위해 마크다운 기호를 걷어 낸다.
 * 보고서 화면과 같은 규칙: 굵게·제목 기호·구분선·인용 기호를 지우고, 줄 앞 목록 기호는 •로 바꾼다.
 * 글 안의 하이픈(2024-01-01, A-B)과 번호 목록(1.)은 그대로 둔다.
 */
export function plainAnswerText(answer: string): string {
    if (!answer) return "";
    return answer
        .replace(/\r\n?/g, "\n")
        .replace(/^[ \t]*([-*_])(?:[ \t]*\1){2,}[ \t]*$/gm, "")
        .replace(/\*\*(.+?)\*\*/g, "$1")
        .replace(/^([ \t]*)#{1,6}(?:[ \t]+|$)/gm, "$1")
        .replace(/^([ \t]*)>[ \t]?/gm, "$1")
        .replace(/^([ \t]*)[-*+][ \t]+/gm, "$1• ")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
}

/**
 * 답변 스트림 수신 중 진행률. 실제로 받은 글자 수에 따라 70%에서 88%로 다가가며,
 * 생성이 끝나기 전에는 88%를 넘지 않는다(완료·저장 단계가 90~100%).
 */
export function streamingProgress(receivedChars: number): number {
    if (!Number.isFinite(receivedChars) || receivedChars <= 0) return 70;
    return Math.min(88, Math.round(70 + 18 * (1 - Math.exp(-receivedChars / 3000))));
}

export function usagePercent(totalTokens: number, tokenLimit: number): number {
    if (!Number.isFinite(totalTokens) || totalTokens <= 0) return 0;
    if (!Number.isFinite(tokenLimit) || tokenLimit <= 0) return 100;
    return Math.min(100, Math.max(0, Math.round(totalTokens / tokenLimit * 100)));
}

/** 글자를 그대로 보여주는 상담창용: 굵게(**)와 제목(#) 기호만 걷어낸다. 저장된 원문은 바꾸지 않는다. */
export function plainAnswer(answer: string): string {
    return answer.replace(/\*\*(.+?)\*\*/g, "$1").replace(/^[ \t]*#{1,6}[ \t]+/gm, "");
}
