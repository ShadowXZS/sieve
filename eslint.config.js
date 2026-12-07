import tseslint from 'typescript-eslint';

const DOMAIN_FORBIDDEN_PATHS = [
  { name: 'react', message: 'Architectural Boundary Violation: Domain Core must never import React.' },
  { name: 'react-dom', message: 'Architectural Boundary Violation: Domain Core must never import React DOM.' },
  { name: 'react-dom/client', message: 'Architectural Boundary Violation: Domain Core must never import React DOM.' },
  { name: 'react/jsx-runtime', message: 'Architectural Boundary Violation: Domain Core must never import React JSX runtime.' },
  { name: 'zustand', message: 'Architectural Boundary Violation: Domain Core must never import Zustand.' },
  { name: 'dexie', message: 'Architectural Boundary Violation: Domain Core must never import Dexie.' },
  { name: 'apache-arrow', message: 'Architectural Boundary Violation: Domain Core must never import Apache Arrow.' },
  { name: 'window', message: 'Architectural Boundary Violation: Domain Core cannot import window.' },
  { name: 'document', message: 'Architectural Boundary Violation: Domain Core cannot import document.' },
];

const DOMAIN_FORBIDDEN_PATTERNS = [
  {
    group: [
      'react',
      'react/**',
      'react-dom',
      'react-dom/**',
      'zustand',
      'zustand/**',
      'dexie',
      'dexie/**',
      '@duckdb/*',
      '@duckdb/**',
      'apache-arrow',
      'apache-arrow/**',
      '@react-pdf/*',
      '@react-pdf/**',
      '@tanstack/*',
      '@tanstack/**',
      'lucide-react',
      'lucide-react/**',
      '**/components',
      '**/components/**',
      '**/workers',
      '**/workers/**',
      '**/analytics',
      '**/analytics/**',
      '**/storage',
      '**/storage/**',
      '**/state',
      '**/state/**',
      '**/sync',
      '**/sync/**',
      '**/reports',
      '**/reports/**',
      '**/adapters',
      '**/adapters/**',
      'src/components/**',
      'src/workers/**',
      'src/analytics/**',
      'node:fs',
      'node:fs/**',
      'node:http',
      'node:https',
      'node:net',
      'node:child_process',
    ],
    message:
      'Architectural Boundary Violation: Domain Core cannot import UI frameworks, DOM/I/O drivers, workers, analytics, or presentation layers.',
  },
];

const DOM_GLOBAL_SYNTAX = ['window', 'document', 'indexedDB', 'localStorage', 'sessionStorage'].map((name) => ({
  selector: `Identifier[name="${name}"]`,
  message: `Architectural Boundary Violation: Pure domain modules cannot access browser/DOM global "${name}".`,
}));

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/target/**',
      '**/crates/**',
      '**/Public/**',
      '**/.antigravity/**',
      'scratch/**',
      'tests/**',
      'vite.config.ts',
      'scripts/**',
    ],
  },
  {
    linterOptions: {
      reportUnusedDisableDirectives: 'off',
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        ecmaVersion: 'latest',
        sourceType: 'module',
        ecmaFeatures: {
          jsx: true,
        },
      },
    },
    rules: {
      // Hard constraint: Maximum 250 lines of code per file (excluding blanks and comments)
      'max-lines': [
        'error',
        {
          max: 250,
          skipBlankLines: true,
          skipComments: true,
        },
      ],
    },
  },
  // Legacy debt baseline: Existing monolithic files prior to auditor guardrail adoption
  // Strictly frozen; no new files may be added to this allowlist
  {
    files: [
      'src/sieve.ts',
      'src/workers/pool.ts',
      'src/workers/protocol.ts',
      'src/workers/sieve.worker.ts',
      'src/utils/csvParser.ts',
      'src/utils/executiveAnalytics.ts',
      'src/state/useSieveStore.ts',
      'src/crypto/pii_scrubber.ts',
      'src/crypto/privacy_monitor.ts',
      'src/components/reports/ReportConfigModal.tsx',
      'src/components/privacy/PrivacyBadgeModal.tsx',
      'src/components/export/ExportDefModal.tsx',
      'src/components/dashboard/AnalyticalDrawer.tsx',
      'src/components/analytics/PowerQueryDrawer.tsx',
    ],
    rules: {
      'max-lines': 'off',
    },
  },
  // Boundary Rule 1: Domain types & ports cannot import UI frameworks, state/I/O drivers, workers, analytics, or components
  {
    files: ['src/domain/types/**/*.{ts,tsx}', 'src/domain/ports/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: DOMAIN_FORBIDDEN_PATHS,
          patterns: DOMAIN_FORBIDDEN_PATTERNS,
        },
      ],
      'no-restricted-syntax': ['error', ...DOM_GLOBAL_SYNTAX],
    },
  },
  // Boundary Rule 1b: Pure domain engines cannot import UI frameworks, DOM globals, or I/O drivers
  {
    files: ['src/domain/engines/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: DOMAIN_FORBIDDEN_PATHS,
          patterns: DOMAIN_FORBIDDEN_PATTERNS,
        },
      ],
      'no-restricted-syntax': ['error', ...DOM_GLOBAL_SYNTAX],
    },
  },
  // Boundary Rule 2: src/workers/ cannot import window, document, or React modules
  {
    files: ['src/workers/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            { name: 'react', message: 'Architectural Boundary Violation: Workers cannot import React modules.' },
            { name: 'react-dom', message: 'Architectural Boundary Violation: Workers cannot import React DOM.' },
            { name: 'react-dom/client', message: 'Architectural Boundary Violation: Workers cannot import React DOM.' },
            { name: 'window', message: 'Architectural Boundary Violation: Workers cannot import window.' },
            { name: 'document', message: 'Architectural Boundary Violation: Workers cannot import document.' },
          ],
          patterns: [
            {
              group: ['react', 'react/*', '**/components/**', '**/components/*', '../components/**', '../components/*'],
              message: 'Architectural Boundary Violation: Workers cannot import React modules or UI components.',
            },
          ],
        },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: 'Identifier[name="window"]:not(UnaryExpression[operator="typeof"] > Identifier)',
          message: 'Architectural Boundary Violation: Web Workers execute off the main thread and cannot access DOM "window".',
        },
        {
          selector: 'Identifier[name="document"]:not(UnaryExpression[operator="typeof"] > Identifier)',
          message: 'Architectural Boundary Violation: Web Workers execute off the main thread and cannot access DOM "document".',
        },
      ],
    },
  },
  // Boundary Rule 3: Domain/utility layer cannot import presentation components or UI frameworks
  {
    files: ['src/utils/**/*.{ts,tsx}', 'src/formatters/**/*.{ts,tsx}', 'src/presets/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            { name: 'react', message: 'Architectural Boundary Violation: Domain logic cannot import React.' },
            { name: 'react-dom', message: 'Architectural Boundary Violation: Domain logic cannot import React DOM.' },
          ],
          patterns: [
            {
              group: ['**/components/**', '../components/**', '../../components/**'],
              message: 'Architectural Boundary Violation: Domain logic cannot depend on Presentation components.',
            },
          ],
        },
      ],
    },
  }
);
