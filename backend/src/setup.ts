import { readdir, readFile } from 'node:fs/promises';
import { format } from 'node:util';
import { db, aws, lock, passwordHash, schemas, setting, transaction } from './core.js';
import { createTable } from './dynamo.js';
import { append, startTransport, stopTransport } from './events.js';
import { datePlus, instantAt, today } from './calendar.js';

const quote = (identifier: string) => '"' + identifier.replaceAll('"', '""') + '"';
const literal = (value: string) => "'" + value.replaceAll("'", "''") + "'";
const schemaNames = [...Object.values(schemas), 'jobs'];
const migrationDirectory = new URL('../migrations/', import.meta.url);

async function migrate() {
  await transaction(async (client) => {
    await lock(client, 'habitloop-schema-migrations');
    await client.query(
      'CREATE TABLE IF NOT EXISTS public.habitloop_migrations (name text PRIMARY KEY, ran_at timestamptz NOT NULL DEFAULT now())',
    );
    for (const name of (await readdir(migrationDirectory))
      .filter((x) => /^\d+.*\.sql$/.test(x))
      .sort()) {
      const exists = await client.query('SELECT 1 FROM public.habitloop_migrations WHERE name=$1', [
        name,
      ]);
      if (exists.rowCount) continue;
      await client.query(await readFile(new URL(name, migrationDirectory), 'utf8'));
      await client.query('INSERT INTO public.habitloop_migrations (name) VALUES ($1)', [name]);
    }
    const database = quote(
      (await client.query<{ name: string }>('SELECT current_database() AS name')).rows[0].name,
    );
    for (const schema of schemaNames) {
      if (schema === 'jobs' && aws) continue;
      const name = `habitloop_${schema}`,
        role = quote(name);
      const password = literal(setting(`DB_PASS_${schema.toUpperCase()}`, 'habitloop'));
      const exists = await client.query('SELECT 1 FROM pg_roles WHERE rolname=$1', [name]);
      if (!exists.rowCount) await client.query(`CREATE ROLE ${role} LOGIN PASSWORD ${password}`);
      await client.query(`GRANT CONNECT ON DATABASE ${database} TO ${role}`);
      if (schema === 'jobs') {
        await client.query(`GRANT CREATE ON DATABASE ${database} TO ${role}`);
        continue;
      }
      await client.query(`GRANT USAGE ON SCHEMA ${quote(schema)} TO ${role}`);
      await client.query(
        `GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA ${quote(schema)} TO ${role}`,
      );
    }
  });
}

async function seed() {
  await transaction(async (client) => {
    const didSeed =
      await client.query(`INSERT INTO public.habitloop_migrations (name) VALUES ('demo-pilot-v1')
      ON CONFLICT DO NOTHING RETURNING name`);
    if (!didSeed.rowCount) return;
    await client.query(
      `INSERT INTO identity.tenants VALUES ('northside','Northside Walkers'),('riverside','Riverside Runners')`,
    );
    await client.query(
      `INSERT INTO identity.people (id,email,name,password_hash) VALUES
      ('mira','mira@habitloop.test','Mira Patel',$1),('zoe','zoe@habitloop.test','Zoe Rivera',$2)`,
      [passwordHash('habitloop-demo'), passwordHash('habitloop-demo')],
    );
    await client.query(
      `INSERT INTO identity.memberships VALUES ('northside','mira','organizer'),('riverside','zoe','member')`,
    );
    const zone = 'America/New_York',
      date = today(zone),
      start = datePlus(date, -16);
    await client.query(
      `INSERT INTO activity.habits (tenant,member,id,name,zone,minutes) VALUES ('northside','mira','demo-walk','Daily walk',$1,30)`,
      [zone],
    );
    const allDays = [1, 2, 3, 4, 5, 6, 7];
    await client.query(
      `INSERT INTO activity.schedules (tenant,member,habit,version,effective_date,days,preferred_time) VALUES
      ('northside','mira','demo-walk',1,$1,$3,'07:15'),('northside','mira','demo-walk',2,$2,$3,'18:30')`,
      [start, datePlus(start, 8), allDays],
    );
    for (const day of [0, 1, 2, 3, 5, 7, 8, 10, 13]) {
      const local = datePlus(start, day),
        instant = instantAt(local, day < 8 ? '07:15' : '18:30', zone);
      await client.query(
        `INSERT INTO activity.logs VALUES ('northside','mira','demo-walk',$1,'manual',35,$2,$2,$3,$4,1,$1,NULL,false)`,
        [`seed-walk-${day}`, instant, local, day < 8 ? 1 : 2],
      );
    }
    await client.query(
      `INSERT INTO challenge.challenges VALUES
      ('northside','walking-30','Northside 30-Day Walk','private',$1,$2,$3,30),
      ('northside','weekend-walk','Northside Walking Club','public',$1,$2,$3,25),
      ('riverside','river-5k','River Trail Challenge','public',$1,$2,$3,20)`,
      [zone, date, datePlus(date, 29)],
    );
    await client.query(`INSERT INTO challenge.invites VALUES ('northside','walk-invite','walking-30','mira',now()+interval '7 days',NULL),
      ('northside','expired-invite','walking-30','mira',now()-interval '1 day',NULL)`);
    await append(
      client,
      'activity',
      'ActivityRecorded.v1',
      { tenant: 'northside', member: 'mira' },
      { activityId: 'seed-walk-13', activityVersion: 1 },
    );
  });
}

try {
  await migrate();
  if (!aws) {
    await startTransport(true);
    for (let attempt = 1; ; attempt++) {
      try {
        await createTable();
        break;
      } catch (error) {
        if (attempt === 12) throw error;
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
    }
    if (process.env.DEMO_SEED !== 'false') await seed();
  }
  console.log('HabitLoop data stores are ready.');
} catch (error) {
  console.error(format('Setup failed: %s', error instanceof Error ? error.message : error));
  process.exitCode = 1;
} finally {
  await stopTransport();
  await db().end();
}
