import chalk from "chalk";
import { createSpinner } from "nanospinner";

/**
 * AI-specific logger — extends the existing CLI logger style
 * with Jaimeet AI branded messages and spinners.
 */

export const aiLog = {
  thinking: () => console.log(chalk.magentaBright("🧠 Understanding your request...")),
  scanning: () => console.log(chalk.blueBright("📁 Scanning relevant files...")),
  asking: (provider = "AI") =>
    console.log(chalk.cyanBright(`🤖 Asking ${provider}...`)),
  applying: () => console.log(chalk.greenBright("🛠  Applying changes...")),
  done: () => console.log(chalk.greenBright("✅ Task completed!")),
  safeMode: () =>
    console.log(chalk.yellowBright("🔒 Safe mode active — changes require your approval.")),
  memory: () => console.log(chalk.gray("💾 Saving to project memory...")),
  backup: () => console.log(chalk.gray("📦 Backing up modified files...")),
  retry: (attempt) =>
    console.log(chalk.yellowBright(`🔄 Retrying AI response (attempt ${attempt}/3)...`)),
  warn: (msg) => console.log(chalk.yellowBright(`⚠️  ${msg}`)),
  error: (msg) => console.log(chalk.redBright(`❌ ${msg}`)),
  info: (msg) => console.log(chalk.blueBright(`ℹ️  ${msg}`)),
  success: (msg) => console.log(chalk.greenBright(`✅ ${msg}`)),
  divider: () =>
    console.log(chalk.gray("─".repeat(50))),
};

/**
 * Create a spinner with AI branding
 */
export function makeAiSpinner(text = "Processing...") {
  return createSpinner(chalk.cyanBright(text)).start();
}
