import type { Telegraf } from "telegraf";

import {
  answerQuestion,
  appendQuestionMessage,
  createQuestion,
  createTeacherMessage,
  getQuestionById,
  getStudentById,
  listConversationEntries,
  listQuestionsByStudent,
  listRecentQuestions,
  listStudents
} from "../db";
import { config } from "../config";
import type { UserRecord } from "../types";
import { sessionMiddleware, type BotContext, type SessionData } from "./context";
import { formatAnonLabel, formatQuestionStudent, formatStudentSummary } from "./anon";
import { ensureUser } from "./helpers";
import {
  continueQuestionKeyboard,
  questionActionsKeyboard,
  questionsKeyboard,
  studentActionsKeyboard,
  studentMainKeyboard,
  studentsKeyboard,
  teacherMainKeyboard
} from "./keyboards";
import { studentHelp, teacherHelp } from "./messages";

function formatQuestionPreview(text: string): string {
  return text.length > 220 ? `${text.slice(0, 217)}...` : text;
}

function formatHistoryPreview(text: string): string {
  return text.length > 90 ? `${text.slice(0, 87)}...` : text;
}

function formatConversationHistory(studentId: number, questionId?: number): string {
  const entries = listConversationEntries(studentId, 6, questionId);
  if (entries.length === 0) {
    return "История пока пустая.";
  }

  const lines = entries
    .slice()
    .reverse()
    .map((entry) => {
      const prefix =
        entry.kind === "student_question"
          ? "Студент"
          : entry.kind === "teacher_answer"
            ? "Ответ"
            : "Сообщение";
      const questionSuffix = entry.questionId ? ` #${entry.questionId}` : "";
      return `${prefix}${questionSuffix}: ${formatHistoryPreview(entry.text)}`;
    });

  return lines.join("\n");
}

function getSession(ctx: BotContext): SessionData {
  if (!ctx.session) {
    ctx.session = {
      student: { mode: "idle" },
      teacher: { mode: "idle" }
    };
  }

  return ctx.session;
}

function getStudentQuestion(user: UserRecord, questionId: number) {
  const question = getQuestionById(questionId);
  if (
    user.role === "student" &&
    question?.status === "answered" &&
    question.studentId === user.id &&
    question.studentTelegramId === user.telegramId
  ) {
    return question;
  }
  return null;
}

async function showTeacherMenu(ctx: BotContext, text = "Панель преподавателя") {
  await ctx.reply(text, teacherMainKeyboard);
}

async function showStudentMenu(ctx: BotContext, text = "Главное меню") {
  await ctx.reply(text, studentMainKeyboard);
}

async function showQuestionsList(ctx: BotContext, onlyStudentId?: number) {
  const questions = onlyStudentId ? listQuestionsByStudent(onlyStudentId, 10) : listRecentQuestions(10);
  if (questions.length === 0) {
    await ctx.reply("Пока нет вопросов.");
    return;
  }

  await ctx.reply(
    onlyStudentId ? "Последние вопросы выбранного студента:" : "Последние вопросы:",
    questionsKeyboard(questions)
  );
}

async function showStudentsList(ctx: BotContext) {
  const students = listStudents();
  if (students.length === 0) {
    await ctx.reply("Студентов пока нет. Список заполнится после первого вопроса.");
    return;
  }

  await ctx.reply("Выбери студента:", studentsKeyboard(students));
}

async function showQuestionCard(ctx: BotContext, questionId: number) {
  const question = getQuestionById(questionId);
  if (!question) {
    await ctx.reply("Вопрос не найден.");
    return;
  }

  const lines = [
    `Вопрос #${question.id}`,
    `Студент: ${formatQuestionStudent(question)}`,
    `Статус: ${question.status === "pending" ? "ожидает ответа" : "отвечен"}`,
    "",
    question.text,
    "",
    "Последние сообщения:",
    formatConversationHistory(question.studentId, question.id)
  ];

  await ctx.reply(
    lines.join("\n"),
    questionActionsKeyboard(question.id, question.studentId)
  );
}

