// Next API 라우트(서버)에서만 쓰는 AI 작업 계량 헬퍼.
// 모델 호출 전에 백엔드에서 작업 하나를 선점(queued→running)해 사용자별 호출 수·월 한도를
// 서버가 강제하고, 끝나면 실제 토큰 사용량을 기록한다.

import { GENERATION_MODEL } from './model';

export { GENERATION_MODEL };

export type BackendAuth = Record<string, string>;

export class JobGateError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const backendUrl = () => (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000').replace(/\/$/, '');

// 작업 선점·기록·저장은 가벼운 요청이다. 백엔드가 응답하지 않으면 함수 제한 시간(최대 300초)까지
// 붙잡혀 있지 않고 이 시간 안에 포기한다(콜드 스타트 여유 포함).
export const BACKEND_TIMEOUT_MS = 15000;
const backendSignal = () => AbortSignal.timeout(BACKEND_TIMEOUT_MS);
const isTimeout = (error: unknown) => error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');

async function toGateError(response: Response): Promise<JobGateError> {
  let detail: unknown;
  try {
    detail = (await response.json())?.detail;
  } catch {
    detail = undefined;
  }
  // 한도 초과·중복 사용·인증 만료는 그대로 알리고, 그 밖의 실패는 사용량을 확인할 수 없는
  // 상태이므로 모델을 호출하지 않는다(fail-closed).
  const status = [401, 409, 429].includes(response.status) ? response.status : 503;
  const message = typeof detail === 'string' && detail
    ? detail
    : status === 503 ? 'AI 사용량을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.' : '요청을 처리할 수 없습니다.';
  return new JobGateError(status, message);
}

/** 클라이언트가 만든 작업을 선점하거나, 없으면 새로 만들어 선점한다. 선점한 작업 ID를 돌려준다. */
export async function claimGenerationJob(
  auth: BackendAuth,
  { jobId, query, kind }: { jobId?: string; query: string; kind: string },
): Promise<string> {
  try {
    let claimId = jobId;
    if (!claimId) {
      const created = await fetch(`${backendUrl()}/jobs`, {
        method: 'POST',
        headers: { ...auth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: query.slice(0, 20000) || kind, kind, model: GENERATION_MODEL }),
        cache: 'no-store',
        signal: backendSignal(),
      });
      if (!created.ok) throw await toGateError(created);
      claimId = String((await created.json()).id);
    }
    const started = await fetch(`${backendUrl()}/jobs/${encodeURIComponent(claimId)}/start`, {
      method: 'POST',
      headers: auth,
      cache: 'no-store',
      signal: backendSignal(),
    });
    if (!started.ok) throw await toGateError(started);
    return claimId;
  } catch (error) {
    if (error instanceof JobGateError) throw error;
    throw new JobGateError(503, isTimeout(error)
      ? '서버 응답이 늦어 요청을 시작하지 못했습니다. 잠시 후 다시 시도해 주세요.'
      : 'AI 사용량을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.');
  }
}

export async function updateGenerationJob(auth: BackendAuth, jobId: string | undefined, payload: Record<string, unknown>) {
  if (!jobId) return;
  try {
    const response = await fetch(`${backendUrl()}/jobs/${encodeURIComponent(jobId)}`, {
      method: 'PATCH',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      cache: 'no-store',
      signal: backendSignal(),
    });
    if (!response.ok) console.error(JSON.stringify({ event: 'job_update_failed', jobId, status: response.status }));
  } catch (error) {
    console.error(JSON.stringify({ event: 'job_update_error', jobId, error: error instanceof Error ? error.message : String(error) }));
  }
}

/**
 * 생성한 보고서를 요청한 사용자의 히스토리에 저장하고 보고서 ID를 돌려준다.
 * 같은 client_request_id로 다시 저장하면 백엔드가 기존 ID를 돌려주므로 재시도해도 중복되지 않는다.
 * 저장 실패는 생성 결과 전달을 막지 않도록 null로 알린다.
 */
export async function saveHistoryReport(auth: BackendAuth, body: Record<string, unknown>, logContext: Record<string, unknown> = {}) {
  try {
    const response = await fetch(`${backendUrl()}/history`, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      cache: 'no-store',
      signal: backendSignal(),
    });
    if (!response.ok) {
      console.error(JSON.stringify({ event: 'history_save_failed', status: response.status, ...logContext }));
      return null;
    }
    const id = Number((await response.json())?.id);
    return Number.isInteger(id) && id > 0 ? id : null;
  } catch (error) {
    console.error(JSON.stringify({ event: 'history_save_error', error: error instanceof Error ? error.message : String(error), ...logContext }));
    return null;
  }
}

export function jsonError(status: number, error: string) {
  return new Response(JSON.stringify({ error }), { status, headers: { 'Content-Type': 'application/json' } });
}
