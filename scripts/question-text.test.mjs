import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

import {
  fixQuestionText,
  fixQuotedParticles,
  removeAnswerHint,
  revealsAnswerTerm,
} from "./question-text.mjs";

const bundleDir = new URL("../db/seed/bundles/", import.meta.url);
// 시드 번들 전체 문항
const bundleQuestions = readdirSync(bundleDir)
  .filter((name) => name.endsWith(".json"))
  .flatMap(
    (name) =>
      JSON.parse(readFileSync(new URL(name, bundleDir), "utf8")).questions,
  );

test("따옴표 용어 뒤 을·를·이·가 조사를 받침에 맞춤", () => {
  assert.equal(
    fixQuotedParticles("‘데이터’을 기준으로"),
    "‘데이터’를 기준으로",
  );
  assert.equal(fixQuotedParticles("‘지식’를 설명한"), "‘지식’을 설명한");
  assert.equal(fixQuotedParticles("‘DBMS’이 담당"), "‘DBMS’가 담당");
  assert.equal(
    fixQuotedParticles("'탄력성(elasticity)'가 뜻하는 것은?"),
    "'탄력성(elasticity)'이 뜻하는 것은?",
  );
  assert.equal(
    fixQuotedParticles("‘RAM’과 ‘ROM’와 비교"),
    "‘RAM’과 ‘ROM’과 비교",
  );
});

test("따옴표 용어 뒤 이라는·라는을 받침에 맞춤", () => {
  assert.equal(fixQuotedParticles("‘수용하다’이라는 뜻"), "‘수용하다’라는 뜻");
  assert.equal(fixQuotedParticles("‘정확한’라는 뜻"), "‘정확한’이라는 뜻");
});

test("조사가 아닌 이어진 말은 그대로 둠", () => {
  assert.equal(fixQuotedParticles("‘데이터’이다."), "‘데이터’이다.");
  assert.equal(fixQuotedParticles("‘데이터’에 대한"), "‘데이터’에 대한");
});

test("연결형 문제의 정답 개념 앞말 제거", () => {
  assert.equal(
    removeAnswerHint(
      "[네트워크일반] ‘지연시간’을 기준으로 개념과 설명이 바르게 연결된 것은?",
    ),
    "[네트워크일반] 개념과 설명이 바르게 연결된 것은?",
  );
  assert.equal(
    removeAnswerHint(
      "[조사방법과 설계] ‘귀납법’을 중심으로 개념과 설명이 올바르게 연결된 것은?",
    ),
    "[조사방법과 설계] 개념과 설명이 올바르게 연결된 것은?",
  );
  assert.equal(
    removeAnswerHint("‘ALU’에 대한 설명으로 가장 적절한 것은?"),
    "‘ALU’에 대한 설명으로 가장 적절한 것은?",
  );
});

test("지문 따옴표 용어가 정답 보기에만 있으면 정답 노출", () => {
  assert.equal(
    revealsAnswerTerm({
      prompt: "[리눅스 일반] ‘ls’의 올바른 사용 사례는?",
      choices: ["설정 파일을 백업 이름으로 복사한다.", "ls -l로 권한을 본다."],
      answerIndex: 1,
    }),
    true,
  );
  assert.equal(
    revealsAnswerTerm({
      prompt: "‘르’ 불규칙 활용의 예로 옳은 것은?",
      choices: ["따르다 → 따라", "흐르다 → 흘러"],
      answerIndex: 1,
    }),
    false,
  );
  assert.equal(
    revealsAnswerTerm({
      prompt: "‘다르다’와 ‘틀리다’의 쓰임이 옳은 것은?",
      choices: ["성격이 서로 다르다", "계산이 다르니 다시 확인해라"],
      answerIndex: 0,
    }),
    false,
  );
});

test("영문 용어가 한쪽에 포함되기만 해도 정답 노출", () => {
  assert.equal(
    revealsAnswerTerm({
      prompt: "다음 설명에 해당하는 개념은? HTTP 통신을 암호화한다.",
      choices: ["CPU", "HTTPS"],
      answerIndex: 1,
    }),
    true,
  );
  assert.equal(
    revealsAnswerTerm({
      prompt: "[컴퓨터 일반] ‘HTTPS’에 대한 설명으로 옳은 것은?",
      choices: ["HTTP 통신을 암호화한다.", "명령어를 해석한다."],
      answerIndex: 0,
    }),
    true,
  );
  assert.equal(
    revealsAnswerTerm({
      prompt: "다음 설명에 해당하는 개념은? 출발지 IP 주소를 위조한다.",
      choices: ["IPS", "IP 스푸핑"],
      answerIndex: 1,
    }),
    true,
  );
});

test("한글 용어의 낱말이 모두 나오면 정답 노출", () => {
  assert.equal(
    revealsAnswerTerm({
      prompt: "다음 설명에 해당하는 개념은? 작은 코드 단위를 보는 테스트이다.",
      choices: ["단위 테스트", "리팩터링"],
      answerIndex: 0,
    }),
    true,
  );
  assert.equal(
    revealsAnswerTerm({
      prompt: "개념과 설명이 바르게 연결된 것은?",
      choices: [
        "리팩터링 — 작은 코드 단위를 보는 테스트이다.",
        "단위 테스트 — 작은 코드 단위를 보는 테스트이다.",
      ],
      answerIndex: 1,
    }),
    true,
  );
});

test("영어 시험도 따옴표 용어는 정답 노출", () => {
  assert.equal(
    revealsAnswerTerm({
      examId: "toeic-rc",
      prompt: "‘finalize’의 쓰임으로 옳은 것은?",
      choices: ["finalize the budget", "attend a meeting"],
      answerIndex: 0,
    }),
    true,
  );
});

test("공통 질문·숫자 보기·영어 낱말 겹침은 정답 노출이 아님", () => {
  assert.equal(
    revealsAnswerTerm({
      prompt:
        "다음 설명에 해당하는 빅데이터 개념은? 규모와 속도가 큰 자료이다.",
      choices: ["데이터 윤리", "빅데이터"],
      answerIndex: 1,
    }),
    false,
  );
  assert.equal(
    revealsAnswerTerm({
      prompt: "int a = 5; 일 때 a++ 의 값은?",
      choices: ["4", "5"],
      answerIndex: 1,
    }),
    false,
  );
  assert.equal(
    revealsAnswerTerm({
      examId: "toeic-rc",
      prompt: "We need to ___ the final budget.",
      choices: ["finance", "finalize"],
      answerIndex: 1,
    }),
    false,
  );
});

test("시드 번들에 지문 용어로 정답이 드러나는 문항 없음", () => {
  assert.deepEqual(
    bundleQuestions.filter(revealsAnswerTerm).map((question) => question.id),
    [],
  );
});

test("시드 번들에 조사나 정답 앞말을 고칠 문항 없음", () => {
  assert.deepEqual(
    bundleQuestions.filter(fixQuestionText).map((question) => question.id),
    [],
  );
});

test("바뀐 것이 없는 문항은 null", () => {
  assert.equal(
    fixQuestionText({
      prompt: "정답은?",
      explanation: "해설이다.",
      choices: ["가", "나"],
    }),
    null,
  );
});
