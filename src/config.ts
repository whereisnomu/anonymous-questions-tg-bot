import dotenv from "dotenv";

dotenv.config();

function getRequiredNumber(name: string): number {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required env var: ${name}`);
  }

  const parsed = Number(value);
  if (Number.isNaN(parsed)) {
    throw new Error(`Env var ${name} must be a number`);
  }

  return parsed;
}

function getRequiredString(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required env var: ${name}`);
  }

  return value;
}

export const config = {
  botToken: getRequiredString("BOT_TOKEN"),
  teacherChatId: getRequiredNumber("TEACHER_CHAT_ID"),
  port: Number(process.env.PORT ?? 3000),
  useWebhook: process.env.USE_WEBHOOK === "true",
  webhookDomain: process.env.WEBHOOK_DOMAIN ?? "",
  webhookSecret: process.env.WEBHOOK_SECRET ?? ""
};
