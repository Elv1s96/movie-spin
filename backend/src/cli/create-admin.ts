// Створює першого (головного) адміна. Головний адмін у системі один, тож
// якщо він уже є або такий e-mail зайнятий — команда відмовляє й нічого не міняє.
//
//   npm run admin:create -- you@example.com            (пароль спитає)
//   npm run admin:create -- you@example.com "пароль"
// Забутий пароль головного адміна (більше його змінити нікому):
//   npm run admin:create -- --reset-password you@example.com
// У проді: docker compose -f docker-compose.prod.yml exec backend \
//            node dist/cli/create-admin.js you@example.com
import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { createInterface } from 'readline';
import { MODULE_KEYS } from '../access/modules';

function fail(message: string): never {
  console.error(`✗ ${message}`);
  process.exit(1);
}

/** Питає пароль, не показуючи його на екрані (якщо це справжній термінал). */
function askPassword(): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const out = rl as unknown as { _writeToOutput: (s: string) => void };
  let muted = false;
  if (process.stdin.isTTY) {
    out._writeToOutput = (s) => {
      if (!muted) process.stdout.write(s);
    };
  }
  return new Promise((resolve) => {
    rl.question('Пароль (мін. 6 символів): ', (answer) => {
      rl.close();
      if (process.stdin.isTTY) process.stdout.write('\n');
      resolve(answer);
    });
    muted = true;
  });
}

/** Просте питання «так/ні» з видимою відповіддю. */
function askYes(question: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(/^(y|yes|т|так)$/i.test(answer.trim()));
    });
  });
}

/**
 * Пароль з аргументу або з прихованого запиту. Прихований ввід не показує,
 * в якій розкладці набрано, тож про не-латинські символи перепитуємо.
 */
async function readPassword(passwordArg: string | undefined): Promise<string> {
  const password = passwordArg ?? (await askPassword());
  if (password.length < 6) fail('Пароль має бути не коротший за 6 символів');
  if (passwordArg === undefined && /[^\x20-\x7e]/.test(password)) {
    const ok = await askYes(
      'У паролі є не латинські символи — можливо, не та розкладка. Лишити так? (y/N) ',
    );
    if (!ok) fail('Скасовано. Перемкни розкладку й запусти команду ще раз');
  }
  return password;
}

async function main() {
  const args = process.argv.slice(2);
  const reset = args[0] === '--reset-password';
  const [emailArg, passwordArg] = reset ? args.slice(1) : args;
  const email = (emailArg ?? '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    fail('Вкажи e-mail: npm run admin:create -- you@example.com [пароль]');
  }

  const prisma = new PrismaClient();
  try {
    if (reset) {
      const user = await prisma.user.findUnique({ where: { email } });
      if (!user || user.role !== 'owner') {
        fail(`${email} — не головний адмін; паролі решти міняються в адмінці`);
      }
      const password = await readPassword(passwordArg);
      await prisma.user.update({
        where: { id: user.id },
        data: { passwordHash: await bcrypt.hash(password, 10) },
      });
      console.log(`✓ Пароль головного адміна ${email} змінено`);
      return;
    }

    const owner = await prisma.user.findFirst({ where: { role: 'owner' } });
    if (owner) fail(`Головний адмін уже є: ${owner.email}`);
    const taken = await prisma.user.findUnique({ where: { email } });
    if (taken) fail(`Користувач ${email} уже існує`);

    const password = await readPassword(passwordArg);

    await prisma.user.create({
      data: {
        email,
        passwordHash: await bcrypt.hash(password, 10),
        role: 'owner',
        modules: MODULE_KEYS,
      },
    });
    console.log(`✓ Головного адміна створено: ${email}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
