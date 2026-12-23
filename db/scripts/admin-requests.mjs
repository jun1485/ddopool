// 시험 요청 조회·상태 변경 운영 CLI
// 사용법 (db 폴더에서 node --env-file=../.env.neon scripts/admin-requests.mjs <명령>):
//   list [--status requested] [--limit 30]
//   set-status <requestId> <status> [--note "메모"] [--exam-id <examId>]
// 모든 명령은 --dry-run 으로 되돌리는 연습 실행 가능
import { parseArgs } from "node:util";

import { changeRequestStatus, runTransaction } from "./content-db.mjs";

const REQUEST_STATUSES = [
  "requested",
  "triage",
  "approved",
  "sourcing",
  "draft",
  "review",
  "published",
  "duplicate",
  "rejected",
  "blocked",
  "archived",
];

// 투표가 많은 순서의 요청 목록
async function listRequests(client, { status, limit }) {
  const { rows } = await client.query(
    `select id, display_name, status, vote_count, published_exam_id,
       concat_ws(' · ', organization, grade_level) as detail,
       to_char(created_at at time zone 'Asia/Seoul', 'YYYY-MM-DD HH24:MI') as registered_at
     from public.exam_requests
     where $1::text is null or status::text = $1
     order by vote_count desc, created_at limit $2`,
    [status ?? null, Number(limit)],
  );
  if (rows.length === 0) return "표시할 요청이 없습니다";
  return rows
    .map(
      (request) =>
        `[${request.status}] 투표 ${request.vote_count}  ${request.display_name}${request.detail ? ` (${request.detail})` : ""}\n  id=${request.id}  등록=${request.registered_at}${request.published_exam_id ? `  공개 시험=${request.published_exam_id}` : ""}`,
    )
    .join("\n");
}

// 요청 상태 변경과 결과 안내
async function setStatus(client, { note, "exam-id": examId }, [id, status]) {
  if (!id || !REQUEST_STATUSES.includes(status))
    throw new Error(
      `set-status 는 <requestId> 와 <${REQUEST_STATUSES.join("|")}> 가 필요합니다`,
    );
  const request = await changeRequestStatus(client, {
    id,
    status,
    note,
    examId,
  });
  const notice =
    status === "published" && request.previousStatus !== "published"
      ? `\n투표자 ${request.vote_count}명에게 공개 알림이 생성됩니다`
      : "";
  return `변경 완료: ${request.display_name}  ${request.previousStatus} → ${request.status}${request.published_exam_id ? `  (시험: ${request.published_exam_id})` : ""}${notice}`;
}

const COMMANDS = { list: listRequests, "set-status": setStatus };

const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    status: { type: "string" },
    limit: { type: "string", default: "30" },
    note: { type: "string" },
    "exam-id": { type: "string" },
    "dry-run": { type: "boolean", default: false },
  },
});
const [command, ...args] = positionals;
const dryRun = options["dry-run"];

try {
  const run = COMMANDS[command];
  if (!run)
    throw new Error(
      `사용법: node scripts/admin-requests.mjs <${Object.keys(COMMANDS).join("|")}> ...`,
    );
  const message = await runTransaction((client) => run(client, options, args), {
    dryRun,
  });
  console.log(`${message}${dryRun ? " (dry-run, 되돌림)" : ""}`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
