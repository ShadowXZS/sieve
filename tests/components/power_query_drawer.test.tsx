/**
 * Power Query Drawer Component Test Suite
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { BrandHeader } from '../../src/components/brand/BrandHeader.tsx';
import { PowerQueryDrawer } from '../../src/components/analytics/PowerQueryDrawer.tsx';
import { useSieveStore } from '../../src/state/useSieveStore.ts';

test('BrandHeader Power Query trigger -> renders SQL badge and invokes onOpenPowerQuery on click', () => {
  cleanup();
  let opened = false;
  render(<BrandHeader onOpenPowerQuery={() => { opened = true; }} />);
  const btn = screen.getByTestId('header-power-query-btn');
  assert.ok(btn.textContent?.includes('Power Query') && btn.textContent?.includes('SQL'), 'Button must display Power Query and SQL badge');
  fireEvent.click(btn);
  assert.equal(opened, true, 'Clicking trigger must invoke onOpenPowerQuery');
});

test('PowerQueryDrawer visibility prop -> remains unmounted when closed and renders DuckDB badges when open', () => {
  cleanup();
  useSieveStore.setState({ isPowerQueryOpen: false });
  const { rerender } = render(<PowerQueryDrawer isOpen={false} />);
  assert.equal(screen.queryByTestId('power-query-drawer'), null, 'Closed drawer must not render in DOM');

  rerender(<PowerQueryDrawer isOpen={true} />);
  const drawer = screen.getByTestId('power-query-drawer');
  for (const text of ['Power Query', 'DuckDB-Wasm', 'Zero Server Compute', 'search_terms']) {
    assert.ok(drawer.textContent?.includes(text), `Open drawer must display "${text}"`);
  }
  assert.ok(screen.getByTestId('power-query-sql-input'), 'SQL textarea must mount when open');
});

for (const tc of [
  { button: /Zero-Conv Waste/i, expectedSql: 'WHERE conversions = 0' },
  { button: /Campaign Rollup/i, expectedSql: 'GROUP BY campaign' },
]) {
  test(`PowerQueryDrawer preset ${tc.button} -> populates SQL textarea with expected clause`, () => {
    cleanup();
    render(<PowerQueryDrawer isOpen={true} />);
    const textarea = screen.getByTestId('power-query-sql-input') as HTMLTextAreaElement;
    fireEvent.click(screen.getByRole('button', { name: tc.button }));
    assert.ok(textarea.value.includes(tc.expectedSql), `Preset must populate "${tc.expectedSql}"`);
  });
}

test('PowerQueryDrawer Run Query button -> renders query result rows and execution telemetry', async () => {
  cleanup();
  const mockWorkerPool = {
    executeSQL: async () => ({
      columns: ['query', 'clicks', 'cost'],
      rows: [{ query: 'cheap shoes', clicks: 12, cost: 15.5 }, { query: 'trail boots', clicks: 45, cost: 60.0 }],
      rowCount: 2, executionTimeMs: 1.45,
    }),
  } as never;

  render(<PowerQueryDrawer isOpen={true} workerPool={mockWorkerPool} />);
  fireEvent.click(screen.getByTestId('power-query-run-btn'));
  await new Promise((r) => setTimeout(r, 20));

  const table = screen.getByTestId('power-query-table');
  assert.ok(table.textContent?.includes('cheap shoes') && table.textContent?.includes('trail boots'), 'Results table must render returned query rows');
  assert.ok(screen.getByTestId('power-query-drawer').textContent?.includes('1.45 ms'), 'Drawer must display execution time telemetry');
});

test('PowerQueryDrawer SQL error -> displays categorized alert banner without crashing', async () => {
  cleanup();
  const mockWorkerPool = {
    executeSQL: async () => { throw new Error('Catalog Error: Table with name unknown_table does not exist'); },
  } as never;

  render(<PowerQueryDrawer isOpen={true} workerPool={mockWorkerPool} />);
  fireEvent.click(screen.getByTestId('power-query-run-btn'));
  await new Promise((r) => setTimeout(r, 20));

  assert.ok(screen.getByTestId('power-query-error').textContent?.includes('Catalog Error'), 'Error banner must display Catalog Error');
});

test('PowerQueryDrawer Escape key -> invokes onClose callback', () => {
  cleanup();
  let closed = false;
  render(<PowerQueryDrawer isOpen={true} onClose={() => { closed = true; }} />);
  fireEvent.keyDown(window, { key: 'Escape' });
  assert.equal(closed, true, 'Pressing Escape must invoke onClose');
});
