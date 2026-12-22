import type { Exam } from "@/types/exam";

export interface ExamPageLinksProps {
  exams: Exam[];
}

// 앱에서는 시험 소개 페이지 링크 생략
export function ExamPageLinks(_props: ExamPageLinksProps) {
  return null;
}
