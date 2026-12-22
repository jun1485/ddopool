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
  이라는: "이라는",
  라는: "이라는",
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
  이라는: "라는",
  라는: "라는",
};

// 따옴표로 묶은 용어 뒤 조사 교정
export function fixQuotedParticles(text) {
  return text.replace(
    /([‘“'])([^’”'"\n]{1,40})([’”'])(이라는|라는|을|를|이|가|은|는|과|와)(?=[\s,.?!)]|$)/g,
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

// 영문 낱말 목록
const latinWords = (text) => text.match(/[a-z][a-z0-9/+.-]+/g) ?? [];

// 두 글이 같은 영문 용어를 쓰는지 판정, HTTP 와 HTTPS 처럼 한쪽이 다른 쪽에 포함돼도 같은 용어
const sharesLatin = (a, b) =>
  latinWords(a).some((word) => b.includes(word)) ||
  latinWords(b).some((word) => a.includes(word));

// 용어의 낱말이 글에 모두 나오는지 판정
const mentions = (text, term) =>
  term.split(/[\s·]+/).every((word) => text.includes(word));

// 지문과 정답 보기에만 겹치는 용어로 정답이 드러나는 문항 판정
export function revealsAnswerTerm({ examId, prompt, choices, answerIndex }) {
  // 조건에 맞는 보기가 정답 하나뿐인지 판정
  const onlyAnswer = (matches) =>
    choices.every(
      (choice, index) =>
        matches(choice.toLowerCase()) === (index === answerIndex),
    );
  const question = prompt.toLowerCase().replace(/^\[[^\]]*\]\s*/, "");
  // 공통 질문 뒤에 붙은 설명·사례
  const description = question.replace(/^[^?]*\?\s*(?=\S)/, "");
  // 용언 용어는 활용형까지 같은 용어로 판정
  const quoted = [...question.matchAll(/[‘“']([^’”'"\n]{1,40})[’”']/g)].map(
    ([, term]) => term.replace(/(..)다$/, "$1"),
  );
  const revealsQuoted = quoted.some(
    (term) =>
      onlyAnswer((choice) => choice.includes(term)) ||
      onlyAnswer((choice) => mentions(choice, term)),
  );
  // 영어 시험은 영어 낱말이 곧 문제 내용이라 따옴표 용어만 확인
  if (revealsQuoted || examId === "toeic-rc") return revealsQuoted;

  return (
    // 숫자·기호뿐인 보기는 계산 문제 지문과 겹쳐도 제외
    onlyAnswer(
      (choice) => /[a-z가-힣]/.test(choice) && mentions(description, choice),
    ) ||
    latinWords(question).some(
      (term) =>
        onlyAnswer((choice) => latinWords(choice).includes(term)) ||
        onlyAnswer((choice) => sharesLatin(choice, term)),
    ) ||
    // 연결형 보기는 용어가 자기 설명에 나오는지 판정
    onlyAnswer((choice) => {
      const [term, text] = choice.split(" — ");
      return text != null && (mentions(text, term) || sharesLatin(text, term));
    })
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
