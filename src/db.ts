import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

import type {
  ConversationEntry,
  ConversationEntryKind,
  QuestionRecord,
  QuestionWithStudent,
  StudentSummary,
  UserRecord,
  UserRole
} from "./types";

const dataDir = path.join(process.cwd(), "data");
const dbPath = path.join(dataDir, "bot.sqlite");

fs.mkdirSync(dataDir, { recursive: true });

const db = new Database(dbPath);

db.pragma("journal_mode = WAL");

// Для MVP мы создаем схему прямо на старте приложения.
// Это удобно как учебный прием: вся структура БД видна в одном месте.
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    telegram_id INTEGER NOT NULL UNIQUE,
    username TEXT,
    first_name TEXT,
    last_name TEXT,
    role TEXT NOT NULL CHECK (role IN ('student', 'teacher')),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS questions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id INTEGER NOT NULL,
    text TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'answered')) DEFAULT 'pending',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    answered_at TEXT,
    FOREIGN KEY (student_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS answers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    question_id INTEGER NOT NULL UNIQUE,
    teacher_id INTEGER NOT NULL,
    text TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (question_id) REFERENCES questions(id),
    FOREIGN KEY (teacher_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS conversation_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id INTEGER NOT NULL,
    question_id INTEGER,
    kind TEXT NOT NULL CHECK (kind IN ('student_question', 'teacher_answer', 'teacher_message')),
    text TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (student_id) REFERENCES users(id),
    FOREIGN KEY (question_id) REFERENCES questions(id)
  );
`);

const upsertUserStatement = db.prepare(`
  INSERT INTO users (telegram_id, username, first_name, last_name, role)
  VALUES (@telegramId, @username, @firstName, @lastName, @role)
  ON CONFLICT(telegram_id) DO UPDATE SET
    username = excluded.username,
    first_name = excluded.first_name,
    last_name = excluded.last_name,
    role = excluded.role
`);

const getUserByTelegramIdStatement = db.prepare(`
  SELECT
    id,
    telegram_id AS telegramId,
    username,
    first_name AS firstName,
    last_name AS lastName,
    role,
    created_at AS createdAt
  FROM users
  WHERE telegram_id = ?
`);

const insertQuestionStatement = db.prepare(`
  INSERT INTO questions (student_id, text)
  VALUES (?, ?)
`);

const getQuestionByIdStatement = db.prepare(`
  SELECT
    q.id,
    q.student_id AS studentId,
    q.text,
    q.status,
    q.created_at AS createdAt,
    q.answered_at AS answeredAt,
    u.telegram_id AS studentTelegramId
  FROM questions q
  INNER JOIN users u ON u.id = q.student_id
  WHERE q.id = ?
`);

const listRecentQuestionsStatement = db.prepare(`
  SELECT
    q.id,
    q.student_id AS studentId,
    q.text,
    q.status,
    q.created_at AS createdAt,
    q.answered_at AS answeredAt,
    u.telegram_id AS studentTelegramId
  FROM questions q
  INNER JOIN users u ON u.id = q.student_id
  ORDER BY q.id DESC
  LIMIT ?
`);

const listStudentsStatement = db.prepare(`
  SELECT
    u.id,
    u.telegram_id AS telegramId,
    u.username,
    u.first_name AS firstName,
    u.last_name AS lastName,
    u.created_at AS createdAt,
    COUNT(q.id) AS questionsCount
  FROM users u
  LEFT JOIN questions q ON q.student_id = u.id
  WHERE u.role = 'student'
  GROUP BY u.id
  ORDER BY u.id DESC
`);

const getStudentByIdStatement = db.prepare(`
  SELECT
    u.id,
    u.telegram_id AS telegramId,
    u.username,
    u.first_name AS firstName,
    u.last_name AS lastName,
    u.created_at AS createdAt,
    COUNT(q.id) AS questionsCount
  FROM users u
  LEFT JOIN questions q ON q.student_id = u.id
  WHERE u.id = ? AND u.role = 'student'
  GROUP BY u.id
`);

const listQuestionsByStudentStatement = db.prepare(`
  SELECT
    q.id,
    q.student_id AS studentId,
    q.text,
    q.status,
    q.created_at AS createdAt,
    q.answered_at AS answeredAt,
    u.telegram_id AS studentTelegramId
  FROM questions q
  INNER JOIN users u ON u.id = q.student_id
  WHERE q.student_id = ?
  ORDER BY q.id DESC
  LIMIT ?
`);

const insertAnswerStatement = db.prepare(`
  INSERT INTO answers (question_id, teacher_id, text)
  VALUES (?, ?, ?)
`);

const insertConversationEntryStatement = db.prepare(`
  INSERT INTO conversation_entries (student_id, question_id, kind, text)
  VALUES (?, ?, ?, ?)
`);

const markAnsweredStatement = db.prepare(`
  UPDATE questions
  SET status = 'answered', answered_at = CURRENT_TIMESTAMP
  WHERE id = ?
`);

const listConversationEntriesStatement = db.prepare(`
  SELECT
    id,
    student_id AS studentId,
    question_id AS questionId,
    kind,
    text,
    created_at AS createdAt
  FROM conversation_entries
  WHERE student_id = ?
  ORDER BY id DESC
  LIMIT ?
`);

export function upsertUser(input: {
  telegramId: number;
  username: string | null;
  firstName: string | null;
  lastName: string | null;
  role: UserRole;
}): UserRecord {
  upsertUserStatement.run(input);
  return getUserByTelegramId(input.telegramId);
}

export function getUserByTelegramId(telegramId: number): UserRecord {
  const user = getUserByTelegramIdStatement.get(telegramId) as UserRecord | undefined;
  if (!user) {
    throw new Error(`User with telegram id ${telegramId} was not found`);
  }

  return user;
}

export function createQuestion(studentId: number, text: string): QuestionRecord {
  const result = insertQuestionStatement.run(studentId, text);
  // Историю общения храним отдельно от "официального" ответа, чтобы позже
  // можно было показывать тред по студенту, а не только статус вопроса.
  insertConversationEntryStatement.run(studentId, result.lastInsertRowid, "student_question", text);
  const question = getQuestionByIdStatement.get(result.lastInsertRowid) as QuestionWithStudent | undefined;

  if (!question) {
    throw new Error("Failed to create question");
  }

  return {
    id: question.id,
    studentId: question.studentId,
    text: question.text,
    status: question.status,
    createdAt: question.createdAt,
    answeredAt: question.answeredAt
  };
}

export function getQuestionById(questionId: number): QuestionWithStudent | null {
  return (getQuestionByIdStatement.get(questionId) as QuestionWithStudent | undefined) ?? null;
}

export function listRecentQuestions(limit = 10): QuestionWithStudent[] {
  return listRecentQuestionsStatement.all(limit) as QuestionWithStudent[];
}

export function listStudents(): StudentSummary[] {
  return listStudentsStatement.all() as StudentSummary[];
}

export function getStudentById(studentId: number): StudentSummary | null {
  return (getStudentByIdStatement.get(studentId) as StudentSummary | undefined) ?? null;
}

export function listQuestionsByStudent(studentId: number, limit = 10): QuestionWithStudent[] {
  return listQuestionsByStudentStatement.all(studentId, limit) as QuestionWithStudent[];
}

export function listConversationEntries(studentId: number, limit = 8): ConversationEntry[] {
  return listConversationEntriesStatement.all(studentId, limit) as ConversationEntry[];
}

function insertConversationEntry(
  studentId: number,
  questionId: number | null,
  kind: ConversationEntryKind,
  text: string
) {
  insertConversationEntryStatement.run(studentId, questionId, kind, text);
}

const answerQuestionTransaction = db.transaction((questionId: number, teacherId: number, studentId: number, text: string) => {
  // Ответ, смена статуса вопроса и запись в историю должны происходить как одно действие.
  insertAnswerStatement.run(questionId, teacherId, text);
  markAnsweredStatement.run(questionId);
  insertConversationEntry(studentId, questionId, "teacher_answer", text);
});

export function answerQuestion(questionId: number, teacherId: number, text: string): QuestionWithStudent {
  const question = getQuestionById(questionId);
  if (!question) {
    throw new Error("Question not found");
  }

  if (question.status === "answered") {
    throw new Error("Question is already answered");
  }

  answerQuestionTransaction(questionId, teacherId, question.studentId, text);

  const updated = getQuestionById(questionId);
  if (!updated) {
    throw new Error("Question disappeared after answering");
  }

  return updated;
}

export function createTeacherMessage(studentId: number, text: string) {
  insertConversationEntry(studentId, null, "teacher_message", text);
}
