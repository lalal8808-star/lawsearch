import chromium from '@sparticuz/chromium';
import puppeteer from 'puppeteer-core';
import { jsonError } from '@/utils/server-jobs';

// 저장된 보고서를 웹에서 인쇄하는 것과 같은 A4 양식의 PDF로 만든다.
// (헤르메스 텔레그램 봇 등 API 키 사용처가 보고서를 파일로 첨부할 때 쓴다)
// 헤드리스 Chromium으로 /report 화면을 열어 인쇄용 CSS(globals.css의 @media print) 그대로 출력한다.
export const maxDuration = 60;

const backendUrl = () => (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000').replace(/\/$/, '');

// 서버 환경에는 한글 시스템 글꼴이 없다. 라틴 전용 UI 글꼴(Geist)로 지정된 한글이 깨지지 않도록
// PDF 렌더링 때만 한글을 지원하는 본문 웹폰트(Noto Serif KR)를 전체에 적용한다.
const PDF_FONT_CSS = `body, body * { font-family: var(--font-editorial), "Noto Serif KR", serif !important; }`;

function authHeaders(req: Request): Record<string, string> | null {
  const apiKey = req.headers.get('x-api-key');
  if (apiKey) return { 'X-API-Key': apiKey };
  const authorization = req.headers.get('authorization');
  if (authorization?.startsWith('Bearer ')) return { Authorization: authorization };
  return null;
}

async function launchBrowser() {
  // 로컬 개발에서는 설치된 Chrome을 쓴다(@sparticuz/chromium 바이너리는 Linux 전용).
  const localChrome = process.env.CHROME_EXECUTABLE_PATH;
  if (localChrome) return puppeteer.launch({ executablePath: localChrome, headless: true, args: ['--lang=ko-KR'] });
  return puppeteer.launch({
    args: [...chromium.args, '--lang=ko-KR'],
    executablePath: await chromium.executablePath(),
    headless: true,
  });
}

export async function GET(req: Request) {
  const auth = authHeaders(req);
  if (!auth) return jsonError(401, 'X-API-Key 또는 로그인 토큰이 필요합니다.');
  const id = new URL(req.url).searchParams.get('id') || '';
  if (!/^\d+$/.test(id)) return jsonError(400, '보고서 번호(id)가 올바르지 않습니다.');

  // 보고서 조회 자체가 소유자 확인이다: 백엔드가 본인 보고서가 아니면 404를 준다.
  const detailRes = await fetch(`${backendUrl()}/history/${id}`, { headers: auth, cache: 'no-store' });
  if (!detailRes.ok) {
    return jsonError(detailRes.status === 401 ? 401 : 404, detailRes.status === 401 ? '인증에 실패했습니다.' : '보고서를 찾을 수 없습니다.');
  }
  const detail = await detailRes.json();
  const report = {
    reportId: String(detail.id),
    query: detail.query,
    answer: detail.answer,
    sources: detail.sources || [],
    evidenceManifest: detail.evidence_manifest || [],
    engine: detail.engine,
    createdAt: detail.created_at,
    chat_history: [],
    visionData: detail.analysis || null,
  };

  const started = Date.now();
  const timings: Record<string, number> = {};
  const mark = (name: string) => { timings[name] = Date.now() - started; };
  const browser = await launchBrowser();
  mark('launch_ms');
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1240, height: 1754 });
    // 날짜·시각을 웹에서 보는 것과 같게(한국어, 한국 시간) 표시한다. 서버 기본값은 en-US/UTC다.
    await page.emulateTimezone('Asia/Seoul');
    await page.setExtraHTTPHeaders({ 'Accept-Language': 'ko-KR,ko;q=0.9' });
    // 보고서 화면은 sessionStorage의 보고서를 그대로 렌더링한다(로그인 없이 내용만 그림).
    await page.evaluateOnNewDocument((data: string) => {
      sessionStorage.setItem('jonglaw_last_report', data);
    }, JSON.stringify(report));
    await page.goto(`${new URL(req.url).origin}/report`, { waitUntil: 'load', timeout: 30000 });
    mark('load_ms');
    await page.waitForSelector('#report-to-print', { timeout: 15000 });
    await page.addStyleTag({ content: PDF_FONT_CSS });
    // 한글 웹폰트 조각(unicode-range)이 모두 내려받아질 때까지 기다린다.
    await page.waitForNetworkIdle({ idleTime: 400, timeout: 15000 }).catch(() => undefined);
    await page.evaluate(() => document.fonts.ready.then(() => true));
    mark('ready_ms');
    const pdf = await page.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true });
    mark('pdf_ms');
    console.info(JSON.stringify({ event: 'report_pdf', id, bytes: pdf.length, ...timings }));
    const filename = `JongLaw-legal-review-${id}.pdf`;
    return new Response(Buffer.from(pdf), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (error) {
    console.error(JSON.stringify({ event: 'report_pdf_error', id, error: error instanceof Error ? error.message : String(error) }));
    return jsonError(500, 'PDF 생성에 실패했습니다.');
  } finally {
    await browser.close();
  }
}
