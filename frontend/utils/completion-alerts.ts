"use client";

import { useSyncExternalStore } from "react";

// 보고서 완성 알림.
// 보고서 생성은 1분 가까이 걸려 사용자가 다른 탭·앱으로 옮겨 가는 경우가 많다. 끝났을 때 사용자가
// 이 화면을 보고 있지 않으면 브라우저 알림을 띄우고, 알림 권한이 없어도 탭 제목에 표시를 붙인다.

const PREF_KEY = "jonglaw_completion_alerts";
const CHANGE_EVENT = "jonglaw:completion-alerts";

/**
 * unsupported: 이 브라우저는 웹 페이지 알림을 띄울 수 없음(iPhone Safari, 안드로이드 크롬 등)
 * off: 꺼져 있음(아직 허용하지 않았거나 사용자가 끔)
 * on: 켜져 있고 브라우저 권한도 허용됨
 * blocked: 브라우저 설정에서 이 사이트의 알림이 차단됨
 */
export type AlertState = "unsupported" | "off" | "on" | "blocked";

function pageNotificationsSupported(): boolean {
    if (typeof window === "undefined" || !("Notification" in window)) return false;
    // 안드로이드 크롬은 페이지에서 직접 알림을 만들지 못하게 막는다(서비스 워커 알림만 허용).
    return !/Android/i.test(window.navigator.userAgent);
}

function readPreference(): boolean {
    try {
        return window.localStorage.getItem(PREF_KEY) === "on";
    } catch {
        return false;
    }
}

function writePreference(on: boolean) {
    try {
        if (on) window.localStorage.setItem(PREF_KEY, "on");
        else window.localStorage.removeItem(PREF_KEY);
    } catch {
        // 저장이 막힌 브라우저에서는 이번 방문 동안만 유지되지 않는다(권한 자체는 브라우저가 기억).
    }
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT));
}

export function currentAlertState(): AlertState {
    if (!pageNotificationsSupported()) return "unsupported";
    if (Notification.permission === "denied") return "blocked";
    return readPreference() && Notification.permission === "granted" ? "on" : "off";
}

function subscribe(onChange: () => void) {
    window.addEventListener(CHANGE_EVENT, onChange);
    window.addEventListener("storage", onChange);
    // 브라우저 설정에서 권한을 바꾸고 돌아온 경우를 반영한다.
    window.addEventListener("focus", onChange);
    return () => {
        window.removeEventListener(CHANGE_EVENT, onChange);
        window.removeEventListener("storage", onChange);
        window.removeEventListener("focus", onChange);
    };
}

export function useCompletionAlerts(): AlertState {
    return useSyncExternalStore(subscribe, currentAlertState, () => "unsupported");
}

/** 버튼 클릭 안에서 불러야 한다(브라우저가 사용자 동작 없이 권한을 묻지 못하게 함). */
export async function turnOnCompletionAlerts(): Promise<AlertState> {
    if (!pageNotificationsSupported()) return "unsupported";
    let permission = Notification.permission;
    if (permission === "default") {
        try {
            permission = await Notification.requestPermission();
        } catch {
            permission = Notification.permission;
        }
    }
    writePreference(permission === "granted");
    return currentAlertState();
}

export function turnOffCompletionAlerts() {
    writePreference(false);
}

/** 사용자가 지금 이 화면을 보고 있지 않은지(다른 탭·다른 앱). */
export function isUserAway(): boolean {
    if (typeof document === "undefined") return false;
    return document.visibilityState === "hidden" || !document.hasFocus();
}

let restoreTitle: (() => void) | null = null;

/** 탭 제목 앞에 표시를 붙였다가 사용자가 돌아오면 원래 제목으로 되돌린다. */
export function markTabTitle(label: string) {
    if (typeof document === "undefined") return;
    restoreTitle?.();
    const original = document.title;
    document.title = `● ${label} · ${original}`;
    const onReturn = () => {
        if (document.visibilityState === "visible") restoreTitle?.();
    };
    restoreTitle = () => {
        document.title = original;
        window.removeEventListener("focus", onReturn);
        document.removeEventListener("visibilitychange", onReturn);
        restoreTitle = null;
    };
    window.addEventListener("focus", onReturn);
    document.addEventListener("visibilitychange", onReturn);
}

/**
 * 작업이 끝났음을 알린다. 사용자가 이 화면을 보고 있으면 아무것도 하지 않는다(화면에 이미 보임).
 * 알림을 띄웠으면 true.
 */
export function announceCompletion({ title, tabLabel, body, tag, onClick }: {
    title: string;
    tabLabel: string;
    body?: string;
    tag?: string;
    onClick?: () => void;
}): boolean {
    if (!isUserAway()) return false;
    markTabTitle(tabLabel);
    if (currentAlertState() !== "on") return false;
    try {
        const notification = new Notification(title, { body, tag, icon: "/icon-192x192.png", lang: "ko" });
        notification.onclick = () => {
            window.focus();
            onClick?.();
            notification.close();
        };
        return true;
    } catch {
        return false;
    }
}
