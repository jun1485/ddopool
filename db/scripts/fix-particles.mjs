// 문항 문구 일괄 교정(조사·정답이 드러나는 연결형 문장)과 운영 DB 반영
// 사용법:
//   node scripts/fix-particles.mjs --bundles [--dry-run]                         시드 번들 파일 교정
//   node --env-file=../.env.neon scripts/fix-particles.mjs --db [--dry-run]       운영 DB 교정(공개 상태 유지)
//   node --env-file=../.env.neon scripts/fix-particles.mjs --sync-db [--dry-run]  시드 번들 문구를 운영 DB 에 반영(공개 상태 유지)
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import pg from "pg";

import {
  fixQuestionText,
  fixText,
  removeAnswerHint,
} from "../../scripts/question-text.mjs";

const bundleDir = fileURLToPath(new URL("../seed/bundles/", import.meta.url));
const dryRun = process.argv.includes("--dry-run");
const CONNECTION = /개념과 설명이 (?:바르게|올바르게) 연결된 것은\?/;

// 연결형 문항의 개념별 정답 설명 모음
function canonicalDescriptions(questions) {
  const map = new Map();
  for (const question of questions) {
    if (!CONNECTION.test(question.prompt)) continue;
    const [concept, description] =
      question.choices[question.answerIndex].split(" — ");
    if (description) map.set(concept, description);
  }
  return map;
}

// 정답 개념을 빼면 다른 보기도 맞는 짝이 되는 문항 판정
function isAmbiguousWithoutHint(question, canonical) {
  return question.choices.some((choice, index) => {
    if (index === question.answerIndex) return false;
    const [concept, description] = choice.split(" — ");
    return description != null && canonical.get(concept) === description;
  });
}

// 문항 교정 결과, 모호해지는 연결형 문항은 앞말 유지
function fixWithGuard(question, canonical) {
  const fixed = fixQuestionText(question);
  if (fixed == null) return null;
  const keepsHint =
    fixed.prompt !== removeAnswerHint(fixText(question.prompt)) ||
    !isAmbiguousWithoutHint(question, canonical);
  return keepsHint ? fixed : { ...fixed, prompt: fixText(question.prompt) };
}

// 시드 번들 파일 교정, 기존 파일 서식 유지
function fixBundles() {
  const files = readdirSync(bundleDir).filter((name) => name.endsWith(".json"));
  const all = files.flatMap(
    (file) => JSON.parse(readFileSync(`${bundleDir}${file}`, "utf8")).questions,
  );
  const canonical = canonicalDescriptions(
    all.map((q) => ({ ...q, prompt: fixText(q.prompt) })),
  );
  let changedCount = 0;
  let ambiguous = 0;
  for (const file of files) {
    const path = `${bundleDir}${file}`;
    let raw = fixText(readFileSync(path, "utf8"));
    for (const question of JSON.parse(readFileSync(path, "utf8")).questions) {
      const fixed = fixWithGuard(question, canonical);
      if (fixed == null) continue;
      changedCount += 1;
      const particleFixed = fixText(question.prompt);
      if (fixed.prompt === particleFixed) {
        if (removeAnswerHint(particleFixed) !== particleFixed) ambiguous += 1;
        continue;
      }
      // 같은 문제 문장이 파일에 하나뿐일 때만 앞말 제거
      const from = JSON.stringify(particleFixed);
      if (raw.split(from).length !== 2)
        throw new Error(`문제 문장 위치 불명확 ${question.id}`);
      raw = raw.replace(from, JSON.stringify(fixed.prompt));
    }
    if (!dryRun) writeFileSync(path, raw);
  }
  console.log(
    `번들 교정 ${changedCount}문항, 모호해 앞말 유지 ${ambiguous}문항${dryRun ? " (dry-run)" : ""}`,
  );
}

