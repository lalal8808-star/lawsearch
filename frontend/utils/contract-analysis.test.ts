import { describe, expect, it } from "vitest";
import { analysisReportQuery, analysisToMarkdown, normalizeAnalysis, parseAnalysisText } from "./contract-analysis";

const sample = {
    document_type: "공사도급계약서",
    risk_level: "높음",
    toxic_clauses: [
        { clause: "제12조 지체상금", reason: "상한이 없음", suggestion: "계약금액의 10% 상한" },
        { clause: "", reason: "", suggestion: "" },
        "잘못된 항목",
    ],
    missing_items: ["하자담보 기간", 3, ""],
    overall_opinion: "체결 전 수정이 필요합니다.",
    extra: "버려지는 값",
};

describe("contract analysis", () => {
    it("normalizes the model output into the shape the report view renders", () => {
        expect(normalizeAnalysis(sample)).toEqual({
            document_type: "공사도급계약서",
            risk_level: "고",
            toxic_clauses: [{ clause: "제12조 지체상금", reason: "상한이 없음", suggestion: "계약금액의 10% 상한" }],
            missing_items: ["하자담보 기간", "3"],
            overall_opinion: "체결 전 수정이 필요합니다.",
        });
        expect(normalizeAnalysis([])).toBeNull();
        expect(normalizeAnalysis("text")).toBeNull();
    });

    it("reads JSON wrapped in a code block or surrounded by prose", () => {
        const json = JSON.stringify(sample);
        expect(parseAnalysisText(`\`\`\`json\n${json}\n\`\`\``)?.risk_level).toBe("고");
        expect(parseAnalysisText(`분석 결과입니다.\n${json}\n이상입니다.`)?.document_type).toBe("공사도급계약서");
        expect(parseAnalysisText("JSON이 아닌 답변")).toBeNull();
    });

    it("writes a searchable report body whose first line works as a preview", () => {
        const markdown = analysisToMarkdown(normalizeAnalysis(sample)!);
        expect(markdown.split("\n")[0]).toBe("공사도급계약서 · 위험도 고 · 독소 조항 1건 · 누락 항목 2건");
        expect(markdown).toContain("### 1. 제12조 지체상금");
        expect(markdown).toContain("- 수정 제안: 계약금액의 10% 상한");
        expect(markdown).toContain("## 종합 의견");
    });

    it("labels the history entry with the file name and the user's note", () => {
        expect(analysisReportQuery("도급계약서.pdf", "  지체상금 위주로  ")).toBe("계약서 분석 · 도급계약서.pdf — 지체상금 위주로");
        expect(analysisReportQuery("도급계약서.pdf")).toBe("계약서 분석 · 도급계약서.pdf");
    });
});
