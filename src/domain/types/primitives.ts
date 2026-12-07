/**
 * SIEVE Domain Core: Primitive Branded Types, Micro-Units & Lifecycle State Machine
 *
 * Provides nominal branding to enforce type safety across domain primitives,
 * eliminates IEEE-754 precision drift via integer micro-units (`CurrencyMicros`),
 * and models Ingestion & Engine execution as a 7-state discriminated union.
 */

declare const __currencyMicrosBrand: unique symbol;
declare const __clickCountBrand: unique symbol;
declare const __impressionCountBrand: unique symbol;
declare const __queryStringBrand: unique symbol;
declare const __campaignIdBrand: unique symbol;
declare const __adGroupIdBrand: unique symbol;
declare const __tokenStringBrand: unique symbol;
declare const __conversionCountBrand: unique symbol;
declare const __sessionIdBrand: unique symbol;
declare const __genericBrand: unique symbol;

/** Integer currency value in micro-units (1,000,000 micros = 1.00 currency unit; i64/u64 in Rust, bigint in TS). */
export type CurrencyMicros = bigint & { readonly __brand: typeof __currencyMicrosBrand };
/** Discrete count of search ad clicks. */
export type ClickCount = number & { readonly __brand: typeof __clickCountBrand };
/** Discrete count of ad impressions. */
export type ImpressionCount = number & { readonly __brand: typeof __impressionCountBrand };
/** Search query string (raw or normalized). */
export type QueryString = string & { readonly __brand: typeof __queryStringBrand };
/** Advertising campaign identifier. */
export type CampaignId = string & { readonly __brand: typeof __campaignIdBrand };
/** Advertising ad group identifier. */
export type AdGroupId = string & { readonly __brand: typeof __adGroupIdBrand };
/** Individual parsed token or n-gram component. */
export type TokenString = string & { readonly __brand: typeof __tokenStringBrand };
/** Attributed conversion count, supporting fractional attribution. */
export type ConversionCount = number & { readonly __brand: typeof __conversionCountBrand };
/** Deterministic ingestion/worker session identifier for chunk pinning. */
export type SessionId = string & { readonly __brand: typeof __sessionIdBrand };

/** Generic nominal branded type helper. */
export type Branded<TValue, TTag extends string> = TValue & {
  readonly [__genericBrand]: TTag;
};

/** Fixed scale constant type representing 1,000,000 micro-units per base unit. */
export type MicroScale = 1_000_000n;

/**
 * Exhaustive 7-state Ingestion & Engine lifecycle discriminator.
 * Competing boolean flags are banned; transitions follow a deterministic directed graph.
 */
export type IngestionLifecycleStatus =
  | 'IDLE'
  | 'VALIDATING'
  | 'STREAMING_CHUNKS'
  | 'AGGREGATING_WASM'
  | 'REGISTERING_DUCKDB'
  | 'SUCCESS'
  | 'FAILURE';

/**
 * Sealed discriminated union representing Ingestion & Engine execution state.
 */
export type IngestionLifecycleState =
  | { readonly status: 'IDLE' }
  | {
      readonly status: 'VALIDATING';
      readonly sessionId: SessionId;
      readonly fileNames: readonly string[];
      readonly totalBytes: number;
    }
  | {
      readonly status: 'STREAMING_CHUNKS';
      readonly sessionId: SessionId;
      readonly chunksDispatched: number;
      readonly totalChunks: number;
      readonly bytesProcessed: number;
      readonly totalBytes: number;
      readonly rawRowsEvaluated: number;
    }
  | {
      readonly status: 'AGGREGATING_WASM';
      readonly sessionId: SessionId;
      readonly rawRowsEvaluated: number;
      readonly uniqueQueriesAggregated: number;
    }
  | {
      readonly status: 'REGISTERING_DUCKDB';
      readonly sessionId: SessionId;
      readonly rawRowsEvaluated: number;
      readonly uniqueQueriesAggregated: number;
    }
  | {
      readonly status: 'SUCCESS';
      readonly sessionId: SessionId;
      readonly rawRowsEvaluated: number;
      readonly uniqueQueriesAggregated: number;
      readonly completedAtMs: number;
    }
  | {
      readonly status: 'FAILURE';
      readonly sessionId?: SessionId;
      readonly failedAtStatus: Exclude<IngestionLifecycleStatus, 'IDLE' | 'SUCCESS' | 'FAILURE'>;
      readonly code: string;
      readonly message: string;
      readonly recoverable: boolean;
    };

/**
 * Safely converts numerical values, currency strings, or BigInt amounts into micro-unit `CurrencyMicros`.
 * Eliminates IEEE-754 drift and RangeError by rounding scaled floats before casting to BigInt.
 */
export function toCurrencyMicros(val: number | string | bigint | null | undefined): CurrencyMicros {
  if (val === null || val === undefined) return 0n as CurrencyMicros;
  if (typeof val === 'bigint') return val as CurrencyMicros;
  if (typeof val === 'number') {
    if (!Number.isFinite(val) || Number.isNaN(val) || val === 0) return 0n as CurrencyMicros;
    return BigInt(Math.round(val * 1_000_000)) as CurrencyMicros;
  }
  const rawStr = String(val).trim();
  if (!rawStr || rawStr === '--' || rawStr === '-') return 0n as CurrencyMicros;

  const isNegative = rawStr.includes('-') || (rawStr.includes('(') && rawStr.includes(')'));
  const cleanString = rawStr.replace(/[$€£¥₹,"'()\s-]/g, '');
  if (!cleanString) return 0n as CurrencyMicros;

  const parsed = parseFloat(cleanString);
  if (!Number.isFinite(parsed) || Number.isNaN(parsed) || parsed === 0) return 0n as CurrencyMicros;

  const micros = BigInt(Math.round(parsed * 1_000_000));
  return (isNegative && micros > 0n ? -micros : micros) as CurrencyMicros;
}

/** Converts `CurrencyMicros` back to standard floating-point units for display formatting. */
export function fromCurrencyMicros(micros: CurrencyMicros): number {
  return Number(micros) / 1_000_000;
}

export type ToMicrosFn = (amount: number) => CurrencyMicros;
export type FromMicrosFn = (micros: CurrencyMicros) => number;
export type SerializeMicrosFn = (micros: CurrencyMicros) => string;
export type DeserializeMicrosFn = (input: string | number | bigint) => CurrencyMicros;

/** Extracts the underlying primitive type from a branded nominal type. */
export type ExtractPrimitive<T> = T extends number & { readonly __brand: unknown }
  ? number
  : T extends string & { readonly __brand: unknown }
    ? string
    : T extends bigint & { readonly __brand: unknown }
      ? bigint
      : T;