async function showStudentCard(ctx: BotContext, studentId: number) {
  const student = getStudentById(studentId);
  if (!student) {
    await ctx.reply("Студент не найден.");
    return;
  }

  await ctx.reply(
    [
      `Студент: ${formatStudentSummary(student)}`,
      `Внутренний ID: ${student.id}`,
      `Вопросов: ${student.questionsCount}`,
      "",
      "Последние сообщения:",
      formatConversationHistory(student.id)
    ].join("\n"),
    studentActionsKeyboard(student.id)
  );
}

async function deliverAnswerToStudent(
  bot: Telegraf<BotContext>,
  questionId: number,
  teacherId: number,
  answerText: string
) {
  const question = getQuestionById(questionId);
  if (!question) {
    throw new Error("Question not found");
  }

  await bot.telegram.sendMessage(
    question.studentTelegramId,
    `Преподаватель ответил на твой вопрос #${question.id}:\n\n${answerText}`,
    continueQuestionKeyboard(question.id)
  );

  if (question.status === "pending") {
    answerQuestion(questionId, teacherId, answerText);
    return;
  }

  appendQuestionMessage(question.id, question.studentId, "teacher_answer", answerText);
}

async function deliverTeacherMessageToStudent(
  bot: Telegraf<BotContext>,
  studentId: number,
  text: string
) {
  const student = getStudentById(studentId);
  if (!student) {
    throw new Error("Студент не найден.");
  }

  await bot.telegram.sendMessage(
    student.telegramId,
    `Сообщение от преподавателя:\n\n${text}`,
    studentMainKeyboard
  );

  createTeacherMessage(student.id, text);
}

