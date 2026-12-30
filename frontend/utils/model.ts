// AI Gateway로 보고서·채팅을 생성하는 모델. 바꿀 때는 이 파일과 백엔드 비용 단가 환경변수
// (lawsearch-api의 AI_INPUT_USD_PER_MILLION / AI_OUTPUT_USD_PER_MILLION)를 함께 바꾼다.
export const GENERATION_MODEL = 'anthropic/claude-opus-5.6';

/** 화면·히스토리에 표시하는 엔진 이름(제공사 접두어 제거). 예전 작업의 'openai/…'에도 쓴다. */
export const engineLabel = (model: string) => model.replace(/^[a-z0-9-]+\//i, '');
export const GENERATION_MODEL_LABEL = engineLabel(GENERATION_MODEL);

// Claude Opus 5.6은 temperature를 받지 않고 생각(thinking)을 끌 수 없다. 깊이는 effort로만 조절한다.
export const GENERATION_PROVIDER_OPTIONS = { anthropic: { effort: 'medium' } };

// 요청당 출력 상한. 생각 토큰도 여기에 포함되므로 본문 길이보다 넉넉해야 답변이 잘리지 않는다.
export const MAX_OUTPUT_TOKENS = { report: 16000, chat: 8000, analysis: 16000 };

// 보고서 화면·PDF·Word·텔레그램이 모두 표를 그리지 못해 '| 구분 | 내용 |' 원문이 그대로 노출된다.
export const OUTPUT_FORMAT_RULE = `\n\n[출력 형식]\n- 결과를 보여주는 화면이 마크다운 표를 지원하지 않습니다. 표(| 로 나눈 형식)는 쓰지 말고, 비교하거나 정리할 내용은 목록이나 문장으로 쓰십시오.`;
