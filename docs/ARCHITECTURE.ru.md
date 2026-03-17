# Архитектура проекта

## Общая идея

Проект представляет собой небольшой Telegram-бот для анонимных вопросов преподавателю.

Архитектурно это:

- один процесс `Node.js`
- один бот `Telegraf`
- одна локальная база `SQLite`
- один Express-сервер для режима webhook

На практике основной режим для MVP — `long polling`.

## Слои

### 1. Entry point

Файл: `src/index.ts`

Отвечает за запуск приложения:

- создает бота
- подключает graceful shutdown
- запускает сервер или polling

### 2. Runtime / delivery layer

Файлы:

- `src/server.ts`
- `src/config.ts`

Здесь решается, как бот получает обновления:

- через polling
- через webhook

### 3. Telegram UI layer

Файлы:

- `src/bot/registerHandlers.ts`
- `src/bot/keyboards.ts`
- `src/bot/messages.ts`
- `src/bot/anon.ts`
- `src/bot/helpers.ts`
- `src/bot/context.ts`

Этот слой отвечает за:

- кнопки
- тексты
- маршрутизацию команд и callback-ов
- роли пользователя
- локальное состояние диалога

### 4. Persistence layer

Файл: `src/db.ts`

Этот слой отвечает за:

- создание таблиц
- SQL-запросы
- транзакции
- получение и сохранение данных

### 5. Domain model

Файл: `src/types.ts`

Здесь лежат типы сущностей:

- пользователь
- вопрос
- ответ
- запись истории

## Поток данных

### Студент задает вопрос

```text
Telegram message
  -> Telegraf handler
  -> session: awaiting_question
  -> createQuestion()
  -> запись в questions
  -> запись в conversation_entries
  -> уведомление преподавателю
```

### Преподаватель отвечает

```text
Telegram callback/button
  -> session: awaiting_answer
  -> teacher sends text
  -> sendMessage(student)
  -> answerQuestion()
  -> запись в answers
  -> обновление questions.status
  -> запись в conversation_entries
```

## Почему здесь нет ORM

Для учебного проекта `better-sqlite3` полезен тем, что позволяет видеть SQL напрямую.

Это помогает лучше понять:

- структуру таблиц
- реальные запросы
- связи между сущностями
- транзакции

ORM можно добавить позже как отдельное упражнение.

## Почему здесь нет отдельного service layer

В большом проекте между `bot` и `db` обычно появляется сервисный слой:

- `questionService`
- `studentService`
- `teacherService`

Но для текущего MVP это было бы избыточно.

Сейчас проект находится в хорошей учебной точке:

- он уже не хаотичный
- но еще достаточно маленький, чтобы его можно было понять целиком

## Главные компромиссы MVP

- `SQLite` вместо PostgreSQL
- in-memory session вместо внешнего хранилища
- один процесс вместо нескольких сервисов
- минимум abstraction-слоев

Это осознанные упрощения, чтобы проект оставался быстрым, дешевым и понятным.