export function registerHandlers(bot: Telegraf<BotContext>) {
  const pendingUpdates = new Map<number, Promise<void>>();
  bot.use(async (ctx, next) => {
    if (ctx.chat?.type !== "private" || ctx.from?.id !== ctx.chat.id) {
      return;
    }

    // Polling can dispatch several updates from one batch concurrently.
    const chatId = ctx.chat.id;
    const update = (pendingUpdates.get(chatId) ?? Promise.resolve())
      .then(next)
      .catch(() => {
        console.error("Не удалось обработать обновление Telegram.");
      });
    pendingUpdates.set(chatId, update);
    try {
      await update;
    } finally {
      if (pendingUpdates.get(chatId) === update) {
        pendingUpdates.delete(chatId);
      }
    }
  });
  bot.use(sessionMiddleware);

  bot.start(async (ctx) => {
    const user = ensureUser(ctx);
    const session = getSession(ctx);
    session.student = { mode: "idle" };
    session.teacher = { mode: "idle" };

    if (user.role === "teacher") {
      await showTeacherMenu(ctx, "Бот подключен. Управление теперь через кнопки.");
      await ctx.reply(teacherHelp);
      return;
    }

    await showStudentMenu(ctx, "Привет. Здесь можно анонимно задать вопрос преподавателю.");
    await ctx.reply(studentHelp);
  });

  bot.help(async (ctx) => {
    const user = ensureUser(ctx);
    await ctx.reply(user.role === "teacher" ? teacherHelp : studentHelp);
  });

  bot.command("cancel", async (ctx) => {
    const user = ensureUser(ctx);
    const session = getSession(ctx);
    session.student = { mode: "idle" };
    session.teacher = { mode: "idle" };
    await ctx.reply(
      "Ввод отменён.",
      user.role === "teacher" ? teacherMainKeyboard : studentMainKeyboard
    );
  });

  bot.command("questions", async (ctx) => {
    const user = ensureUser(ctx);
    if (user.role !== "teacher") {
      await ctx.reply("Эта команда доступна только преподавателю.");
      return;
    }

    await showQuestionsList(ctx);
  });

  bot.command("reply", async (ctx) => {
    const user = ensureUser(ctx);
    if (user.role !== "teacher") {
      await ctx.reply("Эта команда доступна только преподавателю.");
      return;
    }

    const text = ctx.message?.text ?? "";
    const match = text.match(/^\/reply(@\w+)?\s+(\d+)\s+([\s\S]+)$/i);

    if (!match) {
      await ctx.reply("Использование: /reply <id> <ответ>");
      return;
    }

    const questionId = Number(match[2]);
    const answerText = match[3].trim();

    try {
      await deliverAnswerToStudent(bot, questionId, user.id, answerText);
    } catch {
      await ctx.reply("Не удалось отправить ответ.", teacherMainKeyboard);
      return;
    }
    await ctx.reply(`Ответ отправлен студенту для вопроса #${questionId}.`, teacherMainKeyboard);
  });

  bot.hears("Задать вопрос", async (ctx) => {
    const user = ensureUser(ctx);
    if (user.role !== "student") {
      await ctx.reply("Эта кнопка предназначена для студента.", teacherMainKeyboard);
      return;
    }

    getSession(ctx).student = { mode: "awaiting_question" };
    await ctx.reply("Напиши свой вопрос одним сообщением. Я отправлю его преподавателю анонимно.");
  });

  bot.hears("Новые вопросы", async (ctx) => {
    const user = ensureUser(ctx);
    if (user.role !== "teacher") {
      await ctx.reply("Эта кнопка доступна только преподавателю.", studentMainKeyboard);
      return;
    }

    await showQuestionsList(ctx);
  });

  bot.hears("Студенты", async (ctx) => {
    const user = ensureUser(ctx);
    if (user.role !== "teacher") {
      await ctx.reply("Эта кнопка доступна только преподавателю.", studentMainKeyboard);
      return;
    }

    await showStudentsList(ctx);
  });

  bot.hears("Помощь", async (ctx) => {
    const user = ensureUser(ctx);
    await ctx.reply(user.role === "teacher" ? teacherHelp : studentHelp);
  });

  bot.action(/^menu:(questions|students)$/, async (ctx) => {
    await ctx.answerCbQuery();
    if (ensureUser(ctx).role !== "teacher") {
      return;
    }

    const section = ctx.match[1];
    if (section === "questions") {
      await showQuestionsList(ctx);
      return;
    }

    await showStudentsList(ctx);
  });

  bot.action(/^question:(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery();
    const user = ensureUser(ctx);
    if (user.role !== "teacher") {
      return;
    }

    await showQuestionCard(ctx, Number(ctx.match[1]));
  });

  bot.action(/^answer:(\d+)$/, async (ctx) => {
    if (ensureUser(ctx).role !== "teacher") {
      await ctx.answerCbQuery();
      return;
    }

    const session = getSession(ctx);
    session.teacher = { mode: "idle" };
    const questionId = Number(ctx.match[1]);
    if (!getQuestionById(questionId)) {
      await ctx.answerCbQuery("Вопрос недоступен.");
      return;
    }

    await ctx.answerCbQuery();
    await ctx.reply(`Напиши ответ для вопроса #${questionId} одним сообщением или введи /cancel.`);
    session.teacher = { mode: "awaiting_answer", questionId };
  });

  bot.action(/^continue:(\d+)$/, async (ctx) => {
    const user = ensureUser(ctx);
    if (user.role !== "student") {
      await ctx.answerCbQuery();
      return;
    }

    const session = getSession(ctx);
    session.student = { mode: "idle" };
    const question = getStudentQuestion(user, Number(ctx.match[1]));
    if (!question) {
      await ctx.answerCbQuery("Вопрос недоступен.");
      return;
    }

    await ctx.answerCbQuery();
    await ctx.reply(`Напиши сообщение для вопроса #${question.id} или введи /cancel.`);
    session.student = { mode: "awaiting_follow_up", questionId: question.id };
  });

  bot.action(/^student:(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery();
    const user = ensureUser(ctx);
    if (user.role !== "teacher") {
      return;
    }

    await showStudentCard(ctx, Number(ctx.match[1]));
  });

  bot.action(/^message_student:(\d+)$/, async (ctx) => {
    if (ensureUser(ctx).role !== "teacher") {
      await ctx.answerCbQuery();
      return;
    }

    const session = getSession(ctx);
    session.teacher = { mode: "idle" };
    const studentId = Number(ctx.match[1]);
    if (!getStudentById(studentId)) {
      await ctx.answerCbQuery("Студент недоступен.");
      return;
    }

    await ctx.answerCbQuery();
    await ctx.reply(`Напиши сообщение для студента ID ${studentId}. Оно уйдет ему напрямую в Telegram.`);
    session.teacher = { mode: "awaiting_student_message", studentId };
  });

  bot.action(/^student_questions:(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery();
    const user = ensureUser(ctx);
    if (user.role !== "teacher") {
      return;
    }

    const studentId = Number(ctx.match[1]);
    if (getStudentById(studentId)) {
      await showQuestionsList(ctx, studentId);
    }
  });

  bot.on("text", async (ctx) => {
    const user = ensureUser(ctx);
    const session = getSession(ctx);
    const text = ctx.message.text.trim();

    if (user.role === "student" && session.student.mode === "awaiting_question") {
      const question = createQuestion(user.id, text);
      session.student = { mode: "idle" };

      try {
        await bot.telegram.sendMessage(
          config.teacherChatId,
          `Новый анонимный вопрос #${question.id}\nСтудент: ${formatAnonLabel(user.id)}\nСтатус: ожидает\n\n${formatQuestionPreview(question.text)}`,
          questionActionsKeyboard(question.id, user.id)
        );
      } catch {
        await ctx.reply(
          `Вопрос #${question.id} сохранён, но уведомление преподавателю отправить не удалось.`,
          studentMainKeyboard
        );
        return;
      }

      await ctx.reply(`Вопрос отправлен анонимно. Номер: #${question.id}`, studentMainKeyboard);
      return;
    }

    if (user.role === "student" && session.student.mode === "awaiting_follow_up") {
      const question = getStudentQuestion(user, session.student.questionId);
      session.student = { mode: "idle" };
      if (!question) {
        await ctx.reply("Выбери вопрос заново.", studentMainKeyboard);
        return;
      }

      try {
        await bot.telegram.sendMessage(
          config.teacherChatId,
          `Продолжение вопроса #${question.id}\nСтудент: ${formatAnonLabel(user.id)}\n\n${text}`,
          questionActionsKeyboard(question.id, user.id)
        );
        appendQuestionMessage(question.id, user.id, "student_question", text);
      } catch {
        await ctx.reply("Не удалось отправить сообщение по вопросу.", studentMainKeyboard);
        return;
      }

      await ctx.reply(`Сообщение по вопросу #${question.id} отправлено.`, studentMainKeyboard);
      return;
    }

    if (user.role === "teacher" && session.teacher.mode === "awaiting_answer") {
      const { questionId } = session.teacher;
      session.teacher = { mode: "idle" };
      try {
        await deliverAnswerToStudent(bot, questionId, user.id, text);
      } catch {
        await ctx.reply("Не удалось отправить ответ.", teacherMainKeyboard);
        return;
      }
      await ctx.reply(`Ответ на вопрос #${questionId} отправлен.`, teacherMainKeyboard);
      return;
    }

    if (user.role === "teacher" && session.teacher.mode === "awaiting_student_message") {
      const { studentId } = session.teacher;
      session.teacher = { mode: "idle" };
      try {
        await deliverTeacherMessageToStudent(bot, studentId, text);
      } catch {
        await ctx.reply("Не удалось отправить сообщение студенту.", teacherMainKeyboard);
        return;
      }
      await ctx.reply(`Сообщение отправлено студенту ID ${studentId}.`, teacherMainKeyboard);
      return;
    }

    if (user.role === "student") {
      await showStudentMenu(ctx, "Чтобы продолжить диалог, снова выбери вопрос кнопкой под ответом. Для нового вопроса нажми «Задать вопрос».");
      return;
    }

    await showTeacherMenu(ctx, "Используй кнопки «Новые вопросы» или «Студенты».");
  });
}
