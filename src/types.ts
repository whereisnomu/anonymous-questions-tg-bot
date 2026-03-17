export type UserRole = "student" | "teacher";

export type StudentSummary = {
  id: number;
  telegramId: number;
  username: string | null;
  firstName: string | null;
  lastName: string | null;
  createdAt: string;
  questionsCount: number;
};

export type UserRecord = {
  id: number;
  telegramId: number;
  username: string | null;
  firstName: string | null;
  lastName: string | null;
  role: UserRole;
  createdAt: string;
};

export type QuestionStatus = "pending" | "answered";

export type QuestionRecord = {
  id: number;
  studentId: number;
  text: string;
  status: QuestionStatus;
  createdAt: string;
  answeredAt: string | null;
};

export type QuestionWithStudent = QuestionRecord & {
  studentTelegramId: number;
};

export type ConversationEntryKind = "student_question" | "teacher_answer" | "teacher_message";

export type ConversationEntry = {
  id: number;
  studentId: number;
  questionId: number | null;
  kind: ConversationEntryKind;
  text: string;
  createdAt: string;
};
