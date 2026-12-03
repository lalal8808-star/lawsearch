// 사실관계 입력 도우미.
// 자유롭게 쓰는 대신 칸을 채우면, 보고서 생성에 필요한 사실관계를 빠짐없이 담은 질의문으로 정리한다.
// 사용은 선택이며, 만든 질의문은 입력창에서 고쳐 쓸 수 있다.

export type FactSheet = {
    question: string;
    category: string;
    ourSide: string;
    counterparty: string;
    contractName: string;
    contractDate: string;
    contractAmount: string;
    timeline: string;
    documents: string[];
    goal: string;
};

export const FACT_SHEET_PREFIX = "jonglaw_fact_sheet:";
export const factSheetKey = (userKey: string) => `${FACT_SHEET_PREFIX}${userKey || "anonymous"}`;

export const CATEGORY_OPTIONS = [
    "공사대금·기성",
    "하도급",
    "계약 해제·해지",
    "지체상금·손해배상",
    "하자담보",
    "설계변경·물가변동",
    "산업안전·중대재해",
    "노무·임금",
    "기타",
] as const;

export const SIDE_OPTIONS = ["발주자", "원도급사", "하도급사", "자재·장비업체", "근로자", "개인"] as const;

export const DOCUMENT_OPTIONS = [
    "계약서",
    "변경계약서",
    "견적서·내역서",
    "기성확인서·검수서",
    "세금계산서",
    "내용증명",
    "공문·회의록",
    "메일·메신저",
    "사진·영상",
] as const;

export const FIELD_LIMITS: Record<Exclude<keyof FactSheet, "documents">, number> = {
    question: 2000,
    category: 30,
    ourSide: 60,
    counterparty: 200,
    contractName: 200,
    contractDate: 60,
    contractAmount: 100,
    timeline: 8000,
    goal: 500,
};

export function emptyFactSheet(): FactSheet {
    return {
        question: "", category: "", ourSide: "", counterparty: "", contractName: "",
        contractDate: "", contractAmount: "", timeline: "", documents: [], goal: "",
    };
}

export function isFactSheetEmpty(sheet: FactSheet): boolean {
    return Object.entries(sheet).every(([, value]) => Array.isArray(value) ? value.length === 0 : !String(value).trim());
}

/** 저장된 값을 읽는다. 모르는 값·깨진 값은 버린다. */
export function parseFactSheet(raw: string | null): FactSheet {
    const sheet = emptyFactSheet();
    try {
        const parsed = JSON.parse(raw || "null");
        if (!parsed || typeof parsed !== "object") return sheet;
        for (const [field, limit] of Object.entries(FIELD_LIMITS) as [keyof typeof FIELD_LIMITS, number][]) {
            if (typeof parsed[field] === "string") sheet[field] = parsed[field].slice(0, limit);
        }
        if (Array.isArray(parsed.documents)) {
            sheet.documents = parsed.documents.filter((item: unknown) => typeof item === "string" && item.trim()).slice(0, 20);
        }
    } catch {
        // 깨진 값은 빈 양식으로 시작한다.
    }
    return sheet;
}

/**
 * 칸에 적은 내용을 질의문으로 정리한다. 첫 줄은 검토 요청 사항이다
 * (히스토리 목록과 보고서의 질의 칸에 그대로 보이므로).
 */
export function composeFactQuery(sheet: FactSheet): string {
    const value = (field: keyof typeof FIELD_LIMITS) => sheet[field].trim();
    const facts: string[] = [];
    if (value("category")) facts.push(`- 검토 유형: ${value("category")}`);
    const parties = [
        value("ourSide") ? `우리 측 ${value("ourSide")}` : "",
        value("counterparty") ? `상대방 ${value("counterparty")}` : "",
    ].filter(Boolean);
    if (parties.length) facts.push(`- 당사자: ${parties.join(", ")}`);
    const contract = [
        value("contractName"),
        value("contractDate") ? `${value("contractDate")} 체결` : "",
        value("contractAmount"),
    ].filter(Boolean);
    if (contract.length) facts.push(`- 계약: ${contract.join(" / ")}`);
    const documents = sheet.documents.map((item) => item.trim()).filter(Boolean);
    if (documents.length) facts.push(`- 보유 자료: ${documents.join(", ")}`);

    const blocks = [value("question")];
    if (facts.length) blocks.push(["[사실관계]", ...facts].join("\n"));
    if (value("timeline")) blocks.push(`[경과]\n${value("timeline")}`);
    if (value("goal")) blocks.push(`[원하는 결과]\n${value("goal")}`);
    return blocks.filter(Boolean).join("\n\n");
}

const COMPOSED_BLOCK = /\n\n\[(?:사실관계|경과|원하는 결과)\]\n/;

/**
 * 입력창에 이미 적힌 질의에서 검토 요청 사항으로 쓸 부분을 꺼낸다.
 * 도우미로 정리한 질의면 앞의 요청 사항만, 직접 쓴 질의면 전체를 쓴다.
 */
export function questionFromQuery(text: string): string {
    return text.split(COMPOSED_BLOCK)[0].trim().slice(0, FIELD_LIMITS.question);
}
