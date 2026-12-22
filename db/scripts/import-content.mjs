// 검증을 통과한 콘텐츠 JSON 을 운영 DB 에 등록
// 사용법: node --env-file=../.env.neon scripts/import-content.mjs [JSON경로] [--status needs_review] [--source-id <content_sources.id>] [--dry-run]
// 파일 포맷: packages/contracts ContentBundle 타입 (exams + questions)
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { importContent, normalizeText, runTransaction } from "./content-db.mjs";

const scriptDir = dirname(fileURLToPath(import.meta.url));

// 콘텐츠 JSON 구조 검증 (파일 내 중복 문제 포함)
function validateContent(content) {
  const errors = [];
  const examIds = new Set();
  const promptKeys = new Map();

  if (!Array.isArray(content.exams) || content.exams.length === 0) {
    errors.push("exams 배열이 비어 있습니다");
  }
  for (const exam of content.exams ?? []) {
    if (!exam.id || !exam.title || !exam.shortTitle) {
      errors.push(
        `시험 필수 필드 누락: ${JSON.stringify(exam.id ?? exam.title)}`,
      );
      continue;
    }
    if (!Array.isArray(exam.subjects) || exam.subjects.length === 0) {
      errors.push(`시험 과목 누락: ${exam.id}`);
    }
    examIds.add(exam.id);
  }

  if (!Array.isArray(content.questions)) {
    errors.push("questions 배열이 없습니다");
  }
  for (const question of content.questions ?? []) {
    const label = question.id ?? "(id 없음)";
    if (
      !question.id ||
      !question.examId ||
      !question.subject ||
      !question.prompt
    ) {
      errors.push(`문제 필수 필드 누락: ${label}`);
      continue;
    }
    if (!examIds.has(question.examId)) {
      errors.push(`존재하지 않는 examId 참조: ${label} → ${question.examId}`);
    }
    if (
      !Array.isArray(question.choices) ||
      question.choices.length < 2 ||
      question.choices.length > 6
    ) {
      errors.push(`보기 개수 범위(2~6) 위반: ${label}`);
      continue;
    }
    if (
      !Number.isInteger(question.answerIndex) ||
      question.answerIndex < 0 ||
      question.answerIndex >= question.choices.length
    ) {
      errors.push(`answerIndex 범위 위반: ${label}`);
    }
    if (new Set(question.choices).size !== question.choices.length) {
      errors.push(`중복 보기 존재: ${label}`);
    }

    // 파일 내 동일 시험 중복 문항 탐지
    const promptKey = `${question.examId}:${normalizeText(question.prompt)}`;
    if (promptKeys.has(promptKey)) {
      errors.push(`파일 내 중복 문항: ${label} ↔ ${promptKeys.get(promptKey)}`);
    } else {
      promptKeys.set(promptKey, label);
    }
  }
  return errors;
}

// 오류 메시지 출력 뒤 종료
function fail(message) {
  console.error(message);
  process.exit(1);
}

const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    status: { type: "string", default: "needs_review" },
    "source-id": { type: "string" },
    "dry-run": { type: "boolean", default: false },
  },
});
const dryRun = options["dry-run"];
const sourceId =
  options["source-id"] == null ? null : Number(options["source-id"]);

if (!["imported", "needs_review"].includes(options.status))
  fail("새 콘텐츠는 검수 대기로만 등록할 수 있습니다");
if (sourceId != null && !(Number.isInteger(sourceId) && sourceId > 0))
  fail("--source-id 는 content_sources 의 양의 정수 id 여야 합니다");

const file = positionals[0]
  ? resolve(process.cwd(), positionals[0])
  : resolve(scriptDir, "..", "seed", "initial-content.json");
const content = JSON.parse(readFileSync(file, "utf8"));
const structureErrors = validateContent(content);
if (structureErrors.length > 0)
  fail(
    `검증 실패 ${structureErrors.length}건:\n${structureErrors.map((error) => `- ${error}`).join("\n")}`,
  );

if (dryRun && !process.env.DATABASE_URL) {
  console.log(
    `구조 검증 통과 (dry-run): 시험 ${content.exams.length}개, 문제 ${content.questions.length}개\n` +
      "DATABASE_URL 이 없어 DB 등록 연습은 생략했습니다",
  );
  process.exit(0);
}

try {
  const result = await runTransaction(
    (client) =>
      importContent(client, content, { status: options.status, sourceId }),
    { dryRun },
  );
  console.log(
    `등록 완료: 시험 ${result.exams}개, 문제 ${result.questions}개 (status=${options.status})${dryRun ? " (dry-run, 되돌림)" : ""}`,
  );
} catch (error) {
  fail(`등록 실패: ${error.message}`);
}
