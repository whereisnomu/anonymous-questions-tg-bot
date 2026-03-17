import { Telegraf } from "telegraf";

import { config } from "../config";
import type { BotContext } from "./context";
import { sessionMiddleware } from "./context";
import { registerHandlers } from "./registerHandlers";

export function createBot(): Telegraf<BotContext> {
  const bot = new Telegraf<BotContext>(config.botToken);
  bot.use(sessionMiddleware);
  registerHandlers(bot);
  return bot;
}
