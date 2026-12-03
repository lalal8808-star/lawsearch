"use client";

import { useState } from "react";
import { BellOff, BellRing } from "lucide-react";
import { AlertState, turnOffCompletionAlerts, turnOnCompletionAlerts, useCompletionAlerts } from "@/utils/completion-alerts";

const BLOCKED_HELP = "브라우저 설정에서 이 사이트의 알림이 차단되어 있습니다. 주소창 왼쪽의 사이트 설정에서 알림을 허용하면 켤 수 있습니다.";

/** 보고서 완성 알림 켜기/끄기. 브라우저가 웹 알림을 지원하지 않으면 표시하지 않는다. */
export default function CompletionAlertToggle({ variant = "header" }: { variant?: "header" | "inline" }) {
    const state = useCompletionAlerts();
    const [message, setMessage] = useState<string | null>(null);

    if (state === "unsupported") return null;

    const toggle = async () => {
        if (state === "on") {
            turnOffCompletionAlerts();
            setMessage(null);
            return;
        }
        if (state === "blocked") {
            setMessage(BLOCKED_HELP);
            return;
        }
        const next: AlertState = await turnOnCompletionAlerts();
        setMessage(next === "blocked" ? BLOCKED_HELP : null);
    };

    if (variant === "inline") {
        // 생성 중 화면: 아직 켜지 않은 경우에만 권한을 물어볼 기회를 준다.
        if (state === "on") return <span className="text-[9px] font-semibold text-[#d7b77b]/80">완성되면 알림을 보내 드립니다</span>;
        if (state === "blocked") return null;
        return (
            <button type="button" onClick={toggle} className="inline-flex items-center gap-1 text-[9px] font-bold text-[#d7b77b] transition-colors hover:text-[#e8cf9c]">
                <BellRing size={11} /> 완성되면 알림 받기
            </button>
        );
    }

    const label = state === "on" ? "완성 알림 켜짐" : state === "blocked" ? "알림 차단됨" : "완성 알림";
    const help = state === "on"
        ? "보고서가 완성되면 다른 탭에 있어도 알림을 보냅니다. 누르면 끕니다."
        : state === "blocked" ? BLOCKED_HELP : "보고서가 완성되면 다른 탭에 있어도 알림을 받습니다.";

    return (
        <div className="relative">
            <button
                type="button"
                onClick={toggle}
                aria-pressed={state === "on"}
                title={help}
                className={`inline-flex h-7 items-center gap-1.5 rounded-md border px-2 text-[9px] font-bold transition-colors ${state === "on" ? "border-[#d7b77b]/35 bg-[#d7b77b]/10 text-[#d7b77b]" : "border-white/10 text-muted hover:border-white/20 hover:text-white"} ${state === "blocked" ? "opacity-60" : ""}`}
            >
                {state === "on" ? <BellRing size={12} /> : <BellOff size={12} />}
                {label}
            </button>
            {message && (
                <div role="status" className="absolute right-0 top-9 z-20 w-64 rounded-lg border border-white/10 bg-[#0d1728] p-3 text-[10px] leading-relaxed text-[#eee8dc] shadow-xl">
                    {message}
                    <button type="button" onClick={() => setMessage(null)} className="mt-2 block text-[9px] font-bold text-[#d7b77b]">닫기</button>
                </div>
            )}
        </div>
    );
}