// 조사·연결형 앞말 교정 대상 문항
function particleUpdates(rows) {
  const canonical = canonicalDescriptions(
    rows.map((q) => ({ ...q, prompt: fixText(q.prompt) })),
  );
  const updates = rows.flatMap((row) => {
    const fixed = fixWithGuard(row, canonical);
    return fixed == null ? [] : [{ id: row.id, ...fixed }];
  });
  const hintRemoved = updates.filter(
    (u) =>
      CONNECTION.test(u.prompt) &&
      !/[’”'](?:을|를) (?:기준|중심)으로/.test(u.prompt),
  ).length;
  console.log(
    `교정 대상 ${updates.length}문항(연결형 앞말 제거 ${hintRemoved})${dryRun ? " (dry-run)" : ""}`,
  );
  return updates;
}

// 시드 번들과 문구가 다른 문항
function bundleUpdates(rows) {
  const bundle = new Map(
    readdirSync(bundleDir)
      .filter((name) => name.endsWith(".json"))
      .flatMap(
        (name) =>
          JSON.parse(readFileSync(`${bundleDir}${name}`, "utf8")).questions,
      )
      .map((question) => [question.id, question]),
  );
  const updates = rows.flatMap((row) => {
    const source = bundle.get(row.id);
    const same =
      source == null ||
      (source.prompt === row.prompt &&
        source.explanation === row.explanation &&
        JSON.stringify(source.choices) === JSON.stringify(row.choices));
    return same ? [] : [source];
  });
  // 정답 위치가 바뀐 문항은 반영 중단
  const moved = updates.filter(
    (u) => u.answerIndex !== rows.find((row) => row.id === u.id).answerIndex,
  );
  if (moved.length > 0)
    throw new Error(
      `정답 위치가 다른 문항 ${moved.map((u) => u.id).join(", ")}`,
    );
  console.log(
    `번들 문구 반영 대상 ${updates.length}문항 ${updates.map((u) => u.id).join(" ")}${dryRun ? " (dry-run)" : ""}`,
  );
  return updates;
}

// 운영 DB 문항 문구 갱신, 공개 검사는 이 트랜잭션 동안만 멈추고 공개 상태 유지
async function updateDatabase(planUpdates) {
  if (!process.env.DATABASE_URL) {
    console.error("DATABASE_URL 이 비어 있습니다");
    process.exit(1);
  }
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    const { rows } = await client.query(
      `select id, prompt, explanation, choices, answer_index as "answerIndex" from public.questions`,
    );
    const updates = planUpdates(rows);
    if (dryRun || updates.length === 0) return;

    const countPublished = async () =>
      (
        await client.query(
          `select count(*)::int as n from public.questions where status = 'published'`,
        )
      ).rows[0].n;
    const before = await countPublished();
    await client.query("begin");
    await client.query(
      "alter table public.questions disable trigger questions_publication_guard",
    );
    await client.query(
      `update public.questions q set prompt = v.prompt, explanation = v.explanation, choices = v.choices::jsonb
       from (select unnest($1::text[]) as id, unnest($2::text[]) as prompt,
                    unnest($3::text[]) as explanation, unnest($4::text[]) as choices) v
       where q.id = v.id`,
      [
        updates.map((u) => u.id),
        updates.map((u) => u.prompt),
        updates.map((u) => u.explanation),
        updates.map((u) => JSON.stringify(u.choices)),
      ],
    );
    await client.query(
      "alter table public.questions enable trigger questions_publication_guard",
    );
    const after = await countPublished();
    // 공개 문항 수가 줄면 되돌림
    if (after !== before) {
      await client.query("rollback");
      throw new Error(`공개 문항 수 변화 ${before} → ${after}, 되돌림`);
    }
    await client.query("commit");
    console.log(`갱신 완료 ${updates.length}문항, 공개 문항 ${after}개 유지`);
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

if (process.argv.includes("--bundles")) fixBundles();
if (process.argv.includes("--db")) await updateDatabase(particleUpdates);
if (process.argv.includes("--sync-db")) await updateDatabase(bundleUpdates);
