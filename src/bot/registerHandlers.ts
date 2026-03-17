import { Telegraf } from "telegraf";

import {
  answerQuestion,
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
import type { BotContext, SessionData } from "./context";
import { formatAnonLabel, formatQuestionStudent, formatStudentSummary } from "./anon";
import { ensureUser } from "./helpers";
import {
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

function toErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function formatConversationHistory(studentId: number): string {
  const entries = listConversationEntries(studentId, 6);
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
    formatConversationHistory(question.studentId)
  ];

  await ctx.reply(
    lines.join("\n"),
    questionActionsKeyboard(question.id, question.studentId, question.status === "answered")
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
  // Сначала доставляем сообщение студенту, и только потом меняем статус вопроса в БД.
  // Это защищает от ситуации, когда вопрос уже "answered", а Telegram-отправка не удалась.
  const question = getQuestionById(questionId);
  if (!question) {
    throw new Error("Question not found");
  }

  if (question.status === "answered") {
    throw new Error("Question is already answered");
  }

  await bot.telegram.sendMessage(
    question.studentTelegramId,
    `Преподаватель ответил на твой вопрос #${question.id}:\n\n${answerText}`,
    studentMainKeyboard
  );

  return answerQuestion(questionId, teacherId, answerText);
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
  return student;
}

export function registerHandlers(bot: Telegraf<BotContext>) {
  // В этом файле сосредоточен почти весь "поведенческий" код бота:
  // какие события мы слушаем и что делаем в каждом пользовательском сценарии.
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
      const question = await deliverAnswerToStudent(bot, questionId, user.id, answerText);
      await ctx.reply(`Ответ отправлен студенту для вопроса #${question.id}.`, teacherMainKeyboard);
    } catch (error) {
      await ctx.reply(toErrorMessage(error, "Не удалось отправить ответ"), teacherMainKeyboard);
    }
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
    ensureUser(ctx);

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
    await ctx.answerCbQuery();
    const user = ensureUser(ctx);
    if (user.role !== "teacher") {
      return;
    }

    const questionId = Number(ctx.match[1]);
    getSession(ctx).teacher = { mode: "awaiting_answer", questionId };
    await ctx.reply(`Напиши ответ для вопроса #${questionId} одним сообщением.`);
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
    await ctx.answerCbQuery();
    const user = ensureUser(ctx);
    if (user.role !== "teacher") {
      return;
    }

    const studentId = Number(ctx.match[1]);
    getSession(ctx).teacher = { mode: "awaiting_student_message", studentId };
    await ctx.reply(`Напиши сообщение для студента ID ${studentId}. Оно уйдет ему напрямую в Telegram.`);
  });

  bot.action(/^student_questions:(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery();
    const user = ensureUser(ctx);
    if (user.role !== "teacher") {
      return;
    }

    await showQuestionsList(ctx, Number(ctx.match[1]));
  });

  bot.on("text", async (ctx) => {
    const user = ensureUser(ctx);
    const session = getSession(ctx);
    const text = ctx.message.text.trim();

    // Если студент сейчас находится в режиме "ожидаем текст вопроса",
    // любое следующее текстовое сообщение трактуем как новый вопрос.
    if (user.role === "student" && session.student.mode === "awaiting_question") {
      const question = createQuestion(user.id, text);
      session.student = { mode: "idle" };

      await ctx.reply(`Вопрос отправлен анонимно. Номер: #${question.id}`, studentMainKeyboard);
      await bot.telegram.sendMessage(
        config.teacherChatId,
        `Новый анонимный вопрос #${question.id}\nСтудент: ${formatAnonLabel(user.id)}\nСтатус: ожидает\n\n${formatQuestionPreview(question.text)}`,
        questionActionsKeyboard(question.id, user.id, false)
      );
      return;
    }

    // Для преподавателя смысл следующего сообщения зависит от сохраненного состояния:
    // это либо ответ на вопрос, либо отдельное сообщение выбранному студенту.
    if (user.role === "teacher" && session.teacher.mode === "awaiting_answer") {
      const { questionId } = session.teacher;
      try {
        const question = await deliverAnswerToStudent(bot, questionId, user.id, text);
        session.teacher = { mode: "idle" };
        await ctx.reply(`Ответ на вопрос #${question.id} отправлен.`, teacherMainKeyboard);
      } catch (error) {
        await ctx.reply(toErrorMessage(error, "Не удалось отправить ответ"), teacherMainKeyboard);
      }
      return;
    }

    if (user.role === "teacher" && session.teacher.mode === "awaiting_student_message") {
      const { studentId } = session.teacher;
      try {
        const student = await deliverTeacherMessageToStudent(bot, studentId, text);
        session.teacher = { mode: "idle" };
        await ctx.reply(`Сообщение отправлено студенту ID ${student.id}.`, teacherMainKeyboard);
      } catch (error) {
        await ctx.reply(toErrorMessage(error, "Не удалось отправить сообщение студенту"), teacherMainKeyboard);
      }
      return;
    }

    if (user.role === "student") {
      await showStudentMenu(ctx, "Нажми «Задать вопрос», и я попрошу текст вопроса.");
      return;
    }

    await showTeacherMenu(ctx, "Используй кнопки «Новые вопросы» или «Студенты».");
  });
}
