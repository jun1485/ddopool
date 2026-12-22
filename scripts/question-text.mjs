// 자동 생성 문항 문구 교정 묶음
import { endsWithFinalConsonant, fixParticles } from "./korean-particles.mjs";

const WITH_FINAL = {
  을: "을",
  를: "을",
  이: "이",
  가: "이",
  은: "은",
  는: "은",
  과: "과",
  와: "과",
};
const WITHOUT_FINAL = {
  을: "를",
  를: "를",
  이: "가",
  가: "가",
  은: "는",
  는: "는",
  과: "와",
  와: "와",
};

// 따옴표로 묶은 용어 뒤 조사 교정
export function fixQuotedParticles(text) {
  return text.replace(
    /([‘“'])([^’”'"\n]{1,40})([’”'])(을|를|이|가|은|는|과|와)(?=[\s,.?!)]|$)/g,
    (_, open, word, close, particle) =>
      `${open}${word}${close}${(endsWithFinalConsonant(word) ? WITH_FINAL : WITHOUT_FINAL)[particle]}`,
  );
}

// 연결형 문제에서 정답 개념을 드러내는 앞말 제거
export function removeAnswerHint(prompt) {
  return prompt.replace(
    /[‘“'][^’”'"\n]{1,40}[’”'](?:을|를) (?:기준|중심)으로 (개념과 설명이 (?:바르게|올바르게) 연결된 것은\?)/,
    "$1",
  );
}

// 지문 따옴표 용어가 정답 보기에만 들어 있는 문항 판정
export function revealsAnswerTerm(question) {
  // 용언 용어는 활용형까지 같은 용어로 판정
  const terms = [
    ...question.prompt.matchAll(/[‘“']([^’”'"\n]{1,40})[’”']/g),
  ].map(([, term]) => term.toLowerCase().replace(/(..)다$/, "$1"));
  return terms.some(
    (term) =>
      question.choices.filter((choice) => choice.toLowerCase().includes(term))
        .length === 1 &&
      question.choices[question.answerIndex].toLowerCase().includes(term),
  );
}

// 문장 단위 문구 교정
export function fixText(text) {
  return fixQuotedParticles(fixParticles(text));
}

// 문항 하나의 문구 교정 결과, 바뀐 것이 없으면 null
export function fixQuestionText(question) {
  const prompt = removeAnswerHint(fixText(question.prompt));
  const explanation = fixText(question.explanation);
  const choices = question.choices.map(fixText);
  const changed =
    prompt !== question.prompt ||
    explanation !== question.explanation ||
    choices.some((choice, index) => choice !== question.choices[index]);
  return changed ? { prompt, explanation, choices } : null;
}
