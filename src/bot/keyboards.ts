import { Markup } from "telegraf";

import type { QuestionWithStudent, StudentSummary } from "../types";
import { formatAnonLabel, formatStudentSummary } from "./anon";

export const studentMainKeyboard = Markup.keyboard([
  [Markup.button.text("Задать вопрос")],
  [Markup.button.text("Помощь")]
]).resize();

export const teacherMainKeyboard = Markup.keyboard([
  [Markup.button.text("Новые вопросы"), Markup.button.text("Пользователи")],
  [Markup.button.text("Помощь")]
]).resize();

export function questionsKeyboard(questions: QuestionWithStudent[]) {
  return Markup.inlineKeyboard(
    questions.map((question) =>
      [Markup.button.callback(`#${question.id} · ${question.status === "pending" ? "ожидает" : "отвечен"} · ${formatAnonLabel(question.studentId)}`, `question:${question.id}`)]
    )
  );
}

export function questionActionsKeyboard(questionId: number, studentId: number) {
  return Markup.inlineKeyboard([
    [Markup.button.callback("Ответить", `answer:${questionId}`)],
    [Markup.button.callback("Написать пользователю", `message_student:${studentId}`)],
    [Markup.button.callback("К списку вопросов", "menu:questions")]
  ]);
}

export function continueQuestionKeyboard(questionId: number) {
  return Markup.inlineKeyboard([
    [Markup.button.callback("Продолжить диалог", `continue:${questionId}`)]
  ]);
}

export function studentsKeyboard(students: StudentSummary[]) {
  return Markup.inlineKeyboard(
    students.map((student) => {
      const label = `${formatStudentSummary(student)} · ${student.questionsCount}`;
      return [Markup.button.callback(label, `student:${student.id}`)];
    })
  );
}

export function studentActionsKeyboard(studentId: number) {
  return Markup.inlineKeyboard([
    [Markup.button.callback("Написать пользователю", `message_student:${studentId}`)],
    [Markup.button.callback("Вопросы пользователя", `student_questions:${studentId}`)],
    [Markup.button.callback("К списку пользователей", "menu:students")]
  ]);
}
