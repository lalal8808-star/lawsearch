"use client";

import { useState, useEffect, useRef, useCallback, useId } from "react";
import { createPortal } from "react-dom";
import { motion } from "framer-motion";
import { Send, Bot, Scale, FileText, X, AlertTriangle, CheckCircle2, AlertCircle, Loader2, ClipboardList, MessageSquareText, ChevronUp } from "lucide-react";
import api, { getAuthToken } from "@/utils/api";
import axios from "axios";
import { useAuth } from "@/context/AuthContext";
import ImageUpload from "./ImageUpload";
import CompletionAlertToggle from "./CompletionAlertToggle";
import FactSheetModal from "./FactSheetModal";
import { isStructuredReport, pickRecoverableJob, plainAnswerText, streamingProgress, usagePercent } from "@/utils/generation";
import { engineLabel, GENERATION_MODEL, GENERATION_MODEL_LABEL } from "@/utils/model";
import { LOAD_QUERY_EVENT, SIGNED_OUT_EVENT, VaultEntry, unsettledJobIds, withDraft, withEntryUpdate, withJobDone, withSent } from "@/utils/query-vault";
import { useQueryVault, vaultUserKey } from "@/utils/use-query-vault";
import { announceCompletion } from "@/utils/completion-alerts";
import { ANALYSIS_TAG, analysisReportQuery, analysisToMarkdown, normalizeAnalysis } from "@/utils/contract-analysis";
import { factSheetKey } from "@/utils/fact-sheet";

type ChatMessage = {
    role: string;
    content: string;
    sources?: any[];
    intent?: string;
    engine?: string;
    reportId?: number;
    clientRequestId?: string;
    saveStatus?: "saving" | "saved" | "failed";
    saveError?: string;
    jobId?: string;
    visionData?: any;
    /** 히스토리에 저장할 질의 제목(계약서 분석은 파일명으로 만든다). */
    reportQuery?: string;
};

const SAVE_FAILED_MESSAGE = "히스토리 저장에 실패했습니다. 보고서는 보존되며 다시 저장할 수 있습니다.";
const SAVE_UNAUTHORIZED_MESSAGE = "로그인이 만료되어 저장하지 못했습니다. 다시 로그인한 뒤 재시도해 주세요.";
const JOB_CLAIM_TIMEOUT_MS = 15000;

/** 알림 본문에 넣을 질의 앞부분(첫 줄, 80자). */
const previewText = (text: string) => {
    const firstLine = text.trim().split("\n")[0] || "";
    return firstLine.length > 80 ? `${firstLine.slice(0, 80)}…` : firstLine;
};

