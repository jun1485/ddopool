import { StyleSheet, View } from "react-native";

import type { ExamPageLinksProps } from "@/components/exam-page-links";
import { ThemedText } from "@/components/themed-text";
import { Radius, Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";

// 시험별 문제 미리보기 페이지 링크 목록
export function ExamPageLinks({ exams }: ExamPageLinksProps) {
  const theme = useTheme();
  if (exams.length === 0) return null;

  return (
    <View style={styles.section}>
      <ThemedText type="smallBold">시험별 문제 미리보기</ThemedText>
      <View style={styles.list}>
        {exams.map((exam) => (
          <a
            key={exam.id}
            href={`/exams/${exam.id}`}
            style={{
              color: theme.primary,
              backgroundColor: theme.primarySoft,
              borderRadius: Radius.pill,
              padding: "6px 12px",
              fontSize: 13,
              fontWeight: 600,
              textDecoration: "none",
            }}
          >
            {exam.shortTitle} 문제
          </a>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    gap: Spacing.two,
    marginTop: Spacing.four,
  },
  list: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: Spacing.two,
  },
});
