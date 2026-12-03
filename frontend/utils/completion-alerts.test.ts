import { afterEach, describe, expect, it, vi } from "vitest";
import { announceCompletion, currentAlertState, turnOnCompletionAlerts } from "./completion-alerts";

type Listener = () => void;

function fakeBrowser({ permission = "granted", away = true, userAgent = "Macintosh", pref = true, grantOnRequest = "granted", withNotification = true } = {}) {
    const windowListeners = new Map<string, Set<Listener>>();
    const documentListeners = new Map<string, Set<Listener>>();
    const on = (map: Map<string, Set<Listener>>) => (type: string, fn: Listener) => {
        if (!map.has(type)) map.set(type, new Set());
        map.get(type)!.add(fn);
    };
    const off = (map: Map<string, Set<Listener>>) => (type: string, fn: Listener) => map.get(type)?.delete(fn);
    const storage = new Map<string, string>(pref ? [["jonglaw_completion_alerts", "on"]] : []);
    const created: FakeNotification[] = [];

    class FakeNotification {
        static permission = permission;
        static requestPermission = vi.fn(async () => {
            FakeNotification.permission = grantOnRequest;
            return grantOnRequest;
        });
        onclick: (() => void) | null = null;
        close = vi.fn();
        constructor(public title: string, public options: NotificationOptions) {
            created.push(this);
        }
    }

    const win: Record<string, unknown> = {
        navigator: { userAgent },
        localStorage: {
            getItem: (key: string) => storage.get(key) ?? null,
            setItem: (key: string, value: string) => storage.set(key, value),
            removeItem: (key: string) => storage.delete(key),
        },
        addEventListener: on(windowListeners),
        removeEventListener: off(windowListeners),
        dispatchEvent: vi.fn(),
        focus: vi.fn(),
    };
    if (withNotification) {
        win.Notification = FakeNotification;
        vi.stubGlobal("Notification", FakeNotification);
    }
    const doc = {
        title: "JongLaw AI",
        visibilityState: away ? "hidden" : "visible",
        hasFocus: () => !away,
        addEventListener: on(documentListeners),
        removeEventListener: off(documentListeners),
    };
    vi.stubGlobal("window", win);
    vi.stubGlobal("document", doc);
    const comeBack = () => {
        doc.visibilityState = "visible";
        documentListeners.get("visibilitychange")?.forEach((fn) => fn());
    };
    return { created, storage, win, doc, comeBack, FakeNotification };
}

afterEach(() => vi.unstubAllGlobals());

describe("completion alert state", () => {
    it("is unsupported where pages cannot show notifications", () => {
        fakeBrowser({ withNotification: false });
        expect(currentAlertState()).toBe("unsupported");
        fakeBrowser({ userAgent: "Mozilla/5.0 (Linux; Android 15)" });
        expect(currentAlertState()).toBe("unsupported");
    });

    it("needs both the user's choice and the browser permission", () => {
        fakeBrowser({ permission: "granted", pref: true });
        expect(currentAlertState()).toBe("on");
        fakeBrowser({ permission: "granted", pref: false });
        expect(currentAlertState()).toBe("off");
        fakeBrowser({ permission: "denied", pref: true });
        expect(currentAlertState()).toBe("blocked");
    });

    it("asks for permission when turned on and remembers the choice", async () => {
        const browser = fakeBrowser({ permission: "default", pref: false, grantOnRequest: "granted" });
        await expect(turnOnCompletionAlerts()).resolves.toBe("on");
        expect(browser.FakeNotification.requestPermission).toHaveBeenCalledTimes(1);
        expect(browser.storage.get("jonglaw_completion_alerts")).toBe("on");

        const refused = fakeBrowser({ permission: "default", pref: false, grantOnRequest: "denied" });
        await expect(turnOnCompletionAlerts()).resolves.toBe("blocked");
        expect(refused.storage.has("jonglaw_completion_alerts")).toBe(false);
    });
});

describe("announceCompletion", () => {
    it("stays quiet while the user is looking at the page", () => {
        const browser = fakeBrowser({ away: false });
        expect(announceCompletion({ title: "보고서 완성", tabLabel: "완성" })).toBe(false);
        expect(browser.created).toHaveLength(0);
        expect(browser.doc.title).toBe("JongLaw AI");
    });

    it("notifies an away user and opens the result on click", () => {
        const browser = fakeBrowser();
        const onClick = vi.fn();
        expect(announceCompletion({ title: "법률 검토 보고서가 완성되었습니다", tabLabel: "보고서 완성", body: "하도급 대금", tag: "report-1", onClick })).toBe(true);
        expect(browser.created[0]).toMatchObject({ title: "법률 검토 보고서가 완성되었습니다", options: { body: "하도급 대금", tag: "report-1" } });
        expect(browser.doc.title).toBe("● 보고서 완성 · JongLaw AI");

        browser.created[0].onclick?.();
        expect(browser.win.focus).toHaveBeenCalled();
        expect(onClick).toHaveBeenCalled();
        expect(browser.created[0].close).toHaveBeenCalled();

        browser.comeBack();
        expect(browser.doc.title).toBe("JongLaw AI");
    });

    it("still marks the tab when notifications are off", () => {
        const browser = fakeBrowser({ pref: false });
        expect(announceCompletion({ title: "분석 완료", tabLabel: "분석 완료" })).toBe(false);
        expect(browser.created).toHaveLength(0);
        expect(browser.doc.title).toBe("● 분석 완료 · JongLaw AI");
        browser.comeBack();
        expect(browser.doc.title).toBe("JongLaw AI");
    });
});
