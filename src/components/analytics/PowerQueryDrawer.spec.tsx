/**
 * PowerQueryDrawer Component Specification Test Suite
 * Line ceiling: <= 150 lines.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import { PowerQueryDrawer } from './PowerQueryDrawer.tsx';
import { useSieveStore } from '../../state/useSieveStore.ts';

function resetTestStore() {
  cleanup();
  useSieveStore.getState().reset();
  useSieveStore.setState({
    isPowerQueryOpen: false, powerQuerySql: 'SELECT query, spend_micros FROM search_terms LIMIT 10;',
    sqlQueryResult: null, isQueryRunning: false, sqlQueryError: null, keywords: [], records: [],
  });
}

const SCHEMA_TAB_CASES: ReadonlyArray<{ tab: string; expectedTokens: string[] }> = [
  { tab: 'search_terms', expectedTokens: ['query', 'campaign', 'adgroup', 'match_type', 'impressions', 'clicks', 'spend_micros', 'conversions', 'revenue_micros', 'cpc_micros', 'is_safe'] },
  { tab: 'token_matrix', expectedTokens: ['token', 'gram_degree'] },
  { tab: 'safe_list', expectedTokens: ['term', 'created_at'] },
];

test('PowerQueryDrawer schema inspector -> renders 11 search_terms columns and switches virtual table tabs', () => {
  resetTestStore();
  render(<PowerQueryDrawer isOpen={true} />);
  const viewer = screen.getByTestId('schema-viewer');
  for (const tc of SCHEMA_TAB_CASES) {
    if (tc.tab !== 'search_terms') fireEvent.click(screen.getByTestId(`schema-tab-${tc.tab}`));
    for (const tok of tc.expectedTokens) {
      assert.ok(viewer.textContent?.includes(tok), `Table ${tc.tab} must expose column ${tok}`);
    }
  }
});

test('PowerQueryDrawer diagnostic presets -> populate SQL textarea with parameterized micro-unit expressions', () => {
  resetTestStore();
  render(<PowerQueryDrawer isOpen={true} />);
  const textarea = screen.getByTestId('power-query-sql-input') as HTMLTextAreaElement;
  const presets = [
    { button: /Zero-Conv Waste/i, tokens: ['WHERE conversions = 0', 'spend_micros', 'cpc_micros'] },
    { button: /High CPC Outliers/i, tokens: ['cpc_micros', 'spend_micros', 'cpa_micros'] },
  ];
  for (const p of presets) {
    fireEvent.click(screen.getByRole('button', { name: p.button }));
    for (const tok of p.tokens) {
      assert.ok(textarea.value.includes(tok), `Preset ${p.button} must populate ${tok}`);
    }
  }
});

test('PowerQueryDrawer EXPLAIN action -> renders execution plan tree inspector', async () => {
  resetTestStore();
  const mockPlan = 'PROJECTION -> FILTER -> SEQ_SCAN(search_terms)';
  render(<PowerQueryDrawer isOpen={true} onExplainQuery={async () => ({ plan: mockPlan, operators: ['PROJECTION', 'FILTER', 'SEQ_SCAN'] })} />);
  fireEvent.click(screen.getByTestId('power-query-explain-btn'));
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(screen.getByTestId('explain-plan-tree').textContent?.includes(mockPlan), 'EXPLAIN inspector must display plan operators');
});

test('PowerQueryDrawer Stage Results button -> dispatches SQL rows as negative candidates into store', () => {
  resetTestStore();
  useSieveStore.setState({
    sqlQueryResult: {
      columns: ['query', 'clicks', 'spend_micros', 'conversions'],
      rows: [{ query: 'cheap shoes', clicks: 12, spend_micros: 25_000_000n, conversions: 0 }, { query: 'free trial online', clicks: 8, spend_micros: 16_000_000n, conversions: 0 }],
      rowCount: 2, executionTimeMs: 1.2, query: 'SELECT query, clicks, spend_micros, conversions FROM search_terms;',
    },
  });
  render(<PowerQueryDrawer isOpen={true} />);
  fireEvent.click(screen.getByTestId('stage-negatives-btn'));
  const staged = useSieveStore.getState().keywords;
  assert.deepEqual(staged.map((s) => s.keyword), ['cheap shoes', 'free trial online'], 'Store keywords must receive staged SQL query rows');
});

const COOPER_QUERY_STATES: ReadonlyArray<{
  label: string;
  patch: Partial<ReturnType<typeof useSieveStore.getState>>;
  testId: string;
  expectedText?: string;
}> = [
  { label: 'Blank', patch: { isQueryRunning: false, sqlQueryResult: null, sqlQueryError: null }, testId: 'power-query-blank' },
  { label: 'Loading', patch: { isQueryRunning: true }, testId: 'power-query-loading' },
  { label: 'Ideal', patch: { isQueryRunning: false, sqlQueryResult: { columns: ['query', 'clicks'], rows: [{ query: 'test query', clicks: 4 }], rowCount: 1, executionTimeMs: 0.8, query: 'SELECT 1;' } }, testId: 'power-query-table', expectedText: 'test query' },
  { label: 'Partial', patch: { isQueryRunning: false, sqlQueryResult: { columns: ['query', 'clicks'], rows: [], rowCount: 0, executionTimeMs: 0.5, query: 'SELECT 1 WHERE false;' } }, testId: 'power-query-partial' },
  { label: 'Error', patch: { isQueryRunning: false, sqlQueryResult: null, sqlQueryError: 'Parser Error: syntax error at or near SELECTT' }, testId: 'power-query-error', expectedText: 'syntax error' },
];

for (const tc of COOPER_QUERY_STATES) {
  test(`PowerQueryDrawer in ${tc.label} state -> renders deterministic state view`, () => {
    resetTestStore();
    useSieveStore.setState(tc.patch);
    render(<PowerQueryDrawer isOpen={true} />);
    const el = screen.getByTestId(tc.testId);
    assert.ok(el, `${tc.label} state must render [data-testid="${tc.testId}"]`);
    if (tc.expectedText) assert.ok(el.textContent?.includes(tc.expectedText), `${tc.label} state must display "${tc.expectedText}"`);
  });
}

test('PowerQueryDrawer open/close cycle -> persists active tab, SQL text, and query history', async () => {
  resetTestStore();
  const mockExecute = async () => ({ columns: ['query'], rows: [{ query: 'persisted row' }], rowCount: 1, executionTimeMs: 1.0 });
  const { rerender } = render(<PowerQueryDrawer isOpen={true} onExecuteQuery={mockExecute} />);

  fireEvent.click(screen.getByTestId('schema-tab-token_matrix'));
  act(() => { useSieveStore.getState().setPowerQuerySql('SELECT token FROM token_matrix LIMIT 5;'); });
  rerender(<PowerQueryDrawer isOpen={true} onExecuteQuery={mockExecute} />);
  fireEvent.click(screen.getByTestId('power-query-run-btn'));
  await new Promise((r) => setTimeout(r, 10));

  rerender(<PowerQueryDrawer isOpen={false} onExecuteQuery={mockExecute} />);
  assert.equal(screen.queryByTestId('power-query-drawer'), null, 'Closed drawer must unmount');

  rerender(<PowerQueryDrawer isOpen={true} onExecuteQuery={mockExecute} />);
  assert.ok(screen.getByTestId('schema-viewer').textContent?.includes('token'), 'Selected schema tab must persist across reopen');
  assert.equal((screen.getByTestId('power-query-sql-input') as HTMLTextAreaElement).value, 'SELECT token FROM token_matrix LIMIT 5;', 'SQL query text must persist across reopen');
  assert.ok(screen.getByTestId('power-query-history-select'), 'Query history selector must persist across reopen');
});
