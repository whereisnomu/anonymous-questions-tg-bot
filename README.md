# Anonymous Questions Bot

Minimal Telegram bot for anonymous student questions to one teacher.

## Features

- Students send anonymous questions through Telegram buttons
- Teacher works from an interactive Telegram panel with buttons
- Teacher can open recent questions, answer them, browse students by internal id, and send direct messages
- Students receive answers and teacher messages in the same chat
- SQLite storage with automatic table creation

## Setup

1. Copy `.env.example` to `.env`
2. Set `BOT_TOKEN`
3. Set `TEACHER_CHAT_ID` to your Telegram numeric chat id
4. Install dependencies with `npm install`
5. Run `npm run dev`

## Main flow

- Student presses `Задать вопрос` and sends the question text
- Teacher presses `Новые вопросы` and selects a question from inline buttons
- Teacher can answer the selected question without typing command syntax
- Teacher can open `Студенты`, pick a student by internal id, and send a direct message

## Optional commands

- `/start`
- `/help`
- `/questions`
- `/reply <question_id> <answer>`

## Notes

- By default the app uses long polling
- Set `USE_WEBHOOK=true` and webhook variables if you want to receive Telegram updates via Express
