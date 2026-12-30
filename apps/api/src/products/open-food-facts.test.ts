// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import type { ConfigService } from '@nestjs/config';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Env } from '../config/env.js';
import { ExportReadError, figureOf, OpenFoodFacts, ProductSourceError } from './open-food-facts.js';

const CODE = '5900512320359';
const MILK = {
  product_name: 'Milk 3.2%',
  brands: 'Dairy',
  quantity: '1 l',
  product_quantity: '1000',
  serving_quantity: 250,
  nutrition_data_per: '100ml',
  nutriments: { 'energy-kcal_100g': 60, proteins_100g: '3.2', fat_100g: 3.2, energy_100g: 251 },
  last_modified_t: 1_770_000_000,
  unique_scans_n: 42,
};

describe('Open Food Facts, as an instance asks it', () => {
  let server: Server;
  let answer: (req: IncomingMessage, res: ServerResponse) => void;
  let asked: IncomingMessage[];
  let source: OpenFoodFacts;

  const askingAt = (address: string, contact?: string) =>
    new OpenFoodFacts({
      get: (name: string) =>
        ({
          OPEN_FOOD_FACTS_URL: address,
          OPEN_FOOD_FACTS_EXPORT_URL: `${address}/export.csv.gz`,
          OPERATOR_CONTACT: contact,
        })[name],
    } as unknown as ConfigService<Env, true>);

  beforeEach(async () => {
    asked = [];
    server = createServer((req, res) => {
      asked.push(req);
      answer(req, res);
    });
    await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
    const { port } = server.address() as AddressInfo;
    source = askingAt(`http://127.0.0.1:${port}`, 'operator@example.test');
  });

  afterEach(async () => {
    server.closeAllConnections();
    await new Promise((closed) => server.close(closed));
  });

  const says = (status: number, body: string | Buffer) => {
    answer = (_req, res) => void res.writeHead(status).end(body);
  };

  describe('about a code', () => {
    it('is told who asks, and says what the label holds', async () => {
      says(200, JSON.stringify({ status: 1, product: MILK }));

      const product = await source.product(CODE);

      expect(product).toMatchObject({
        code: CODE,
        name: 'Milk 3.2%',
        packAmount: 1000,
        servingAmount: 250,
        per: 'ml',
        reading: { kcal: 60, kj: 251, protein: 3.2, fat: 3.2, carbs: null },
        scans: 42,
      });
      expect(asked[0]!.url).toMatch(new RegExp(`^/api/v2/product/${CODE}\\.json\\?fields=`));
      expect(asked[0]!.headers['user-agent']).toMatch(/^DietApp\/\S+ \(operator@example\.test\)$/);
    });

    it('is asked for what a product is read from, and for nothing more', async () => {
      says(200, JSON.stringify({ status: 1, product: MILK }));

      await source.product(CODE);

      const fields = new URL(asked[0]!.url!, 'http://here').searchParams.get('fields')!.split(',');
      expect(fields.sort()).toEqual(['code', ...Object.keys(MILK)].sort());
      expect(asked[0]!.method).toBe('GET');
    });

    it('is told of the project where the operator gave no address', async () => {
      says(404, '');
      const { port } = server.address() as AddressInfo;

      await askingAt(`http://127.0.0.1:${port}`).product(CODE);

      expect(asked[0]!.headers['user-agent']).toMatch(/ \(https:\/\/github\.com\/\S+\)$/);
    });

    it('says every figure of a label it gives, each under its own name', async () => {
      const label = {
        'energy-kcal': 1,
        'energy-kj': 2,
        energy: 3,
        proteins: 4,
        fat: 5,
        carbohydrates: 6,
        fiber: 7,
        sugars: 8,
        salt: 9,
        sodium: 10,
        'saturated-fat': 11,
        alcohol: 12,
        polyols: 13,
      };
      const nutriments = Object.fromEntries(
        Object.entries(label).map(([name, figure]) => [`${name}_100g`, figure]),
      );
      says(
        200,
        JSON.stringify({ status: 1, product: { ...MILK, nutrition_data_per: '100g', nutriments } }),
      );

      expect(await source.product(CODE)).toEqual({
        code: CODE,
        name: MILK.product_name,
        brands: MILK.brands,
        quantity: MILK.quantity,
        packAmount: 1000,
        servingAmount: 250,
        per: 'g',
        reading: {
          kcal: 1,
          kj: 2,
          protein: 4,
          fat: 5,
          carbs: 6,
          fiber: 7,
          sugars: 8,
          salt: 9,
          sodium: 10,
          saturatedFat: 11,
          alcohol: 12,
          polyols: 13,
        },
        changedAt: MILK.last_modified_t,
        scans: 42,
      });
    });

    it.each([
      ['answers so', 404, ''],
      ['says so in its answer', 200, JSON.stringify({ status: 0 })],
      ['says so beside what is left of it', 200, JSON.stringify({ status: 0, product: MILK })],
      ['answers with no product', 200, JSON.stringify({ status: 1, product: null })],
      ['answers with nothing at all', 200, 'null'],
    ])('knows none where it %s', async (_how, status, body) => {
      says(status, body);

      expect(await source.product(CODE)).toBeNull();
    });

    it('takes a product that says little for one that says little', async () => {
      says(200, JSON.stringify({ status: 1, product: { nutriments: 'none', brands: 7 } }));

      expect(await source.product(CODE)).toMatchObject({
        name: '',
        brands: '',
        packAmount: null,
        per: null,
        reading: { kcal: null, protein: null },
      });
    });

    it.each([
      ['a fault of its own', 503, 'later', 'It answered 503.'],
      ['no JSON', 200, '<html>', 'Its answer is no JSON.'],
    ])(
      'gave no answer where it sends %s, which is not that it knows none',
      async (_what, status, body, why) => {
        says(status, body);

        const failure = await source.product(CODE).catch((err: unknown) => err);

        expect(failure).toBeInstanceOf(ProductSourceError);
        expect((failure as Error).message).toBe(why);
      },
    );

    it('gave no answer where nobody is there', async () => {
      // A port nobody listens at: the one of the server, once it is closed.
      const { port } = server.address() as AddressInfo;
      await new Promise((closed) => server.close(closed));

      await expect(askingAt(`http://127.0.0.1:${port}`).product(CODE)).rejects.toBeInstanceOf(
        ProductSourceError,
      );
    });
  });

  describe('as a whole export', () => {
    const TEXT = Array.from({ length: 4000 }, (_, n) => `${CODE}\tproduct ${n}\n`).join('');
    const read = async (from = source) => {
      const parts: Buffer[] = [];
      for await (const part of from.exportText()) parts.push(part);
      return Buffer.concat(parts).toString('utf8');
    };

    it('is unpacked as it comes', async () => {
      says(200, gzipSync(TEXT));

      expect(await read()).toBe(TEXT);
      expect(asked[0]!.url).toBe('/export.csv.gz');
    });

    it.each([
      ['it is not there', 404, 'gone', /^It answered 404 /],
      ['it is not packed', 200, TEXT, /^Reading it stopped: /],
      // Half a file is never taken for a whole one.
      ['it ends too soon', 200, gzipSync(TEXT).subarray(0, 900), /^Reading it stopped: /],
    ])('ends in an error where %s', async (_what, status, body, why) => {
      says(status, body);

      const failure = await read().catch((err: unknown) => err);

      expect(failure).toBeInstanceOf(ExportReadError);
      expect((failure as Error).message).toMatch(why);
    });

    it('ends in an error where nobody is there', async () => {
      const { port } = server.address() as AddressInfo;
      await new Promise((closed) => server.close(closed));

      await expect(read(askingAt(`http://127.0.0.1:${port}`))).rejects.toThrow(
        /^It could not be reached: /,
      );
    });
  });
});

describe('a figure of Open Food Facts', () => {
  it.each([
    [3.2, 3.2],
    ['3.2', 3.2],
    [' 1e2 ', 100],
    ['-4', -4],
    ['', null],
    ['3,2', null],
    ['about 3', null],
    ['0x10', null],
    [Number.NaN, null],
    [Number.POSITIVE_INFINITY, null],
    ['1e999', null],
    [null, null],
    [true, null],
  ])('is the plain number it is written as, or none: %j', (written, figure) => {
    expect(figureOf(written)).toBe(figure);
  });
});