export default function AIPanel() {
    const [query, setQuery] = useState("");
    const [messages, setMessages] = useState<ChatMessage[]>([]);
    const [loading, setLoading] = useState(false);
    const [progress, setProgress] = useState(0);
    const [loadingStage, setLoadingStage] = useState("");
    const [selectedImage, setSelectedImage] = useState<File | null>(null);
    const [abortController, setAbortController] = useState<AbortController | null>(null);
    const [currentJobId, setCurrentJobId] = useState<string | null>(null);
    const [usage, setUsage] = useState<any>(null);
    const [mounted, setMounted] = useState(false);
    const { user } = useAuth();
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    // 답변 스트림을 받기 시작하면 받은 분량 자체가 진행 신호이므로 서버 폴링 값으로 덮어쓰지 않는다.
    const streamingRef = useRef(false);
    // 질의 보관함: 입력 중인 질의와 보낸 질의를 이 기기에 저장해 서버 오류·창 닫힘에도 잃지 않게 한다.
    const { vault, update: updateVault, read: readVaultNow, persistOk: vaultPersistOk, ready: vaultReady, key: vaultStorageKey } = useQueryVault(vaultUserKey(user));
    const restoredVaultKeyRef = useRef<string | null>(null);
    const latestQueryRef = useRef(query);
    const signedOutRef = useRef(false);
    // 보관함·도우미가 마지막으로 넣은 질의. 사용자가 고치지 않았으면 바꿀 때 묻지 않는다.
    const lastAppliedQueryRef = useRef<string | null>(null);
    const [factSheetOpen, setFactSheetOpen] = useState(false);
    const closeFactSheet = useCallback(() => setFactSheetOpen(false), []);
    // 보고서가 아닌 일반 답변은 패널 안에 펼쳐 보여 준다. 접어 두면 다음 질의를 보낼 때 다시 펼친다.
    const [answerCollapsed, setAnswerCollapsed] = useState(false);
    const answerRegionId = useId();

    useEffect(() => {
        setMounted(true);
    }, []);

    /** 질의문을 입력창에 넣는다. 작성 중인 다른 내용이 있으면 먼저 묻는다. 넣었으면 true. */
    const applyQueryText = useCallback((text: string, sourceLabel: string) => {
        const current = latestQueryRef.current.trim();
        const replacesWork = current
            && !text.includes(current)
            && current !== lastAppliedQueryRef.current?.trim();
        if (replacesWork && !window.confirm(`입력창에 작성 중인 내용이 있습니다. ${sourceLabel}로 바꿀까요?\n(지금 내용은 보관함에 남지 않습니다)`)) return false;
        lastAppliedQueryRef.current = text;
        setQuery(text);
        textareaRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
        window.setTimeout(() => {
            const textarea = textareaRef.current;
            if (!textarea) return;
            textarea.focus();
            textarea.setSelectionRange(text.length, text.length);
        }, 50);
        return true;
    }, []);

    // 저장된 작성 중 질의를 입력창에 되살린다(이미 입력 중인 내용이 있으면 덮지 않는다).
    useEffect(() => {
        if (!vaultReady || restoredVaultKeyRef.current === vaultStorageKey) return;
        restoredVaultKeyRef.current = vaultStorageKey;
        const draft = vault.draft?.text;
        if (draft) setQuery((current) => current.trim() ? current : draft);
    }, [vaultReady, vaultStorageKey, vault.draft]);

    // 입력하는 대로 저장한다. 창을 닫거나 다른 앱으로 넘어갈 때는 기다리지 않고 바로 저장한다.
    useEffect(() => {
        latestQueryRef.current = query;
        if (restoredVaultKeyRef.current !== vaultStorageKey) return;
        const save = () => !signedOutRef.current && updateVault((current) => {
            const next = withDraft(current, latestQueryRef.current, Date.now());
            return (next.draft?.text || "") === (current.draft?.text || "") ? current : next;
        });
        const timer = window.setTimeout(save, 300);
        const onHide = () => { if (document.visibilityState === "hidden") save(); };
        window.addEventListener("pagehide", save);
        document.addEventListener("visibilitychange", onHide);
        return () => {
            window.clearTimeout(timer);
            window.removeEventListener("pagehide", save);
            document.removeEventListener("visibilitychange", onHide);
        };
    }, [query, vaultStorageKey, updateVault]);

    // 직접 로그아웃하면 공용 기기에 질의가 남지 않도록 입력창을 비우고 더 저장하지 않는다.
    useEffect(() => {
        const onSignedOut = () => {
            signedOutRef.current = true;
            setQuery("");
        };
        window.addEventListener(SIGNED_OUT_EVENT, onSignedOut);
        return () => window.removeEventListener(SIGNED_OUT_EVENT, onSignedOut);
    }, []);

    // 질의 보관함에서 고른 질의를 입력창에 불러온다.
    useEffect(() => {
        const onLoad = (event: Event) => {
            const text = (event as CustomEvent<{ text?: string }>).detail?.text;
            if (text) applyQueryText(text, "보관된 질의");
        };
        window.addEventListener(LOAD_QUERY_EVENT, onLoad);
        return () => window.removeEventListener(LOAD_QUERY_EVENT, onLoad);
    }, [applyQueryText]);

    // Auto-expand textarea
    useEffect(() => {
        if (textareaRef.current) {
            textareaRef.current.style.height = "auto";
            textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 200)}px`;
        }
    }, [query]);

    // 서버에 저장된 실제 작업 단계만 표시한다. 임의 증가 타이머는 사용하지 않는다.
    useEffect(() => {
        if (!loading || !currentJobId) return;
        let active = true;
        const poll = async () => {
            try {
                const res = await api.get(`/jobs/${currentJobId}`);
                if (!active || streamingRef.current) return;
                const nextProgress = Number(res.data?.progress) || 0;
                const nextStage = res.data?.stage || "처리 중...";
                setProgress((previous) => Math.max(previous, nextProgress));
                setLoadingStage((previous) => previous === nextStage ? previous : nextStage);
            } catch { }
        };
        poll();
        const timer = window.setInterval(poll, 1500);
        return () => { active = false; window.clearInterval(timer); };
    }, [loading, currentJobId]);

    useEffect(() => {
        if (!user) return;
        api.get('/usage').then((res) => setUsage(res.data)).catch(() => { });
        api.get('/jobs', { params: { recoverable: true, limit: 3 } }).then((res) => {
            // 결과가 있고 히스토리에 없는 작업에는 일반 답변도 섞여 있다(일반 답변은 저장하지 않는다).
            // 보관함에서 아직 '완료'가 아닌 질의는 이 기기에서 결과를 띄우지 못한 것이므로 그 답변만 되살린다.
            const jobs: any[] = Array.isArray(res.data?.items) ? res.data.items : [];
            const recovered = pickRecoverableJob(jobs, unsettledJobIds(readVaultNow()));
            if (!recovered) return;
            const { job } = recovered;
            const isAnswer = recovered.kind === "answer";
            if (isAnswer) updateVault((current) => withJobDone(current, job.id, Date.now()));
            setMessages((prev) => {
                if (prev.some((msg) => msg.jobId === job.id)) return prev;
                const restored = {
                    role: 'assistant', content: job.result, sources: job.sources || [],
                    engine: engineLabel(job.model || GENERATION_MODEL), jobId: job.id,
                };
                return [
                    ...prev,
                    { role: 'user', content: job.query },
                    isAnswer
                        ? { ...restored, intent: 'CHAT' }
                        : {
                            ...restored,
                            // CHAT으로 분류됐지만 보고서로 작성된 답변도 다시 저장·열기 버튼이 보이도록 보고서로 둔다.
                            intent: job.intent && job.intent !== 'CHAT' ? job.intent : 'REPORT',
                            clientRequestId: job.id,
                            saveStatus: 'failed', saveError: '이전에 생성되었지만 히스토리에 저장되지 않은 보고서를 복구했습니다.',
                        },
                ];
            });
        }).catch(() => { });
    }, [user, readVaultNow, updateVault]);


    const openReportWindow = (q: string, a: string, s: any[], e?: string, ch?: any[], realId?: number, visionData?: any, clientRequestId?: string, saveStatus?: "saved" | "failed", generationJobId?: string) => {
        const reportId = realId ? realId.toString() : `JL-${new Date().getTime().toString().slice(-6)}`;
        const report = {
            reportId,
            query: q,
            answer: a,
            sources: s,
            engine: e,
            chat_history: ch || [],
            visionData: visionData || null,
            clientRequestId,
            saveStatus: saveStatus || (realId ? "saved" : undefined),
            generationJobId,
        };
        sessionStorage.setItem("jonglaw_last_report", JSON.stringify(report));
        // 저장 실패 보고서는 탭을 닫거나 새로고침해도 같은 기기에서 재시도할 수 있게 보관한다.
        if (clientRequestId && saveStatus === "failed") {
            const pendingKey = `jonglaw_pending_report:${clientRequestId}`;
            localStorage.setItem(pendingKey, JSON.stringify(report));
            localStorage.setItem("jonglaw_pending_report_latest", pendingKey);
        }
        return window.open(realId ? `/report?id=${realId}` : generationJobId ? `/report?id=${encodeURIComponent(generationJobId)}` : "/report", "_blank");
    };

    const persistAndOpenGeneratedReport = async (
        reportQuery: string,
        answer: string,
        sources: any[],
        jobId: string,
        engine = GENERATION_MODEL_LABEL
    ) => {
        const clientRequestId = jobId;
        setProgress((previous) => Math.max(previous, 90));
        setLoadingStage("보고서 저장 중");
        setMessages((previous) => {
            const updated = [...previous];
            let targetIndex = -1;
            for (let index = updated.length - 1; index >= 0; index -= 1) {
                if (updated[index].role === "assistant" && (updated[index].jobId === jobId || !updated[index].jobId)) {
                    targetIndex = index;
                    break;
                }
            }
            const reportMessage: ChatMessage = {
                role: "assistant",
                content: answer,
                sources,
                intent: "REPORT",
                engine,
                clientRequestId,
                jobId,
                saveStatus: "saving",
            };
            if (targetIndex >= 0) updated[targetIndex] = { ...updated[targetIndex], ...reportMessage };
            else updated.push(reportMessage);
            return updated;
        });

        let realId: number | undefined;
        let saveError: string | undefined;
        try {
            const saveRes = await api.post('/history', {
                query: reportQuery,
                answer,
                engine,
                sources,
                client_request_id: clientRequestId,
                generation_job_id: jobId,
            });
            realId = saveRes.data?.id;
            if (!realId) throw new Error("저장된 보고서 ID를 받지 못했습니다.");
            const pendingKey = `jonglaw_pending_report:${clientRequestId}`;
            localStorage.removeItem(pendingKey);
            if (localStorage.getItem("jonglaw_pending_report_latest") === pendingKey) {
                localStorage.removeItem("jonglaw_pending_report_latest");
            }
            setMessages((previous) => previous.map((message) => message.jobId === jobId
                ? { ...message, reportId: realId, saveStatus: "saved", saveError: undefined }
                : message));
            api.patch(`/jobs/${jobId}`, {
                status: 'complete', stage: '보고서 저장 완료', progress: 100, report_id: realId,
            }).catch(() => { });
            window.dispatchEvent(new CustomEvent('report-generated'));
        } catch (saveErr: any) {
            console.error('Failed to save report to history', saveErr);
            saveError = saveErr.response?.status === 401 ? SAVE_UNAUTHORIZED_MESSAGE : SAVE_FAILED_MESSAGE;
            setMessages((previous) => previous.map((message) => message.jobId === jobId
                ? { ...message, saveStatus: "failed", saveError }
                : message));
        }

        const reopen = () => openReportWindow(
            reportQuery, answer, sources, engine, [], realId, undefined,
            clientRequestId, realId ? "saved" : "failed", jobId
        );
        const reportWindow = reopen();
        // 다른 탭에 가 있던 사용자에게 알린다. 백그라운드에서는 새 창이 막힐 수 있어 알림을 누르면 다시 연다.
        announceCompletion({
            title: realId ? "법률 검토 보고서가 완성되었습니다" : "보고서가 완성되었습니다 · 저장 확인 필요",
            tabLabel: "보고서 완성",
            body: previewText(reportQuery),
            tag: `report-${jobId}`,
            onClick: () => {
                if (reportWindow && !reportWindow.closed) reportWindow.focus();
                else reopen();
            },
        });
        return { reportId: realId, saveError };
    };

    const retryReportSave = async (messageIndex: number) => {
        const msg = messages[messageIndex];
        if (!msg || (msg.intent !== "REPORT" && msg.intent !== "VISION_ANALYSIS") || msg.saveStatus === "saving") return;
        const clientRequestId = msg.clientRequestId || crypto.randomUUID();
        setMessages(prev => prev.map((m, i) => i === messageIndex
            ? { ...m, clientRequestId, saveStatus: "saving", saveError: undefined }
            : m));
        try {
            const saveRes = await api.post('/history', {
                query: msg.reportQuery || messages[messageIndex - 1]?.content || "질의 사항",
                answer: msg.content,
                engine: msg.engine || GENERATION_MODEL_LABEL,
                sources: msg.sources || [],
                client_request_id: clientRequestId,
                generation_job_id: msg.jobId,
                // 계약서 분석은 분석 화면을 다시 그릴 수 있게 구조화된 결과도 함께 저장한다.
                ...(msg.intent === "VISION_ANALYSIS" && msg.visionData ? { analysis: msg.visionData, tags: [ANALYSIS_TAG] } : {}),
            });
            const reportId = saveRes.data?.id;
            if (!reportId) throw new Error("저장된 보고서 ID를 받지 못했습니다.");
            const pendingKey = `jonglaw_pending_report:${clientRequestId}`;
            localStorage.removeItem(pendingKey);
            if (localStorage.getItem("jonglaw_pending_report_latest") === pendingKey) {
                localStorage.removeItem("jonglaw_pending_report_latest");
            }
            setMessages(prev => prev.map((m, i) => i === messageIndex
                ? { ...m, reportId, clientRequestId, saveStatus: "saved", saveError: undefined }
                : m));
            if (msg.jobId) await api.patch(`/jobs/${msg.jobId}`, { status: 'complete', stage: '보고서 저장 완료', progress: 100, report_id: reportId });
            window.dispatchEvent(new CustomEvent('report-generated'));
        } catch (error: any) {
            const reason = error.response?.status === 401 ? SAVE_UNAUTHORIZED_MESSAGE : SAVE_FAILED_MESSAGE;
            setMessages(prev => prev.map((m, i) => i === messageIndex
                ? { ...m, clientRequestId, saveStatus: "failed", saveError: reason }
                : m));
        }
    };

    const handleCancel = () => {
        if (abortController) {
            abortController.abort();
            setAbortController(null);
            setLoading(false);
            if (currentJobId) api.patch(`/jobs/${currentJobId}`, { status: 'cancelled', stage: '사용자 취소', progress }).catch(() => { });
            setCurrentJobId(null);
            setMessages(prev => [
                ...prev,
                { role: "assistant", content: "요청이 취소되었습니다." }
            ]);
        }
    };

    const handle401Error = () => {
        // 리로드 금지: 작성 중인 입력이 날아간다. 스토리지 정리는 api 인터셉터가 담당하고,
        // 여기서는 10초 스로틀로 안내만 한다. (세션 refresh 재시도도 인터셉터가 이미 수행)
        if (typeof window !== "undefined") {
            const lastAlert = sessionStorage.getItem("last_401_alert");
            const now = Date.now();
            if (!lastAlert || now - parseInt(lastAlert) > 10000) {
                sessionStorage.setItem("last_401_alert", now.toString());
                alert("인증 정보가 만료되었거나 유효하지 않습니다. 다시 로그인해 주세요.");
            }
        }
    };

    const handleSend = async () => {
        if ((!query.trim() && !selectedImage) || loading) return;

        setLoading(true);
        setProgress(0);
        setLoadingStage("요청 등록 중...");
        setAnswerCollapsed(false);
        const typedQuery = query.trim();
        const currentQuery = typedQuery || (selectedImage ? `${selectedImage.name} 분석 요청` : "");
        // 보낸 질의는 결과가 나올 때까지 보관함에 남긴다. 실패하면 입력창에도 되돌려 놓는다.
        const vaultEntryId = typedQuery ? crypto.randomUUID() : null;
        if (vaultEntryId) updateVault((current) => withSent(current, { id: vaultEntryId, text: typedQuery, now: Date.now() }));
        const settleVaultEntry = (patch: Partial<Pick<VaultEntry, "status" | "jobId" | "reportId" | "note">>) => {
            if (vaultEntryId) updateVault((current) => withEntryUpdate(current, vaultEntryId, patch, Date.now()));
        };
        const failVaultEntry = (note: string) => {
            if (!vaultEntryId) return;
            settleVaultEntry({ status: "failed", note });
            setQuery((current) => current.trim() ? current : typedQuery);
        };
        const analyzing = Boolean(selectedImage);
        // 다른 탭에 가 있던 사용자에게 실패도 알린다(화면을 보고 있으면 아무것도 하지 않음).
        const announceFailure = (message: string) => announceCompletion({
            title: analyzing ? "계약서 분석을 마치지 못했습니다" : "보고서를 만들지 못했습니다",
            tabLabel: "오류",
            body: vaultEntryId && !message.includes("보관함") ? `${message} 질의는 보관함에 남아 있습니다.` : message,
            tag: `failed-${vaultEntryId || Date.now()}`,
        });
        const userMsg = { role: "user", content: currentQuery };
        setMessages((prev) => [...prev, userMsg]);
        setQuery("");
        const controller = new AbortController();
        setAbortController(controller);
        let activeJobId: string | null = null;

        try {
            if (selectedImage) {
                const fileName = selectedImage.name;
                const formData = new FormData();
                formData.append("file", selectedImage);
                if (typedQuery) formData.append("description", typedQuery);

                const token = await getAuthToken(); // 항상 갱신된 세션 토큰 사용
                const res = await axios.post(`/api/analyze`, formData, {
                    headers: token ? { Authorization: `Bearer ${token}` } : {},
                    signal: controller.signal
                });

                // 서버가 분석 결과를 히스토리에 저장하고 보고서 ID를 돌려준다(새로고침해도 남는다).
                const data = res.data || {};
                const analysis = normalizeAnalysis(data.analysis ?? data);
                if (!analysis) throw new Error("분석 결과를 읽지 못했습니다. 다시 시도해 주세요.");
                const jobId: string | undefined = typeof data.generation_job_id === "string" ? data.generation_job_id : undefined;
                const reportQuery: string = typeof data.report_query === "string" && data.report_query ? data.report_query : analysisReportQuery(fileName, typedQuery);
                const reportAnswer: string = typeof data.report_answer === "string" && data.report_answer ? data.report_answer : analysisToMarkdown(analysis);
                const clientRequestId = jobId || crypto.randomUUID();
                let reportId: number | undefined = Number.isInteger(data.report_id) ? data.report_id : undefined;
                let saveError: string | undefined;
                if (!reportId) {
                    // 서버 쪽 저장이 실패했으면 여기서 한 번 더 저장한다.
                    try {
                        const saveRes = await api.post('/history', {
                            query: reportQuery,
                            answer: reportAnswer,
                            engine: GENERATION_MODEL_LABEL,
                            sources: [],
                            client_request_id: clientRequestId,
                            generation_job_id: jobId,
                            analysis,
                            tags: [ANALYSIS_TAG],
                        });
                        reportId = Number.isInteger(saveRes.data?.id) ? saveRes.data.id : undefined;
                        if (!reportId) throw new Error("저장된 보고서 ID를 받지 못했습니다.");
                    } catch (saveErr: any) {
                        console.error("Failed to save contract analysis to history", saveErr);
                        saveError = saveErr.response?.status === 401 ? SAVE_UNAUTHORIZED_MESSAGE : SAVE_FAILED_MESSAGE;
                    }
                }

                setMessages((prev) => [...prev, {
                    role: "assistant",
                    content: reportAnswer,
                    visionData: analysis,
                    intent: "VISION_ANALYSIS",
                    engine: GENERATION_MODEL_LABEL,
                    reportId,
                    reportQuery,
                    jobId,
                    clientRequestId,
                    saveStatus: reportId ? "saved" : "failed",
                    saveError,
                }]);
                setSelectedImage(null); // Clear after send
                if (reportId) window.dispatchEvent(new CustomEvent('report-generated'));
                settleVaultEntry({ status: "done", reportId, note: saveError });
                announceCompletion({
                    title: reportId ? "계약서 분석이 완료되었습니다" : "계약서 분석 완료 · 저장 확인 필요",
                    tabLabel: "분석 완료",
                    body: previewText(fileName),
                    tag: `analysis-${clientRequestId}`,
                });
            } else {
                // 서버가 응답하지 않으면 '요청 등록 중'에 오래 멈추지 않도록 15초에서 끊는다.
                const jobRes = await api.post('/jobs', { query: currentQuery, kind: 'consultation', model: GENERATION_MODEL }, {
                    timeout: JOB_CLAIM_TIMEOUT_MS,
                    signal: controller.signal,
                });
                const jobId: string = jobRes.data.id;
                activeJobId = jobId;
                settleVaultEntry({ jobId });
                streamingRef.current = false;
                setCurrentJobId(jobId);
                setProgress(jobRes.data.progress || 5);
                setLoadingStage(jobRes.data.stage || "요청 접수");
                const token = await getAuthToken(); // 항상 갱신된 세션 토큰 사용
                const response = await fetch('/api/chat', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        ...(token ? { 'Authorization': `Bearer ${token}` } : {})
                    },
                    body: JSON.stringify({
                        messages: [...messages, userMsg].map(m => ({ role: m.role, content: m.content })),
                        jobId,
                    }),
                    signal: controller.signal
                });

                if (!response.ok) {
                    if (response.status === 401) {
                        setMessages((prev) => prev.slice(0, -1)); // 401 오류 시 방금 추가된 빈 버블 제거
                        failVaultEntry("로그인이 만료되어 보내지 못했습니다. 다시 로그인한 뒤 보내 주세요.");
                        announceFailure("로그인이 만료되었습니다. 다시 로그인한 뒤 보내 주세요.");
                        handle401Error();
                        return;
                    }
                    // 504(타임아웃) 등은 본문이 JSON이 아닌 HTML이라 json() 파싱이 또 터진다.
                    // 상태코드 기반으로 원인을 알 수 있게 처리한다.
                    let detail = '';
                    try {
                        detail = (await response.json())?.error || '';
                    } catch {
                        detail = response.status === 504 || response.status === 502
                            ? '응답 시간이 초과되었습니다. 질문을 더 짧게 나눠서 다시 시도해 주세요.'
                            : `서버 오류(${response.status})가 발생했습니다.`;
                    }
                    throw new Error(detail || '채팅 응답에 실패했습니다.');
                }

                const reader = response.body?.getReader();
                const decoder = new TextDecoder();
                if (!reader) throw new Error('응답 스트림 리더를 생성할 수 없습니다.');

                // RAG 소스/intent는 서버가 응답 헤더로 전달 (toTextStreamResponse)
                let sources: any[] = [];
                try {
                    const sourcesHeader = response.headers.get('X-RAG-Sources');
                    if (sourcesHeader) sources = JSON.parse(decodeURIComponent(sourcesHeader));
                } catch (e) {
                    console.error('X-RAG-Sources parse error:', e);
                }
                const intent = response.headers.get('X-RAG-Intent') || 'CHAT';

                let assistantAnswer = '';
                let firstChunkReceived = false;

                // Append an empty assistant message for streaming
                setMessages((prev) => [
                    ...prev,
                    { role: "assistant", content: "", sources, intent, engine: GENERATION_MODEL_LABEL, jobId }
                ]);

                // 서버는 순수 텍스트 스트림을 보냄 → 청크를 그대로 누적
                while (true) {
                    const { done, value } = await reader.read();
                    if (done) break;

                    assistantAnswer += decoder.decode(value, { stream: true });
                    if (!firstChunkReceived && assistantAnswer.trim()) {
                        firstChunkReceived = true;
                        streamingRef.current = true;
                        api.patch(`/jobs/${jobId}`, { status: 'running', stage: 'AI 초안 수신 중', progress: 70 }).catch(() => { });
                    }
                    if (firstChunkReceived) {
                        const received = assistantAnswer.length;
                        setProgress((previous) => Math.max(previous, streamingProgress(received)));
                        setLoadingStage(`AI 답변 작성 중 · ${received.toLocaleString()}자 수신`);
                    }

                    setMessages((prev) => {
                        const updated = [...prev];
                        const last = updated[updated.length - 1];
                        if (last && last.role === 'assistant') {
                            last.content = assistantAnswer;
                        }
                        return updated;
                    });
                }

                // If no response content was received, throw an error to be handled in catch block
                if (!assistantAnswer.trim()) {
                    throw new Error("서버로부터 답변을 수신하지 못했습니다. API Key 또는 AI Gateway 설정을 확인해 주십시오.");
                }

                // intent가 CHAT으로 와도 답변이 구조화된 보고서면 보고서로 처리한다.
                // (백엔드 intent 분류 실패나 RAG 미도달로 intent가 CHAT으로 떨어져도
                //  보고서가 채팅창에 그대로 출력되지 않고 새 창으로 열리도록 하는 안전망)
                const isReport = isStructuredReport(assistantAnswer, intent);

                if (isReport) {
                    const saved = await persistAndOpenGeneratedReport(currentQuery, assistantAnswer, sources, jobId);
                    settleVaultEntry({ status: "done", reportId: saved.reportId, note: saved.saveError });
                } else {
                    // 보고서가 아닌 일반 답변: 스트림으로 받은 답변 메시지를 상태 패널에 그대로 보여 준다.
                    setProgress(100);
                    settleVaultEntry({ status: "done" });
                    announceCompletion({
                        title: "답변이 도착했습니다",
                        tabLabel: "답변 도착",
                        body: previewText(currentQuery),
                        tag: `answer-${jobId}`,
                    });
                }
            }

        } catch (error: any) {
            // 취소 버튼(handleCancel)이 화면 안내와 작업 상태를 이미 처리했다.
            if (error.name === 'CanceledError' || controller.signal.aborted) {
                failVaultEntry("생성을 취소했습니다.");
                return;
            }
            console.error("AI Query Error:", error);
            
            if (error.response?.status === 401 || error.status === 401) {
                failVaultEntry("로그인이 만료되어 보내지 못했습니다. 다시 로그인한 뒤 보내 주세요.");
                announceFailure("로그인이 만료되었습니다. 다시 로그인한 뒤 보내 주세요.");
                handle401Error();
                return;
            }

            const detail = error.response?.data?.detail || error.response?.data?.error || error.message;
            const timedOut = !error.response && (error.code === "ETIMEDOUT" || (error.code === "ECONNABORTED" && /timeout/i.test(error.message || "")));
            const message = timedOut
                ? `서버가 ${JOB_CLAIM_TIMEOUT_MS / 1000}초 안에 응답하지 않아 요청을 시작하지 못했습니다. 질의는 보관함에 저장되어 있으니 잠시 후 다시 보내 주세요.`
                : !error.response && (error.message === "Network Error" || error.message === "Failed to fetch" || error.message === "Load failed")
                    ? "서버에 연결하지 못했습니다. 질의는 보관함에 저장되어 있으니 잠시 후 다시 보내 주세요."
                    : typeof detail === "string" ? detail : "서버 통신 중 오류가 발생했습니다.";
            // 모바일 Safari/PWA가 응답 스트림만 끊는 경우 서버에는 완성본이 남아 있다.
            // 실패로 덮어쓰기 전에 서버 작업을 조회해 완성본을 히스토리에 저장하고 연다.
            if (activeJobId) {
                try {
                    setLoadingStage("완성된 보고서 확인 중");
                    const jobResponse = await api.get(`/jobs/${activeJobId}`);
                    const recoveredJob = jobResponse.data;
                    const recoveredAnswer = typeof recoveredJob?.result === "string" ? recoveredJob.result : "";
                    if (recoveredAnswer && isStructuredReport(recoveredAnswer, recoveredJob?.intent)) {
                        const saved = await persistAndOpenGeneratedReport(
                            recoveredJob.query || currentQuery,
                            recoveredAnswer,
                            Array.isArray(recoveredJob.sources) ? recoveredJob.sources : [],
                            activeJobId,
                            engineLabel(recoveredJob.model || GENERATION_MODEL)
                        );
                        settleVaultEntry({ status: "done", reportId: saved.reportId, note: saved.saveError });
                        return;
                    }
                } catch (recoveryError) {
                    console.error("Generated report recovery failed:", recoveryError);
                }
                api.patch(`/jobs/${activeJobId}`, {
                    status: 'error', stage: '클라이언트 수신 실패', error: message,
                }).catch(() => { });
            }
            failVaultEntry(message);
            announceFailure(message);
            
            setMessages((prev) => {
                const updated = [...prev];
                const last = updated[updated.length - 1];
                // Reuse the last empty assistant bubble if available to avoid duplicate empty bubbles
                if (last && last.role === 'assistant' && !last.content) {
                    last.content = `죄송합니다. 오류가 발생했습니다: ${message}`;
                    return updated;
                } else {
                    return [
                        ...updated,
                        { role: "assistant", content: `죄송합니다. 오류가 발생했습니다: ${message}` }
                    ];
                }
            });
        } finally {
            setLoading(false);
            setAbortController(null);
            setCurrentJobId(null);
            api.get('/usage').then((res) => setUsage(res.data)).catch(() => { });
        }
    };

    let latestAssistantIndex = -1;
    for (let index = messages.length - 1; index >= 0; index -= 1) {
        if (messages[index].role === "assistant") {
            latestAssistantIndex = index;
            break;
        }
    }
    const latestAssistant = latestAssistantIndex >= 0 ? messages[latestAssistantIndex] : null;
    let latestQuery = "";
    for (let index = (latestAssistantIndex >= 0 ? latestAssistantIndex : messages.length) - 1; index >= 0; index -= 1) {
        if (messages[index].role === "user") {
            latestQuery = messages[index].content;
            break;
        }
    }

    const isCompletedReport = Boolean(latestAssistant && (latestAssistant.intent === "REPORT" || latestAssistant.intent === "VISION_ANALYSIS"));
    const hasError = Boolean(latestAssistant?.content?.startsWith("죄송합니다. 오류가 발생했습니다"));
    // 보고서가 아닌 일반 답변(intent CHAT)을 끝까지 받은 상태. 취소 안내·오류 문구에는 intent가 없고,
    // 히스토리 저장 흐름을 탄 메시지(saveStatus)는 보고서로 다룬다.
    const answerText = !loading && latestAssistant?.intent && !latestAssistant.saveStatus && !isCompletedReport && !hasError
        ? plainAnswerText(latestAssistant.content)
        : "";
    const isCompletedAnswer = Boolean(answerText);
    const answerOpen = isCompletedAnswer && !answerCollapsed;
    const isCompleted = isCompletedReport || isCompletedAnswer;
    const statusProgress = loading ? Math.max(4, progress) : isCompleted ? 100 : 0;
    const statusTitle = loading
        ? (loadingStage || "보고서 작성 중")
        : latestAssistant?.saveStatus === "failed"
            ? "보고서 생성 완료 · 저장 확인 필요"
            : isCompletedReport
                ? "법률 검토 보고서가 완성되었습니다"
                : isCompletedAnswer
                    ? "답변이 도착했습니다"
                    : hasError
                        ? "보고서 생성 중 오류가 발생했습니다"
                        : "검토할 사안을 입력해 주세요";
    const statusDescription = loading
        ? "최신 법령·판례와 관련 자료를 대조하여 보고서를 구성하고 있습니다."
        : latestAssistant?.saveStatus === "failed"
            ? (latestAssistant.saveError || "보고서는 보존되어 있으며 히스토리 저장을 다시 시도할 수 있습니다.")
            : isCompletedReport
                ? "상세 검토 결과는 별도의 보고서 창에서 확인할 수 있습니다."
                : isCompletedAnswer
                    ? "보고서 형식이 아닌 일반 답변입니다. 검토 보고서가 필요하면 사실관계를 더해 다시 질의해 주세요."
                    : hasError
                        ? latestAssistant?.content.replace("죄송합니다. ", "") || "잠시 후 다시 시도해 주세요."
                        : "질의를 접수하면 진행 상태만 표시하고, 완성된 보고서는 새 창으로 열어드립니다.";
    const draftSavedTime = query.trim() && vault.draft?.text === query
        ? new Date(vault.draft.savedAt).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" })
        : null;
    // 좁은 화면에서는 입력창 테두리의 저장 표시가 단계 표시를 가리므로, 대기 상태 설명 줄에 대신 보여 준다.
    const showDraftStatusInline = Boolean(draftSavedTime && vaultPersistOk && !loading && !isCompleted && !hasError && latestAssistant?.saveStatus !== "failed");

    const openLatestReport = () => {
        if (!latestAssistant || latestAssistantIndex < 0 || !isCompletedReport) return;
        openReportWindow(
            latestAssistant.reportQuery || latestQuery || "질의 사항",
            latestAssistant.content,
            latestAssistant.sources || [],
            latestAssistant.engine,
            [],
            latestAssistant.reportId,
            latestAssistant.visionData,
            latestAssistant.clientRequestId,
            latestAssistant.saveStatus === "failed" ? "failed" : "saved",
            latestAssistant.jobId
        );
    };

    if (!mounted) return <div className="flex-1 editorial-chat animate-pulse" />;

    return (
        <div className="flex flex-1 flex-col editorial-chat overflow-hidden">
            <div className="shrink-0 px-5 py-4 border-b border-white/10 bg-white/[0.025] flex items-center justify-between">
                <div className="flex items-center gap-3">
                    <div className="w-9 h-9 bg-[#d7b77b]/10 border border-[#d7b77b]/25 rounded-lg flex items-center justify-center">
                        <Scale className="text-[#d7b77b] w-[18px] h-[18px]" />
                    </div>
                    <div className="flex flex-col">
                        <h2 className="editorial-serif font-semibold text-[15px] leading-none tracking-tight">JongLaw AI</h2>
                        <span className="text-[8px] text-[#d7b77b]/80 font-bold uppercase tracking-[0.17em] mt-1">Counsel Workspace</span>
                    </div>
                </div>
                <div className="flex items-center gap-3">
                    <CompletionAlertToggle />
                    {usage && (
                        <div className="text-right" title={`이번 달 ${Number(usage.total_tokens || 0).toLocaleString()} / ${Number(usage.token_limit || 0).toLocaleString()} 토큰`}>
                            <p className="text-[8px] font-bold text-muted uppercase tracking-[0.12em]">Monthly AI</p>
                            <p className="text-[10px] font-semibold text-[#d7b77b]">{usagePercent(usage.total_tokens || 0, usage.token_limit || 0)}% 사용</p>
                        </div>
                    )}
                </div>
            </div>

            <div className="flex flex-1 flex-col px-5 py-4 sm:px-6" aria-live="polite">
                    <div className="flex flex-1 flex-col justify-between gap-3">
                        <div className="flex items-start gap-4">
                            <div className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border ${hasError ? "border-red-400/25 bg-red-400/10 text-red-300" : isCompleted && !loading ? "border-emerald-300/25 bg-emerald-300/10 text-emerald-300" : "border-[#d7b77b]/20 bg-[#d7b77b]/[0.07] text-[#d7b77b]"}`}>
                                {loading ? <Loader2 size={20} className="animate-spin" /> : isCompletedReport ? <CheckCircle2 size={20} /> : isCompletedAnswer ? <MessageSquareText size={20} /> : hasError ? <AlertCircle size={20} /> : <Bot size={20} />}
                            </div>
                            <div className="min-w-0 flex-1">
                                <div className="mb-1 flex items-center justify-between gap-3">
                                    <span className="text-[9px] font-bold uppercase tracking-[0.16em] text-[#d7b77b]">Report Status</span>
                                    {loading && <span className="text-[10px] font-bold tabular-nums text-[#d7b77b]">{Math.round(statusProgress)}%</span>}
                                </div>
                                <h3 className="editorial-serif text-[16px] font-semibold leading-snug text-[#f3eee4]">{statusTitle}</h3>
                                <p className="mt-1.5 max-w-xl text-[10px] leading-relaxed text-muted">
                                    {showDraftStatusInline ? (
                                        <>
                                            <span className="sm:hidden">작성 중인 질의는 이 기기에 자동 저장됩니다 · {draftSavedTime}</span>
                                            <span className="hidden sm:inline">{statusDescription}</span>
                                        </>
                                    ) : statusDescription}
                                </p>
                            </div>
                        </div>

                        <div>
                            <div className="h-1 overflow-hidden rounded-full bg-white/[0.07]">
                                <motion.div initial={false} className={`h-full rounded-full ${hasError ? "bg-red-400" : isCompleted && !loading ? "bg-emerald-400" : "bg-[#d7b77b]"}`} animate={{ width: `${statusProgress}%` }} transition={{ duration: 0.45, ease: "easeOut" }} />
                            </div>
                            <div className="mt-2 grid grid-cols-3 gap-2 text-[8px] font-bold uppercase tracking-[0.09em] text-muted">
                                <span className={loading || isCompleted ? "text-[#d7b77b]" : ""}>질의 접수</span>
                                <span className={`text-center ${statusProgress >= 35 ? "text-[#d7b77b]" : ""}`}>근거 분석</span>
                                <span className={`text-right ${statusProgress >= 85 || isCompleted ? "text-[#d7b77b]" : ""}`}>{isCompletedAnswer ? "답변 완료" : "보고서 완성"}</span>
                            </div>
                        </div>

                        {!loading && (latestQuery || isCompletedReport) && (
                            <div className="flex min-w-0 items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-white/[0.035] px-3 py-2.5">
                                <div className="min-w-0">
                                    <p className="text-[8px] font-bold uppercase tracking-[0.13em] text-muted">최근 검토 사안</p>
                                    <p className="mt-0.5 truncate text-[11px] font-medium text-[#eee8dc]" title={latestQuery}>{latestQuery || "계약서 분석"}</p>
                                </div>
                                {isCompletedReport && !loading && (
                                    <div className="flex shrink-0 items-center gap-1.5">
                                        {latestAssistant?.saveStatus === "failed" && <button type="button" onClick={() => retryReportSave(latestAssistantIndex)} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-amber-300/20 bg-amber-300/10 px-2.5 text-[9px] font-bold text-amber-200"><AlertTriangle size={12} /> 다시 저장</button>}
                                        <button type="button" onClick={openLatestReport} className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#d7b77b] px-3 text-[9px] font-bold text-[#172239] transition-colors hover:bg-[#e1c58f]"><FileText size={12} /> 보고서 열기</button>
                                    </div>
                                )}
                                {isCompletedAnswer && (
                                    <button
                                        type="button"
                                        onClick={() => setAnswerCollapsed((collapsed) => !collapsed)}
                                        aria-expanded={answerOpen}
                                        aria-controls={answerRegionId}
                                        className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-3 text-[9px] font-bold transition-colors ${answerOpen ? "border border-white/10 bg-white/[0.05] text-[#eee8dc] hover:bg-white/10" : "bg-[#d7b77b] text-[#172239] hover:bg-[#e1c58f]"}`}
                                    >
                                        {answerOpen ? <><ChevronUp size={12} /> 답변 접기</> : <><MessageSquareText size={12} /> 답변 보기</>}
                                    </button>
                                )}
                            </div>
                        )}
                        {/* 보고서가 아닌 일반 답변: 패널이 지나치게 길어지지 않도록 높이를 제한하고 안에서 스크롤한다. */}
                        {isCompletedAnswer && (
                            <div
                                id={answerRegionId}
                                role="region"
                                aria-label="AI 답변"
                                tabIndex={0}
                                hidden={!answerOpen}
                                className="max-h-[min(14rem,40vh)] overflow-y-auto rounded-xl border border-white/[0.08] border-l-2 border-l-[#d7b77b]/60 bg-black/[0.18] px-3.5 py-3 text-[12.5px] leading-[1.75] text-[#ece6da] whitespace-pre-wrap break-keep [overflow-wrap:anywhere] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#d7b77b]/40"
                            >
                                {answerText}
                            </div>
                        )}
                        {loading && (
                            <div className="flex items-center justify-between gap-3">
                                <CompletionAlertToggle variant="inline" />
                                <button type="button" onClick={handleCancel} aria-label="보고서 생성 취소" className="ml-auto text-[9px] font-bold text-muted transition-colors hover:text-white"><X size={12} className="mr-1 inline" />생성 취소</button>
                            </div>
                        )}
                    </div>
            </div>

            <div className="relative shrink-0 p-3.5 sm:p-4 bg-[#0d1728]/90 border-t border-white/10 backdrop-blur-md">
                {query.trim() && (
                    <span
                        aria-hidden="true"
                        className={`pointer-events-none absolute -top-[7px] right-5 hidden sm:block rounded-full border px-2 py-px text-[8px] font-bold tracking-[0.04em] ${vaultPersistOk ? "border-white/10 bg-[#0d1728] text-[#d7b77b]/80" : "border-amber-300/25 bg-[#2a2213] text-amber-200"}`}
                    >
                        {!vaultPersistOk
                            ? "이 브라우저는 저장이 막혀 있어 창을 닫으면 사라집니다"
                            : draftSavedTime
                                ? `이 기기에 자동 저장됨 · ${draftSavedTime}`
                                : "저장 중…"}
                    </span>
                )}
                <div className="flex gap-2 items-end">
                    <ImageUpload
                        onUpload={setSelectedImage}
                        onClear={() => setSelectedImage(null)}
                        busy={loading}
                    />
                    {/* 사실관계 입력 도우미: 쓰고 싶을 때만 여는 선택 기능. */}
                    <button
                        type="button"
                        onClick={() => setFactSheetOpen(true)}
                        aria-label="사실관계 입력 도우미"
                        aria-haspopup="dialog"
                        title="사실관계 입력 도우미 · 칸을 채우면 검토 질의로 정리해 드립니다"
                        className="w-11 h-11 shrink-0 flex items-center justify-center bg-white/5 border border-white/10 rounded-xl hover:bg-white/10 transition-all text-muted hover:text-primary active:scale-95"
                    >
                        <ClipboardList size={19} />
                    </button>
                    <textarea
                        ref={textareaRef}
                        rows={1}
                        className="editorial-input flex-1 rounded-[10px] px-4 py-3 text-sm focus:outline-none placeholder:text-white/30 resize-none min-h-[44px] max-h-[112px] custom-scrollbar leading-relaxed"
                        placeholder={selectedImage ? (window.innerWidth < 640 ? "설명 입력(선택)" : "이미지 분석을 위한 설명을 입력하거나(선택), 전송 버튼을 눌러주세요...") : window.innerWidth < 640 ? "법률 질문 입력..." : "법률 질문을 입력해보세요..."}
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key === "Enter" && !e.shiftKey) {
                                e.preventDefault();
                                handleSend();
                            }
                        }}
                    />
                    <button
                        onClick={handleSend}
                        disabled={loading}
                        aria-label="질문 전송"
                        className="bg-[#d7b77b] hover:bg-[#e1c58f] text-secondary p-3 rounded-[10px] transition-all disabled:opacity-50 shadow-[0_10px_24px_rgba(167,125,54,0.2)] active:scale-95"
                    >
                        <Send size={20} />
                    </button>
                </div>
            </div>
            {/* 입력 바의 backdrop-blur가 fixed 요소의 기준이 되므로 body에 띄운다. */}
            {factSheetOpen && createPortal(
                <FactSheetModal
                    storageKey={factSheetKey(vaultUserKey(user))}
                    initialQuestion={query}
                    onClose={closeFactSheet}
                    onInsert={(text) => applyQueryText(text, "정리한 질의")}
                />,
                document.body
            )}
        </div >
    );
}
