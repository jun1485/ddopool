// 문항 등록·검수·공개와 시험 요청 처리 DB 작업 모음
import pg from "pg";

// 시험 공개에 필요한 최소 공개 문항 수
const MIN_PUBLISHED_QUESTIONS = 50;

// 검수 판정별 문항 상태
const STATUS_BY_VERDICT = {
  approved: "approved",
  rejected: "retired",
  needs_fix: "needs_review",
};

export const REVIEW_VERDICTS = Object.keys(STATUS_BY_VERDICT);

// 중복 비교용 문구 정규화
export function normalizeText(input) {
  return String(input ?? "")
    .toLowerCase()
    .replace(/[^0-9a-z가-힣]/g, "");
}

// 운영 DB 작업을 트랜잭션 하나로 실행, 연습 실행이면 되돌림
export async function runTransaction(task, { dryRun = false } = {}) {
  if (!process.env.DATABASE_URL)
    throw new Error("DATABASE_URL 이 비어 있습니다");
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    await client.query("begin");
    const result = await task(client);
    await client.query(dryRun ? "rollback" : "commit");
    return result;
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

// 문항 출처와 이용 권한 확인 기록 등록
export async function registerSource(
  client,
  { name, license, sourceType, evidence, url = null, note = null },
) {
  const { rows } = await client.query(
    `insert into public.content_sources
       (name, license, source_type, rights_evidence, url, note, rights_verified_at, collected_at)
     values ($1, $2, $3::text::public.question_source_type, $4, $5, $6, now(), now())
     returning id`,
    [name, license, sourceType, evidence, url, note],
  );
  return Number(rows[0].id);
}

// 공개 중인 문항·다른 id 의 같은 문제·출처 유형 불일치 확인
async function assertImportable(client, content, sourceId) {
  // 공개 중인 문항을 덮어쓰면 검수 대기로 내려가 앱에서 사라짐
  const { rows: published } = await client.query(
    "select id from public.questions where id = any($1::text[]) and status = 'published'",
    [content.questions.map((question) => question.id)],
  );
  if (published.length > 0)
    throw new Error(
      `공개 중인 문항 ${published.length}개가 섞여 있습니다. 문구 수정은 fix-particles.mjs --sync-db 로 반영합니다`,
    );

  const { rows: existing } = await client.query(
    "select id, exam_id, prompt from public.questions where exam_id = any($1::text[])",
    [content.exams.map((exam) => exam.id)],
  );
  const idByPrompt = new Map(
    existing.map((row) => [
      `${row.exam_id}:${normalizeText(row.prompt)}`,
      row.id,
    ]),
  );
  const duplicates = content.questions.flatMap((question) => {
    const existingId = idByPrompt.get(
      `${question.examId}:${normalizeText(question.prompt)}`,
    );
    return existingId == null || existingId === question.id
      ? []
      : [`${question.id} ↔ 기존 ${existingId}`];
  });
  if (duplicates.length > 0)
    throw new Error(
      `DB 중복 문항 ${duplicates.length}건: ${duplicates.join(", ")}`,
    );

  if (sourceId == null) return;
  const { rows: sources } = await client.query(
    "select source_type from public.content_sources where id = $1",
    [sourceId],
  );
  if (sources.length === 0)
    throw new Error(`출처 조회 실패: content_sources.id=${sourceId}`);
  const mismatched = content.questions.filter(
    (question) =>
      question.sourceId == null &&
      (question.sourceType ?? "manual") !== sources[0].source_type,
  );
  if (mismatched.length > 0)
    throw new Error(
      `출처 유형 불일치 ${mismatched.length}건: 출처 ${sources[0].source_type}, 예) ${mismatched[0].id}`,
    );
}

// 콘텐츠 JSON 의 시험·과목·문항 등록
export async function importContent(
  client,
  content,
  { status = "needs_review", sourceId = null } = {},
) {
  await assertImportable(client, content, sourceId);

  const { rows: exams } = await client.query(
    `insert into public.exams (id, title, short_title, description, icon)
     select id, title, short_title, description, icon
     from jsonb_to_recordset($1::jsonb)
       as item(id text, title text, short_title text, description text, icon text)
     on conflict (id) do update set
       title = excluded.title, short_title = excluded.short_title,
       description = excluded.description, icon = excluded.icon
     returning id`,
    [
      JSON.stringify(
        content.exams.map((exam) => ({
          id: exam.id,
          title: exam.title,
          short_title: exam.shortTitle,
          description: exam.description ?? "",
          icon: exam.icon ?? "📚",
        })),
      ),
    ],
  );

  await client.query(
    `insert into public.exam_subjects (exam_id, name, sort_order)
     select exam_id, name, sort_order
     from jsonb_to_recordset($1::jsonb)
       as item(exam_id text, name text, sort_order int)
     on conflict (exam_id, name) do nothing`,
    [
      JSON.stringify(
        content.exams.flatMap((exam) =>
          exam.subjects.map((name, index) => ({
            exam_id: exam.id,
            name,
            sort_order: index,
          })),
        ),
      ),
    ],
  );

  if (sourceId != null && content.exams.length === 1)
    await client.query(
      "update public.content_sources set exam_id = $1 where id = $2 and exam_id is null",
      [content.exams[0].id, sourceId],
    );

  const { rows: questions } = await client.query(
    `insert into public.questions
       (id, exam_id, subject, prompt, choices, answer_index, explanation,
        difficulty, status, source_type, source_id)
     select id, exam_id, subject, prompt, choices, answer_index, explanation,
       difficulty, $2::text::public.question_status,
       source_type::public.question_source_type, source_id
     from jsonb_to_recordset($1::jsonb)
       as item(id text, exam_id text, subject text, prompt text, choices jsonb,
         answer_index smallint, explanation text, difficulty smallint,
         source_type text, source_id bigint)
     on conflict (id) do update set
       exam_id = excluded.exam_id, subject = excluded.subject,
       prompt = excluded.prompt, choices = excluded.choices,
       answer_index = excluded.answer_index, explanation = excluded.explanation,
       difficulty = excluded.difficulty, status = excluded.status,
       source_type = excluded.source_type, source_id = excluded.source_id
     returning id`,
    [
      JSON.stringify(
        content.questions.map((question) => ({
          id: question.id,
          exam_id: question.examId,
          subject: question.subject,
          prompt: question.prompt,
          choices: question.choices,
          answer_index: question.answerIndex,
          explanation: question.explanation ?? "",
          difficulty: question.difficulty ?? null,
          source_type: question.sourceType ?? "manual",
          source_id: question.sourceId ?? sourceId,
        })),
      ),
      status,
    ],
  );
  return { exams: exams.length, questions: questions.length };
}

// 검수 판정 기록과 상태 전환, 시험 단위면 검수 대기 문항 전체
export async function reviewQuestions(
  client,
  { id, examId, verdict, note = null },
) {
  const { rows: targets } = await client.query(
    id
      ? "select id from public.questions where id = $1"
      : "select id from public.questions where exam_id = $1 and status = 'needs_review'",
    [id ?? examId],
  );
  if (targets.length === 0) throw new Error("검수할 문항이 없습니다");

  const ids = targets.map((row) => row.id);
  const status = STATUS_BY_VERDICT[verdict];
  await client.query(
    `insert into public.question_reviews (question_id, verdict, note)
     select question_id, $2::text::public.review_verdict, $3::text
     from unnest($1::text[]) as question_id`,
    [ids, verdict, note],
  );
  await client.query(
    `update public.questions set
       status = $2::text::public.question_status,
       retired_at = case when $2::text = 'retired' then now() else retired_at end
     where id = any($1::text[])`,
    [ids, status],
  );
  return { count: ids.length, status };
}

// 승인 문항 공개, 공개 문항이 충분한 초안 시험은 활성화
export async function publishQuestions(client, { id, examId }) {
  const { rows: published } = await client.query(
    `update public.questions set status = 'published', published_at = now()
     where ${id ? "id" : "exam_id"} = $1 and status = 'approved'
     returning exam_id`,
    [id ?? examId],
  );
  if (published.length === 0) throw new Error("공개할 승인 문항이 없습니다");

  const publishedExamId = published[0].exam_id;
  await client.query(
    `update public.exams e set status = 'active', published_at = now()
     where e.id = $1 and e.status = 'draft'
       and (select count(*) from public.questions q
            where q.exam_id = e.id and q.status = 'published') >= $2`,
    [publishedExamId, MIN_PUBLISHED_QUESTIONS],
  );
  const { rows: exams } = await client.query(
    "select status from public.exams where id = $1",
    [publishedExamId],
  );
  return { count: published.length, examStatus: exams[0].status };
}

// 시험 요청 상태·메모·연결 시험 변경
export async function changeRequestStatus(
  client,
  { id, status, note = null, examId = null },
) {
  const { rows: found } = await client.query(
    `select r.status, e.status as exam_status
     from public.exam_requests r
     left join public.exams e on e.id = coalesce($2::text, r.published_exam_id)
     where r.id::text = $1`,
    [id, examId],
  );
  if (found.length === 0) throw new Error("존재하지 않는 요청입니다");
  // 공개 알림을 누른 사용자가 열 수 있는 시험만 연결
  if (status === "published" && found[0].exam_status !== "active")
    throw new Error(
      "published 전환은 --exam-id 로 공개 중인 시험을 연결해야 합니다",
    );

  const { rows } = await client.query(
    `update public.exam_requests set
       status = $2::text::public.exam_request_status,
       admin_note = coalesce($3::text, admin_note),
       published_exam_id = coalesce($4::text, published_exam_id)
     where id::text = $1
     returning display_name, status, vote_count, published_exam_id`,
    [id, status, note, examId],
  );
  return { ...rows[0], previousStatus: found[0].status };
}
