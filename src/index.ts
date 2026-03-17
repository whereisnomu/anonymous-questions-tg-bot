import { createBot } from "./bot/createBot";
import { startServer } from "./server";

async function main() {
  // Главная точка входа: создаем бота и передаем управление
  // в слой запуска, который решает, работать через polling или webhook.
  const bot = createBot();

  process.once("SIGINT", () => bot.stop("SIGINT"));
  process.once("SIGTERM", () => bot.stop("SIGTERM"));

  await startServer(bot);
  console.log("Bot started");
}

main().catch((error) => {
  console.error("Failed to start application", error);
  process.exit(1);
});
