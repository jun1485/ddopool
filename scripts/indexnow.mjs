// 운영 배포로 바뀐 페이지를 IndexNow 참여 검색엔진에 통보
// 사용법: node scripts/indexnow.mjs [배포 커밋]  커밋이 없으면 전체 페이지 통보
import { setTimeout as wait } from "node:timers/promises";
import { pathToFileURL } from "node:url";

const SITE_URL = "https://ddopool.vercel.app";
const ENDPOINT = "https://api.indexnow.org/indexnow";
const TRIES = 6;
const WAIT_MS = 30_000;

export const RECORD_FILE = "page-changes.json";

// 이전 배포 기록과 비교해 페이지별 수정일과 추가·수정·삭제된 주소 판정
export function compareRecord(hashes, previous, today) {
  const urls = new Set([...Object.keys(previous), ...Object.keys(hashes)]);
  return {
    changed: [...urls].filter((url) => previous[url]?.hash !== hashes[url]),
    pages: Object.fromEntries(
      Object.entries(hashes).map(([url, hash]) => [
        url,
        {
          hash,
          date: previous[url]?.hash === hash ? previous[url].date : today,
        },
      ]),
    ),
  };
}

// 운영 주소에 올라간 배포 기록 조회
async function loadRecord(commit) {
  const response = await fetch(`${SITE_URL}/${RECORD_FILE}`);
  if (!response.ok) throw new Error(`배포 기록 조회 실패 ${response.status}`);
  const record = await response.json();
  if (commit && record.commit !== commit)
    throw new Error(`운영 주소에 다른 배포가 있음 ${record.commit}`);
  return record;
}

// 주소 목록 통보
async function submit(urlList) {
  const { status } = await fetch(ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({
      host: new URL(SITE_URL).host,
      key: process.env.INDEXNOW_KEY,
      urlList,
    }),
  });
  if (status >= 400) throw new Error(`IndexNow 통보 거절 ${status}`);
  return status;
}

// 새 배포가 모든 접속 지점에 퍼질 때까지 재시도
async function retry(task) {
  for (let left = TRIES - 1; ; left -= 1) {
    try {
      return await task();
    } catch (error) {
      if (left === 0) throw error;
      console.log(`${error.message}, ${WAIT_MS / 1000}초 뒤 재시도`);
      await wait(WAIT_MS);
    }
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  if (!process.env.INDEXNOW_KEY) throw new Error("INDEXNOW_KEY 가 필요합니다");
  const commit = process.argv[2];
  const record = await retry(() => loadRecord(commit));
  const urlList = commit ? record.changed : Object.keys(record.pages);
  console.log(
    urlList.length > 0
      ? `IndexNow 통보 ${urlList.length}건, 응답 ${await retry(() => submit(urlList))}`
      : "바뀐 페이지 없음",
  );
}
