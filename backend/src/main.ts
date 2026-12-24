import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  const config = app.get(ConfigService);

  // У проді запит іде Caddy → nginx (контейнер web) → бекенд, тож реальний IP
  // клієнта лежить у X-Forwarded-For, а не в сокеті. Довіряємо лише проксі з
  // приватних/локальних адрес (nginx і докер-шлюз): перша публічна адреса
  // справа в ланцюжку — це клієнт. Підробити її ззовні не вийде, бо Caddy
  // за замовчуванням перезаписує вхідний X-Forwarded-For. Потрібно для
  // лімітів частоти Бінго (req.ip); решта застосунку req.ip не використовує.
  app.set(
    'trust proxy',
    config.get<string>('TRUST_PROXY', 'loopback, linklocal, uniquelocal'),
  );

  // Розібраний файл субтитрів (тисячі реплік) не влазить у типові 100 КБ.
  app.useBodyParser('json', { limit: '5mb' });

  app.setGlobalPrefix('api');
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  app.enableCors({
    origin: config.get<string>('CORS_ORIGIN', 'http://localhost:5173'),
    credentials: true,
  });

  const port = config.get<number>('PORT', 3000);
  await app.listen(port);
  console.log(`🎡 Spin API running on http://localhost:${port}/api`);
}
bootstrap();
