import { describe, expect, it } from "vitest";
import { isStructuredReport, pickRecoverableJob, plainAnswer, plainAnswerText, streamingProgress, usagePercent } from "./generation";

describe("isStructuredReport", () => {
    it("trusts an explicit REPORT intent", () => {
        expect(isStructuredReport("짧은 답변", "REPORT")).toBe(true);
    });

    it("recognizes a structured legal report even if intent fallback says CHAT", () => {
        const answer = "## 사건 개요\n내용\n## 법률 분석\n내용\n## 결론\n내용";
        expect(isStructuredReport(answer, "CHAT")).toBe(true);
    });

    it("does not turn ordinary chat into a report", () => {
        expect(isStructuredReport("안녕하세요. 무엇을 도와드릴까요?", "CHAT")).toBe(false);
    });
});

describe("pickRecoverableJob", () => {
    const report = { id: "report-1", intent: "REPORT", result: "## 사건 개요\n내용\n## 결론\n내용", report_id: null };
    const chat = { id: "chat-1", intent: "CHAT", result: "연차휴가는 15일입니다.", report_id: null };
    const none = new Set<string>();

    it("recovers a report that never reached history", () => {
        expect(pickRecoverableJob([report], none)).toEqual({ kind: "report", job: report });
    });

    it("does not bring back a chat answer this device already showed, and keeps looking for an unsaved report", () => {
        expect(pickRecoverableJob([chat], none)).toBeNull();
        expect(pickRecoverableJob([chat, report], none)).toEqual({ kind: "report", job: report });
    });

    it("restores a chat answer this device never got to show", () => {
        expect(pickRecoverableJob([chat, report], new Set(["chat-1"]))).toEqual({ kind: "answer", job: chat });
    });

    it("treats a CHAT-labelled answer written as a report as a report", () => {
        const labelledChat = { ...report, id: "chat-report", intent: "CHAT" };
        expect(pickRecoverableJob([labelledChat], none)).toEqual({ kind: "report", job: labelledChat });
    });

    it("keeps the old default of treating a job without intent as a report", () => {
        const legacy = { id: "legacy", result: "짧은 결과", report_id: null };
        expect(pickRecoverableJob([legacy], none)).toEqual({ kind: "report", job: legacy });
    });

    it("skips saved reports and jobs without a result", () => {
        expect(pickRecoverableJob([
            { ...report, report_id: 7 },
            { id: "running", intent: "REPORT", result: null },
            { id: "blank", intent: "CHAT", result: "   " },
        ], new Set(["blank"]))).toBeNull();
    });
});

describe("plainAnswerText", () => {
    it("drops markdown markers so a chat answer reads as plain text", () => {
        const answer = "### 연차휴가\n**1년 미만** 근로자는 매월 1일씩 생깁니다.\n\n---\n\n- 근로기준법 제60조\n* 출근율 80% 이상\n> 사용자는 1년간 80퍼센트 이상 출근한 근로자에게 15일의 유급휴가를 주어야 한다.";
        expect(plainAnswerText(answer)).toBe(
            "연차휴가\n1년 미만 근로자는 매월 1일씩 생깁니다.\n\n• 근로기준법 제60조\n• 출근율 80% 이상\n사용자는 1년간 80퍼센트 이상 출근한 근로자에게 15일의 유급휴가를 주어야 한다."
        );
    });

    it("keeps hyphens inside text, numbered lists and paragraph breaks", () => {
        const answer = "기준일은 2024-01-01입니다.\r\n\r\n\r\n\r\n1. 신청서 제출\r\n2. 심사 - 30일 이내";
        expect(plainAnswerText(answer)).toBe("기준일은 2024-01-01입니다.\n\n1. 신청서 제출\n2. 심사 - 30일 이내");
    });

    it("returns an empty string for an empty answer", () => {
        expect(plainAnswerText("")).toBe("");
        expect(plainAnswerText("  \n---\n  ")).toBe("");
    });
});

describe("usagePercent", () => {
    it("clamps values to 0-100", () => {
        expect(usagePercent(500, 1000)).toBe(50);
        expect(usagePercent(1200, 1000)).toBe(100);
        expect(usagePercent(0, 1000)).toBe(0);
    });
});

describe("streamingProgress", () => {
    it("starts at the first-chunk stage and rises with received text", () => {
        expect(streamingProgress(0)).toBe(70);
        expect(streamingProgress(1500)).toBeGreaterThan(70);
        expect(streamingProgress(6000)).toBeGreaterThan(streamingProgress(1500));
    });

    it("never reaches the completion stage before the stream ends", () => {
        expect(streamingProgress(1_000_000)).toBe(88);
        expect(streamingProgress(Number.NaN)).toBe(70);
    });
});

describe("plainAnswer", () => {
    it("removes bold and heading marks but keeps lists and other symbols", () => {
        expect(plainAnswer("## 결론\n**건물 소재지** 법원에 신청합니다.\n- 3 * 4 = 12\n1. 민법 #536조"))
            .toBe("결론\n건물 소재지 법원에 신청합니다.\n- 3 * 4 = 12\n1. 민법 #536조");
    });
});
