import assert from "node:assert/strict";
import { test } from "node:test";
import { compareRecord } from "./indexnow.mjs";

test("이전 기록이 없으면 전체 페이지 통보", () => {
  assert.deepEqual(compareRecord({ "/a": "1", "/b": "2" }, {}, "2026-12-22"), {
    changed: ["/a", "/b"],
    pages: {
      "/a": { hash: "1", date: "2026-12-22" },
      "/b": { hash: "2", date: "2026-12-22" },
    },
  });
});

test("추가·수정·삭제된 페이지만 통보하고 그대로인 페이지는 수정일 유지", () => {
  const previous = {
    "/same": { hash: "1", date: "2026-12-01" },
    "/edited": { hash: "2", date: "2026-12-01" },
    "/removed": { hash: "3", date: "2026-12-01" },
  };
  const { changed, pages } = compareRecord(
    { "/same": "1", "/edited": "9", "/added": "4" },
    previous,
    "2026-12-22",
  );
  assert.deepEqual(changed, ["/edited", "/removed", "/added"]);
  assert.deepEqual(pages, {
    "/same": { hash: "1", date: "2026-12-01" },
    "/edited": { hash: "9", date: "2026-12-22" },
    "/added": { hash: "4", date: "2026-12-22" },
  });
});
