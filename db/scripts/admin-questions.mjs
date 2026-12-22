// 문제 출처 등록·검수·공개 운영 CLI
// 사용법 (db 폴더에서 node --env-file=../.env.neon scripts/admin-questions.mjs <명령>):
//   list [--status needs_review] [--exam <examId>] [--limit 30]
//   show <questionId>
//   add-source --name "이름" --license "라이선스" --type <ai_generated|manual|public_past_exam> --evidence "이용 권한 근거" [--url 주소] [--note "메모"]
//   review <questionId> <approved|rejected|needs_fix> [--note "메모"]
//   review --exam <examId> <approved|rejected|needs_fix> --note "검수 방법"
//   publish --id <questionId> | --exam <examId>
// 모든 명령은 --dry-run 으로 되돌리는 연습 실행 가능
import { parseArgs } from "node:util";

import {
  REVIEW_VERDICTS,
  publishQuestions,
  registerSource,
  reviewQuestions,
  runTransaction,
} from "./content-db.mjs";

const SOURCE_TYPES = ["ai_generated", "manual", "public_past_exam"];

// 검수 대상 문제 목록
async function listQuestions(client, { status, exam, limit }) {
  const { rows } = await client.query(
    `select id, exam_id, subject, prompt, status, source_type, version
     from public.questions
     where ($1::text is null or status::text = $1) and ($2::text is null or exam_id = $2)
     order by exam_id, id limit $3`,
    [status ?? null, exam ?? null, Number(limit)],
  );
  if (rows.length === 0) return "표시할 문제가 없습니다";
  return rows
    .map(
      (question) =>
        `[${question.status}] ${question.id} (${question.exam_id} · ${question.subject} · ${question.source_type} · v${question.version})\n  ${question.prompt.slice(0, 60)}${question.prompt.length > 60 ? "…" : ""}`,
    )
    .join("\n");
}

// 문제 상세
async function showQuestion(client, _options, [id]) {
  const { rows } = await client.query(
    "select * from public.questions where id = $1",
    [id],
  );
  if (rows.length === 0) throw new Error("존재하지 않는 문제입니다");
  const [question] = rows;
  const choices = question.choices.map(
    (choice, index) =>
      `${index === question.answer_index ? "✓" : " "} ${index}. ${choice}`,
  );
  return [
    `[${question.status}] ${question.id} (${question.exam_id} · ${question.subject} · v${question.version})`,
    `\n${question.prompt}\n`,
    ...choices,
    `\n해설: ${question.explanation}`,
  ].join("\n");
}

// 문항 출처 등록
async function addSource(client, { name, license, type, evidence, url, note }) {
  if (!name || !license || !evidence || !SOURCE_TYPES.includes(type))
    throw new Error(
      `add-source 는 --name --license --evidence 와 --type <${SOURCE_TYPES.join("|")}> 가 필요합니다`,
    );
  const id = await registerSource(client, {
    name,
    license,
    sourceType: type,
    evidence,
    url,
    note,
  });
  return `출처 등록 완료: id=${id}`;
}

// 검수 판정 기록, 시험 단위 일괄 판정은 검수 방법 메모 필수
async function review(client, { exam, note }, args) {
  const [id, verdict] = exam ? [undefined, args[0]] : args;
  if (!(id || exam) || !REVIEW_VERDICTS.includes(verdict))
    throw new Error(
      `review 는 <questionId> 또는 --exam <examId> 와 <${REVIEW_VERDICTS.join("|")}> 가 필요합니다`,
    );
  if (exam && !note)
    throw new Error("시험 단위 검수는 --note 로 검수 방법을 남겨야 합니다");
  const { count, status } = await reviewQuestions(client, {
    id,
    examId: exam,
    verdict,
    note,
  });
  return `검수 완료: ${count}문항 → ${status}`;
}

// 승인 문제 공개 전환
async function publish(client, { id, exam }) {
  if (!id && !exam)
    throw new Error(
      "publish 는 --id <questionId> 또는 --exam <examId> 가 필요합니다",
    );
  const { count, examStatus } = await publishQuestions(client, {
    id,
    examId: exam,
  });
  return `공개 완료: ${count}문항, 시험 상태 ${examStatus}`;
}

const COMMANDS = {
  list: listQuestions,
  show: showQuestion,
  "add-source": addSource,
  review,
  publish,
};

const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    status: { type: "string" },
    exam: { type: "string" },
    id: { type: "string" },
    limit: { type: "string", default: "30" },
    name: { type: "string" },
    license: { type: "string" },
    type: { type: "string" },
    evidence: { type: "string" },
    url: { type: "string" },
    note: { type: "string" },
    "dry-run": { type: "boolean", default: false },
  },
});
const [command, ...args] = positionals;
const dryRun = options["dry-run"];

try {
  const run = COMMANDS[command];
  if (!run)
    throw new Error(
      `사용법: node scripts/admin-questions.mjs <${Object.keys(COMMANDS).join("|")}> ...`,
    );
  const message = await runTransaction((client) => run(client, options, args), {
    dryRun,
  });
  console.log(`${message}${dryRun ? " (dry-run, 되돌림)" : ""}`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
