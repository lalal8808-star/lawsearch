import { describe, expect, it } from "vitest";
import { composeFactQuery, emptyFactSheet, isFactSheetEmpty, parseFactSheet, questionFromQuery } from "./fact-sheet";

describe("fact sheet", () => {
    it("puts the question first and lists only the facts that were filled in", () => {
        const sheet = {
            ...emptyFactSheet(),
            question: "미지급 기성금에 대해 지연이자와 발주자 직접지급을 청구할 수 있는지 검토해 주세요.",
            category: "공사대금·기성",
            ourSide: "하도급사",
            counterparty: "(주)한빛건설(원사업자)",
            contractName: "○○변전소 전기공사",
            contractDate: "2026-03-02",
            contractAmount: "12억 원(부가세 별도)",
            timeline: "2026.05.31 3회차 기성 3억 원 청구\n2026.08.01 지급기한 경과, 미지급",
            documents: ["계약서", "기성확인서·검수서"],
            goal: "청구 가능 여부, 지연이자 산정, 절차",
        };
        expect(composeFactQuery(sheet)).toBe([
            "미지급 기성금에 대해 지연이자와 발주자 직접지급을 청구할 수 있는지 검토해 주세요.",
            "",
            "[사실관계]",
            "- 검토 유형: 공사대금·기성",
            "- 당사자: 우리 측 하도급사, 상대방 (주)한빛건설(원사업자)",
            "- 계약: ○○변전소 전기공사 / 2026-03-02 체결 / 12억 원(부가세 별도)",
            "- 보유 자료: 계약서, 기성확인서·검수서",
            "",
            "[경과]",
            "2026.05.31 3회차 기성 3억 원 청구",
            "2026.08.01 지급기한 경과, 미지급",
            "",
            "[원하는 결과]",
            "청구 가능 여부, 지연이자 산정, 절차",
        ].join("\n"));
    });

    it("composes just the question when nothing else is filled in", () => {
        expect(composeFactQuery({ ...emptyFactSheet(), question: "  질문만  ", counterparty: "  " })).toBe("질문만");
    });

    it("tells an untouched sheet from a started one", () => {
        expect(isFactSheetEmpty(emptyFactSheet())).toBe(true);
        expect(isFactSheetEmpty({ ...emptyFactSheet(), documents: ["계약서"] })).toBe(false);
        expect(isFactSheetEmpty({ ...emptyFactSheet(), timeline: " " })).toBe(true);
    });

    it("restores a saved sheet and drops unknown or broken values", () => {
        const restored = parseFactSheet(JSON.stringify({ question: "q", documents: ["계약서", 3, ""], unknown: "x", ourSide: 5 }));
        expect(restored).toEqual({ ...emptyFactSheet(), question: "q", documents: ["계약서"] });
        expect(parseFactSheet("{broken")).toEqual(emptyFactSheet());
        expect(parseFactSheet(null)).toEqual(emptyFactSheet());
    });

    it("takes the question part back out of a typed or composed query", () => {
        expect(questionFromQuery("  직접 쓴 질의\n\n둘째 문단  ")).toBe("직접 쓴 질의\n\n둘째 문단");
        const composed = composeFactQuery({ ...emptyFactSheet(), question: "기성금 청구", category: "하도급", goal: "절차" });
        expect(questionFromQuery(composed)).toBe("기성금 청구");
        expect(questionFromQuery("")).toBe("");
    });
});
