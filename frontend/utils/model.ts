// AI Gateway로 보고서·채팅을 생성하는 모델. 바꿀 때는 이 파일과 백엔드 비용 단가 환경변수
// (lawsearch-api의 AI_INPUT_USD_PER_MILLION / AI_OUTPUT_USD_PER_MILLION)를 함께 바꾼다.
export const GENERATION_MODEL = 'openai/gpt-6.1-sol';
// 화면·히스토리에 표시하는 엔진 이름
export const GENERATION_MODEL_LABEL = GENERATION_MODEL.replace(/^openai\//, '');
