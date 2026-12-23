import { PGlite } from "@electric-sql/pglite";
import { readFileSync, readdirSync } from "node:fs";
import assert from "node:assert/strict";

import {
  changeRequestStatus,
  importContent,
  publishQuestions,
  registerSource,
  reviewQuestions,
} from "../db/scripts/content-db.mjs";

const db = new PGlite();
await db.exec(`
  create role anonymous;
  create role authenticated;
  create role neon_superuser;
  create role authenticator login;
  grant anonymous, authenticated to authenticator;
  create schema auth;
  create schema neon_auth;
  create table neon_auth."user"(id uuid primary key, email text not null default '', created_at timestamptz default now());
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anonymous, authenticated;
`);
try {
  for (const file of readdirSync("db/migrations")
    .filter((file) => file.endsWith(".sql"))
    .sort()) {
    await db.exec(readFileSync(`db/migrations/${file}`, "utf8"));
    console.log(`마이그레이션 검증 ${file}`);
  }
  const userA = "00000000-0000-4000-8000-000000000001";
  const userB = "00000000-0000-4000-8000-000000000002";
  for (const id of [userA, userB])
    await db.query(`insert into neon_auth."user"(id) values($1)`, [id]);
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [
    userA,
  ]);
  await db.exec("set role authenticated");
  await assert.rejects(
    db.exec("select public.record_signup_consent('test', false)"),
    /동의/,
  );
  await db.exec("select public.record_signup_consent('test', true)");
  await db.exec("reset role");
  await db.exec(
    `insert into public.exams(id,title,short_title) values('test-exam','시험','시험');`,
  );
  await db.query(
    `insert into public.questions(id,exam_id,subject,prompt,choices,answer_index,explanation) values('test-question','test-exam','과목','문제',$1,0,'해설')`,
    [JSON.stringify(["가", "나"])],
  );
  await assert.rejects(
    db.exec(
      `update public.questions set status='published' where id='test-question'`,
    ),
    /출처/,
  );
  await db.exec(`insert into public.content_sources(name,license,source_type,rights_verified_at,rights_evidence) values('검증용 출처','자체 제작','manual',now(),'검증용 증빙');
    update public.questions set source_id=1 where id='test-question';`);
  await assert.rejects(
    db.exec(
      `update public.questions set status='published' where id='test-question'`,
    ),
    /검수/,
  );
  await db.exec(`insert into public.question_reviews(question_id,verdict) values('test-question','approved');
    update public.questions set status='published' where id='test-question';
    update public.questions set prompt='개정 문제' where id='test-question';`);
  assert.equal(
    (
      await db.query(
        `select status from public.questions where id='test-question'`,
      )
    ).rows[0].status,
    "needs_review",
  );
  await assert.rejects(
    db.exec(
      `update public.questions set status='published' where id='test-question'`,
    ),
    /검수/,
  );
  await db.query(`select set_config('request.jwt.claim.sub',$1,false)`, [
    userA,
  ]);
  await db.exec("set role authenticated");
  await db.exec(`select public.save_learning_extras(0, '{}')`);
  await assert.rejects(
    db.exec(`select public.save_learning_extras(0, '{}')`),
    /다른 기기/,
  );
  await db.exec(`select public.save_learning_extras(1, '{}')`);
  await db.query(`select set_config('request.jwt.claim.sub',$1,false)`, [
    userB,
  ]);
  assert.equal(
    (await db.query("select * from public.user_learning_extras")).rows.length,
    0,
  );
  await assert.rejects(
    db.exec("select public.purge_expired_personal_data()"),
    /permission denied/,
  );
  await db.exec("reset role");
  await db.query(
    `insert into public.exam_requests(normalized_name,display_name,requester_id,status) values('숨김시험','숨김시험',$1,'approved')`,
    [userA],
  );
  const requestId = (await db.query("select id from public.exam_requests"))
    .rows[0].id;
  await db.exec("set role authenticated");
  await db.query("select public.hide_exam_request($1,true)", [requestId]);
  assert.equal(
    (await db.query(`select * from public.search_exam_requests('숨김시험')`))
      .rows.length,
    0,
  );
  await db.exec("select public.reset_request_visibility()");
  assert.equal(
    (await db.query(`select * from public.search_exam_requests('숨김시험')`))
      .rows.length,
    1,
  );
  await db.exec("reset role");
  await db.query(
    "insert into public.push_tokens(token,user_id,platform) values('test-device',$1,'android')",
    [userA],
  );
  await db.query(
    "insert into public.notifications(user_id,type) values($1,'request_status_changed')",
    [userA],
  );
  assert.equal(
    (await db.query("select * from public.push_deliveries")).rows.length,
    1,
  );
  await db.query(
    "update public.push_tokens set user_id=$1 where token='test-device'",
    [userB],
  );
  assert.equal(
    (await db.query("select * from public.push_deliveries")).rows.length,
    0,
  );
  await db.exec(
    "insert into public.question_reviews(question_id,verdict) values('test-question','approved'); update public.questions set status='published' where id='test-question'; update public.content_sources set url='https://example.com/revised' where id=1;",
  );
  assert.equal(
    (
      await db.query(
        "select status from public.questions where id='test-question'",
      )
    ).rows[0].status,
    "needs_review",
  );
  await assert.rejects(
    db.exec(
      "update public.questions set status='published' where id='test-question'",
    ),
    /검수/,
  );
  console.log(
    "가입 동의·공개 게이트·버전 회귀·계정 RLS·충돌·운영 권한·숨김 검증 통과",
  );
  const offset = 12 - new Date().getUTCHours();
  const timezone =
    offset === 0
      ? "UTC"
      : `Etc/GMT${offset > 0 ? "-" : "+"}${Math.abs(offset)}`;
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [
    userA,
  ]);
  await db.exec("set role authenticated");
  await assert.rejects(
    db.query(
      "select public.save_study_reminder('test-device',true,12,$1,now()+interval '14 days',false)",
      [timezone],
    ),
    /소유/,
  );
  await assert.rejects(
    db.exec("select public.queue_study_reminders()"),
    /permission denied/,
  );
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [
    userB,
  ]);
  await db.query(
    "select public.save_study_reminder('test-device',true,12,$1,now()+interval '14 days',false)",
    [timezone],
  );
  await db.exec(
    "reset role; select set_config('request.jwt.claim.sub','',false)",
  );
  await db.exec("select public.queue_study_reminders()");
  assert.equal(
    (
      await db.query(
        "select * from public.push_deliveries where study_date is not null",
      )
    ).rows.length,
    0,
  );
  await db.exec(
    "update public.study_reminder_preferences set local_until=now()-interval '1 minute'; select public.queue_study_reminders(); select public.queue_study_reminders()",
  );
  assert.equal(
    (
      await db.query(
        "select * from public.push_deliveries where study_date is not null",
      )
    ).rows.length,
    1,
  );
  await db.exec(
    "update public.study_reminder_preferences set last_studied_date=(now() at time zone timezone)::date",
  );
  assert.equal(
    (
      await db.query(
        "select * from public.claim_push_deliveries() where study_date is not null",
      )
    ).rows.length,
    0,
  );
  assert.equal(
    (
      await db.query(
        "select state from public.push_deliveries where study_date is not null",
      )
    ).rows[0].state,
    "dead",
  );
  console.log(
    "학습 알림 소유권·운영 권한·로컬 중복 방지·발송 중복 방지·학습 후 취소 검증 통과",
  );
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [
    userA,
  ]);
  await db.exec("set role authenticated");
  const webParams = [
    "https://web.push.apple.com/test",
    "A".repeat(87),
    "B".repeat(22),
    12,
    "UTC",
    false,
  ];
  const webSql = "select public.save_web_push($1,$2,$3,$4,$5,$6) as token";
  const webToken = (await db.query(webSql, webParams)).rows[0].token;
  await assert.rejects(
    db.query(webSql, ["https://127.0.0.1/private", ...webParams.slice(1)]),
    /형식/,
  );
  await assert.rejects(
    db.query("select * from public.web_push_subscriptions"),
    /permission/,
  );
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [
    userB,
  ]);
  await assert.rejects(db.query(webSql, webParams), /연결 해제/);
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [
    userA,
  ]);
  await db.query("select public.unregister_push_token($1)", [webToken]);
  await db.exec("reset role");
  assert.equal(
    (await db.query("select * from public.web_push_subscriptions")).rows.length,
    0,
  );
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [
    userA,
  ]);
  await db.exec("set role authenticated");
  await assert.rejects(
    db.query("select public.save_reminder_policy('test-device',1,21,null)"),
    /소유/,
  );
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [
    userB,
  ]);
  await db.query("select public.save_reminder_policy('test-device',1,21,null)");
  await assert.rejects(
    db.query("select public.save_reminder_policy('test-device',3,21,null)"),
    /check/,
  );
  await db.exec("reset role");
  assert.equal(
    (
      await db.query(
        "select public.reminder_policy_allows('test-device',12,$1) allowed",
        [timezone],
      )
    ).rows[0].allowed,
    true,
  );
  assert.equal(
    (
      await db.query(
        "select public.reminder_policy_allows('test-device',21,$1) allowed",
        [timezone],
      )
    ).rows[0].allowed,
    false,
  );
  await db.query(
    "update public.reminder_policies set paused_date=(now() at time zone $1)::date where token='test-device'",
    [timezone],
  );
  assert.equal(
    (
      await db.query(
        "select public.reminder_policy_allows('test-device',12,$1) allowed",
        [timezone],
      )
    ).rows[0].allowed,
    false,
  );
  console.log("알림 정책 소유권·입력 제한·현지 시간·오늘 쉬기 검증 통과");
  console.log("웹 구독 소유권·주소 제한·조회 차단·해제 연쇄 정리 검증 통과");

  // 출처 증빙 비공개
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [
    userB,
  ]);
  await db.exec("set role authenticated");
  assert.equal(
    (await db.query("select name from public.content_sources")).rows.length,
    1,
  );
  await assert.rejects(
    db.query("select rights_evidence from public.content_sources"),
    /permission denied/,
  );

  // 비공개 요청 투표 차단·반복 투표 제한
  await db.exec("reset role");
  const hiddenRequestId = (
    await db.query(
      `insert into public.exam_requests(normalized_name,display_name,requester_id,status) values('비공개요청','비공개요청',$1,'requested') returning id`,
      [userA],
    )
  ).rows[0].id;
  const openRequestId = (
    await db.query(
      `insert into public.exam_requests(normalized_name,display_name,requester_id,status) values('공개요청','공개요청',$1,'approved') returning id`,
      [userA],
    )
  ).rows[0].id;
  await db.exec("set role authenticated");
  await assert.rejects(
    db.query(
      "insert into public.exam_request_votes(request_id,voter_id) values($1,$2)",
      [hiddenRequestId, userB],
    ),
    /row-level security/,
  );
  for (let count = 0; count < 30; count += 1) {
    await db.query(
      "insert into public.exam_request_votes(request_id,voter_id) values($1,$2)",
      [openRequestId, userB],
    );
    await db.query(
      "delete from public.exam_request_votes where request_id=$1 and voter_id=$2",
      [openRequestId, userB],
    );
  }
  await assert.rejects(
    db.query(
      "insert into public.exam_request_votes(request_id,voter_id) values($1,$2)",
      [openRequestId, userB],
    ),
    /요청이 많습니다/,
  );

  // 본인 작성·공감 요청 목록 RPC 범위
  const userC = "00000000-0000-4000-8000-000000000003";
  await db.exec(
    "reset role; select set_config('request.jwt.claim.sub','',false)",
  );
  await db.query(`insert into neon_auth."user"(id) values($1)`, [userC]);
  await db.query(
    "insert into public.exam_request_votes(request_id,voter_id) values($1,$2)",
    [openRequestId, userC],
  );
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [
    userC,
  ]);
  await db.exec("set role authenticated");
  const trackedByVoter = (
    await db.query("select * from public.list_tracked_exam_requests()")
  ).rows;
  assert.deepEqual(
    trackedByVoter.map((row) => [row.id, row.is_owned, row.has_voted]),
    [[openRequestId, false, true]],
  );
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [
    userA,
  ]);
  const trackedByOwner = (
    await db.query("select * from public.list_tracked_exam_requests()")
  ).rows;
  assert.ok(
    [hiddenRequestId, openRequestId].every((id) =>
      trackedByOwner.some((row) => row.id === id),
    ),
  );
  assert.ok(trackedByOwner.every((row) => row.is_owned && !row.has_voted));
  assert.equal("requester_id" in trackedByOwner[0], false);
  await db.exec("set role anonymous");
  await assert.rejects(
    db.query("select * from public.list_tracked_exam_requests()"),
    /permission denied/,
  );

  // 다른 계정 소유 네이티브 토큰 탈취 차단
  await db.exec("reset role");
  await db.query(
    "insert into public.push_tokens(token,user_id,platform) values('owned-device',$1,'ios')",
    [userA],
  );
  await db.exec("set role authenticated");
  await db.query("select public.register_push_token('owned-device','ios')");
  await db.exec("reset role");
  assert.equal(
    (
      await db.query(
        "select user_id from public.push_tokens where token='owned-device'",
      )
    ).rows[0].user_id,
    userA,
  );
  console.log("출처 증빙 비공개·투표 가시성·반복 제한·토큰 소유권 검증 통과");

  // 앱 사용 이벤트 익명 기록과 직접 조회·작성 차단
  await db.exec("set role anonymous");
  await db.exec(
    "select public.record_app_event('install-test-1','quiz_finish','test-exam',80,'practice','android','1.2.0')",
  );
  await assert.rejects(
    db.exec("select public.record_app_event('install-test-1','unknown_event')"),
    /check/,
  );
  await assert.rejects(
    db.exec("select * from public.app_events"),
    /permission denied/,
  );
  await assert.rejects(
    db.exec(
      "insert into public.app_events(install_id,name) values('install-test-2','app_open')",
    ),
    /permission denied/,
  );
  await db.exec("reset role");
  assert.equal(
    (
      await db.query(
        "select value from public.app_events where install_id='install-test-1'",
      )
    ).rows[0].value,
    80,
  );
  console.log("앱 사용 이벤트 익명 기록·직접 조회 차단 검증 통과");

  // 새 시험 출처 등록 → 문항 등록 → 검수 → 공개
  await db.query("select set_config('request.jwt.claim.sub','',false)");
  const bundle = JSON.parse(
    readFileSync("db/seed/bundles/aws-cloud-practitioner.json", "utf8"),
  );
  const examId = bundle.exams[0].id;
  const questionCount = bundle.questions.length;
  // 비로그인 사용자에게 보이는 활성 시험·문항 수
  const countVisible = async () => {
    await db.exec("set role anonymous");
    const { rows } = await db.query(
      `select (select count(*)::int from public.exams where id=$1 and status='active') as exams,
              (select count(*)::int from public.questions where exam_id=$1) as questions`,
      [examId],
    );
    await db.exec("reset role");
    return rows[0];
  };
  await assert.rejects(
    importContent(db, bundle, { sourceId: 1 }),
    /출처 유형 불일치/,
  );
  const sourceId = await registerSource(db, {
    name: "검증용 AI 출처",
    license: "자체 제작",
    sourceType: "ai_generated",
    evidence: "검증용 증빙",
  });
  assert.deepEqual(await importContent(db, bundle, { sourceId }), {
    exams: 1,
    questions: questionCount,
  });
  await assert.rejects(
    publishQuestions(db, { examId }),
    /승인 문항이 없습니다/,
  );
  assert.deepEqual(await countVisible(), { exams: 0, questions: 0 });
  assert.deepEqual(
    await reviewQuestions(db, { examId, verdict: "approved", note: "검증" }),
    { count: questionCount, status: "approved" },
  );
  assert.deepEqual(await publishQuestions(db, { examId }), {
    count: questionCount,
    examStatus: "active",
  });
  assert.deepEqual(await countVisible(), {
    exams: 1,
    questions: questionCount,
  });
  // 공개 중인 문항 재등록 차단
  await assert.rejects(
    importContent(db, bundle, { sourceId }),
    /공개 중인 문항/,
  );
  assert.deepEqual(await countVisible(), {
    exams: 1,
    questions: questionCount,
  });
  console.log("새 시험 출처 등록·검수·공개와 재등록 차단 검증 통과");

  // 시험 요청 상태 변경, 공개 중인 시험만 연결하고 투표자에게 알림
  await assert.rejects(
    changeRequestStatus(db, { id: "없는-요청", status: "approved" }),
    /존재하지 않는 요청/,
  );
  for (const linkedExamId of [undefined, "test-exam"])
    await assert.rejects(
      changeRequestStatus(db, {
        id: openRequestId,
        status: "published",
        examId: linkedExamId,
      }),
      /공개 중인 시험/,
    );
  assert.deepEqual(
    await changeRequestStatus(db, {
      id: openRequestId,
      status: "published",
      examId,
      note: "검증",
    }),
    {
      display_name: "공개요청",
      status: "published",
      vote_count: 1,
      published_exam_id: examId,
      previousStatus: "approved",
    },
  );
  assert.deepEqual(
    (
      await db.query(
        `select user_id, payload->>'exam_id' as exam_id from public.notifications
         where type='exam_published' and payload->>'request_id'=$1`,
        [openRequestId],
      )
    ).rows,
    [{ user_id: userC, exam_id: examId }],
  );
  // 메모 없이 상태만 바꿔도 남아 있는 메모와 연결 시험 유지
  await changeRequestStatus(db, { id: openRequestId, status: "archived" });
  assert.deepEqual(
    (
      await db.query(
        `select status, admin_note, published_exam_id from public.exam_requests where id=$1`,
        [openRequestId],
      )
    ).rows,
    [{ status: "archived", admin_note: "검증", published_exam_id: examId }],
  );
  console.log("시험 요청 상태 변경·공개 시험 연결·투표자 알림 검증 통과");
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await db.close();
}
