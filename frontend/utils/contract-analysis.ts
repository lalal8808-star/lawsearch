// 계약서 분석 결과(모델이 만든 JSON)를 저장·표시용으로 정리한다.
// 서버 라우트(/api/analyze)와 브라우저(저장 재시도) 양쪽에서 쓴다.

export type ToxicClause = { clause: string; reason: string; suggestion: string };

export type ContractAnalysis = {
    document_type: string;
    risk_level: string;
    toxic_clauses: ToxicClause[];
    missing_items: string[];
    overall_opinion: string;
};

export const ANALYSIS_TAG = "계약서 분석";

const MAX_FIELD_CHARS = 4000;
const MAX_LIST_ITEMS = 40;

const text = (value: unknown, limit = MAX_FIELD_CHARS) =>
    (typeof value === "string" ? value : typeof value === "number" ? String(value) : "").trim().slice(0, limit);

/** 위험도는 화면이 고/중/저로 색을 나누므로 흔한 표기를 맞춘다. 모르는 값은 그대로 둔다. */
function riskLevel(value: unknown): string {
    const raw = text(value, 20);
    if (/^(고|높음|상|high)/i.test(raw)) return "고";
    if (/^(중|보통|middle|medium)/i.test(raw)) return "중";
    if (/^(저|낮음|하|low)/i.test(raw)) return "저";
    return raw;
}

/** 모델 응답을 정해진 모양으로 맞춘다. 객체가 아니면 null. */
export function normalizeAnalysis(raw: unknown): ContractAnalysis | null {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const source = raw as Record<string, unknown>;
    const clauses = Array.isArray(source.toxic_clauses) ? source.toxic_clauses : [];
    const missing = Array.isArray(source.missing_items) ? source.missing_items : [];
    return {
        document_type: text(source.document_type, 200),
        risk_level: riskLevel(source.risk_level),
        toxic_clauses: clauses
            .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
            .map((item) => ({ clause: text(item.clause), reason: text(item.reason), suggestion: text(item.suggestion) }))
            .filter((item) => item.clause || item.reason || item.suggestion)
            .slice(0, MAX_LIST_ITEMS),
        missing_items: missing.map((item) => text(item, 1000)).filter(Boolean).slice(0, MAX_LIST_ITEMS),
        overall_opinion: text(source.overall_opinion, 20000),
    };
}

/** 모델 출력에서 JSON 본문을 꺼낸다(코드 블록으로 감싼 경우 포함). 실패하면 null. */
export function parseAnalysisText(output: string): ContractAnalysis | null {
    let body = (output || "").trim();
    const fenced = body.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced) body = fenced[1].trim();
    if (!body.startsWith("{")) {
        const start = body.indexOf("{");
        const end = body.lastIndexOf("}");
        if (start < 0 || end <= start) return null;
        body = body.slice(start, end + 1);
    }
    try {
        return normalizeAnalysis(JSON.parse(body));
    } catch {
        return null;
    }
}

/** 히스토리 목록에 보이는 질의 문구. */
export function analysisReportQuery(fileName: string, description?: string | null): string {
    const name = (fileName || "업로드한 문서").trim();
    const note = (description || "").trim();
    return `${ANALYSIS_TAG} · ${name}${note ? ` — ${note}` : ""}`.slice(0, 2000);
}

/**
 * 히스토리 검색·미리보기·보고서 후속 질문의 맥락으로 쓰는 본문.
 * 첫 줄은 목록 미리보기에 그대로 보이므로 요약 한 줄로 둔다.
 */
export function analysisToMarkdown(analysis: ContractAnalysis): string {
    const summary = [
        analysis.document_type || "계약서",
        analysis.risk_level ? `위험도 ${analysis.risk_level}` : "",
        `독소 조항 ${analysis.toxic_clauses.length}건`,
        `누락 항목 ${analysis.missing_items.length}건`,
    ].filter(Boolean).join(" · ");
    const lines = [summary, ""];
    if (analysis.toxic_clauses.length) {
        lines.push("## 독소 조항", "");
        analysis.toxic_clauses.forEach((item, index) => {
            lines.push(`### ${index + 1}. ${item.clause || "조항"}`);
            if (item.reason) lines.push(`- 위험한 이유: ${item.reason}`);
            if (item.suggestion) lines.push(`- 수정 제안: ${item.suggestion}`);
            lines.push("");
        });
    }
    if (analysis.missing_items.length) {
        lines.push("## 누락된 필수 항목", "", ...analysis.missing_items.map((item) => `- ${item}`), "");
    }
    if (analysis.overall_opinion) lines.push("## 종합 의견", "", analysis.overall_opinion, "");
    return lines.join("\n").trim();
}
