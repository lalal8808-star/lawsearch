import { describe, expect, it } from "vitest";
import { notificationHref } from "./law-links";

describe("notificationHref", () => {
    it("maps old in-app law links to the law.go.kr source", () => {
        expect(notificationHref("/laws/detail/292277")).toBe("https://www.law.go.kr/LSW/lsInfoP.do?lsiSeq=292277");
    });

    it("keeps law.go.kr links and drops anything else", () => {
        const source = "https://www.law.go.kr/LSW/lsInfoP.do?lsiSeq=292277&efYd=20261201";
        expect(notificationHref(source)).toBe(source);
        expect(notificationHref("https://evil.example/law")).toBeNull();
        expect(notificationHref("javascript:alert(1)")).toBeNull();
        expect(notificationHref("")).toBeNull();
    });
});
