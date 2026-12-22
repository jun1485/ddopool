import assert from "node:assert/strict";
import { test } from "node:test";

import {
  fixQuestionText,
  fixQuotedParticles,
  removeAnswerHint,
} from "./question-text.mjs";

test("따옴표 용어 뒤 을·를·이·가 조사를 받침에 맞춤", () => {
  assert.equal(
    fixQuotedParticles("‘데이터’을 기준으로"),
    "‘데이터’를 기준으로",
  );
  assert.equal(fixQuotedParticles("‘지식’를 설명한"), "‘지식’을 설명한");
  assert.equal(fixQuotedParticles("‘DBMS’이 담당"), "‘DBMS’가 담당");
  assert.equal(
    fixQuotedParticles("‘RAM’과 ‘ROM’와 비교"),
    "‘RAM’과 ‘ROM’과 비교",
  );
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
