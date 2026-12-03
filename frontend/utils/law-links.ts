const LAW_GO_KR_LAW_URL = "https://www.law.go.kr/LSW/lsInfoP.do";

/**
 * 법령 개정 알림의 바로가기 주소. 예전 알림은 사이트에 없는 `/laws/detail/{법령일련번호}`를
 * 담고 있어 국가법령정보센터 원문 주소로 바꾼다. 법제처 원문 외의 외부 주소는 열지 않는다.
 */
export function notificationHref(link?: string | null): string | null {
    if (!link) return null;
    const legacy = link.match(/^\/laws\/detail\/(\d+)\/?$/);
    if (legacy) return `${LAW_GO_KR_LAW_URL}?lsiSeq=${legacy[1]}`;
    try {
        const url = new URL(link);
        return url.protocol === "https:" && url.hostname === "www.law.go.kr" ? url.toString() : null;
    } catch {
        return null;
    }
}
