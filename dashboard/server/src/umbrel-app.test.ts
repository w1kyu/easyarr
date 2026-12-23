import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { parse } from 'yaml';

const read = (file: string): unknown =>
  parse(
    readFileSync(new URL(`../../../umbrel/w1kyu-easyarr/${file}`, import.meta.url), 'utf8'),
  ) as unknown;

// umbrelOS drops the whole setting without a message if one service name is wrong (D-114).
it("Umbrel's TZ setting names every service with TZ in the compose file, except vpn", () => {
  const { environment } = read('umbrel-app.yml') as {
    environment: { name: string; services: string[]; default: string }[];
  };
  const { services } = read('docker-compose.yml') as {
    services: Record<string, { environment?: Record<string, string> }>;
  };
  const withTz = Object.keys(services).filter(
    (s) => s !== 'vpn' && services[s]?.environment?.['TZ'],
  );
  expect(environment.map((e) => e.name)).toEqual(['TZ']);
  expect(environment[0]?.services.toSorted()).toEqual(withTz.toSorted());
  expect(new Set(withTz.map((s) => services[s]?.environment?.['TZ']))).toEqual(
    new Set([environment[0]?.default]),
  );
});
