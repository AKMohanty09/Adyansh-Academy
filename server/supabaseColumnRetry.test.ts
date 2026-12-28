import test from 'node:test';
import assert from 'node:assert/strict';
import { extractMissingColumnName, stripMissingColumnsFromRows } from './supabase.ts';

test('extractMissingColumnName parses PostgREST and Postgres missing-column errors', () => {
  assert.equal(
    extractMissingColumnName(
      "Could not find the 'last_error' column of 'telegram_communities' in the schema cache",
    ),
    'last_error',
  );
  assert.equal(
    extractMissingColumnName(
      'column "last_synced_at" of relation "telegram_communities" does not exist',
    ),
    'last_synced_at',
  );
  assert.equal(extractMissingColumnName('duplicate key value violates unique constraint'), null);
});

test('stripMissingColumnsFromRows removes specified columns without mutating originals', () => {
  const original = [
    { id: 'c1', group_name: 'Batch A', last_error: 'Bot removed', last_synced_at: '2026-12-27T00:00:00Z' },
  ];
  const cleaned = stripMissingColumnsFromRows(original, ['last_error', 'last_synced_at']);
  assert.deepEqual(cleaned, [{ id: 'c1', group_name: 'Batch A' }]);
  assert.equal(original[0].last_error, 'Bot removed');
});
