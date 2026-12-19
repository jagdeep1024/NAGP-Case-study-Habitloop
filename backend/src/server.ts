import Fastify, { LogController } from 'fastify';
import { ZodError } from 'zod';
import { db, Fault, services, type Service, aws } from './core.js';
import { consume, outbox, startTransport, stopTransport } from './events.js';

const service = process.env.SERVICE as Service;
if (!services.includes(service)) throw new Error('Set SERVICE to one of the six HabitLoop services.');
const app = Fastify({
  logger: {
    level: process.env.LOG_LEVEL ?? 'info',
    redact: ['req.headers.authorization', 'req.headers.cookie'],
  },
  logController: new LogController({ disableRequestLogging: true }),
});
app.setErrorHandler((error, req, reply) => {
  if (error instanceof Fault) {
    if (error.statusCode === 401 || error.statusCode === 403)
      req.log.warn({ event: 'auth-rejected', service, statusCode: error.statusCode, requestId: req.id }, 'Authentication rejected');
    else if (error.statusCode >= 500)
      req.log.error({ event: 'api-failed', service, statusCode: error.statusCode, requestId: req.id }, 'API failed');
    return reply.code(error.statusCode).send({ message: error.message });
  }
  if (error instanceof ZodError)
    return reply.code(422).send({ message: error.issues.map((issue) => issue.message).join(' ') });
  if (
    error instanceof Error &&
    'statusCode' in error &&
    typeof error.statusCode === 'number' &&
    error.statusCode < 500
  )
    return reply.code(error.statusCode).send({ message: error.message });
  req.log.error(
    { error: error instanceof Error ? error.message : String(error), service, requestId: req.id },
    'Request failed',
  );
  return reply.code(500).send({ message: 'The service could not complete the request.' });
});
app.get('/health', async () => {
  await db().query('SELECT 1');
  return { service, status: 'ready' };
});

const timers: NodeJS.Timeout[] = [];
const report = (error: unknown) =>
  app.log.error(
    { error: error instanceof Error ? error.message : String(error), service },
    'Outbox publication failed',
  );
if (['activity', 'integration', 'challenge', 'analytics'].includes(service)) await startTransport();

switch (service) {
  case 'user':
    (await import('./user.js')).register(app);
    break;
  case 'activity': {
    const activity = await import('./activity.js');
    activity.register(app);
    timers.push(outbox('activity', report));
    await consume('activity', activity.applyPartner);
    break;
  }
  case 'challenge':
    (await import('./challenge.js')).register(app);
    timers.push(outbox('challenge', report));
    break;
  case 'integration': {
    const integration = await import('./integration.js');
    integration.register(app);
    timers.push(outbox('integration', report));
    if (!aws) await consume('normalize', integration.normalize);
    break;
  }
  case 'analytics': {
    const analytics = await import('./analytics.js');
    analytics.register(app);
    await consume('analytics', analytics.onEvent);
    break;
  }
  case 'recommendation':
    (await import('./recommendation.js')).register(app);
    break;
}
async function stop() {
  for (const timer of timers) clearInterval(timer);
  await app.close();
  await stopTransport();
  await db().end();
}
process.once('SIGTERM', () => void stop());
process.once('SIGINT', () => void stop());
await app.listen({ host: '0.0.0.0', port: Number(process.env.PORT ?? 8080) });
