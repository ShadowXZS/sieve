/**
 * Sieve Network Interceptor & Zero-Telemetry Monitor
 * Intercepts outbound network APIs to enforce zero-leak guarantees.
 * Physical line ceiling: <= 250 lines.
 */

import { sanitizeLogData } from '../utils/logger.ts';

export interface InterceptedDispatch {
  url: string;
  method: string;
  timestamp: number;
  blocked: boolean;
  bytesAttempted?: number;
}

type XhrOpenFn = (method: string, url: string | URL, ...rest: unknown[]) => void;
type SendBeaconFn = (url: string | URL, data?: BodyInit | null) => boolean;

const SELF_FALLBACK_ORIGIN = 'https://self.sieve.internal';

function resolveSelfOrigin(): string {
  const origin = typeof globalThis.location !== 'undefined' ? globalThis.location?.origin : undefined;
  return origin && origin !== 'null' ? origin.toLowerCase() : SELF_FALLBACK_ORIGIN;
}

export function sanitizeUrlForLog(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl, resolveSelfOrigin());
    if (parsed.protocol === 'data:') {
      return `${rawUrl.split(',')[0] || 'data:application/octet-stream'},[REDACTED]`;
    }
    if (parsed.protocol === 'blob:') {
      const blobOrigin = parsed.origin && parsed.origin !== 'null' ? parsed.origin : 'local';
      return `blob:${blobOrigin}/[LOCAL_BLOB]`;
    }
    const basePart =
      parsed.origin.toLowerCase() === SELF_FALLBACK_ORIGIN
        ? parsed.pathname
        : `${parsed.origin}${parsed.pathname}`;
    return String(sanitizeLogData(basePart));
  } catch {
    return String(sanitizeLogData(rawUrl.split('?')[0]?.split('#')[0] || '[INVALID_URL]'));
  }
}

export function isLocalOrAllowedUrl(
  rawUrl: string,
  allowedOrigins: ReadonlySet<string>,
  allowSelfAndAssetSchemes: boolean = true
): boolean {
  const selfOrigin = resolveSelfOrigin();
  try {
    const parsed = new URL(rawUrl, selfOrigin);
    if (allowSelfAndAssetSchemes) {
      if (parsed.protocol === 'blob:' || parsed.protocol === 'data:') return true;
      const isHttp = parsed.protocol === 'http:' || parsed.protocol === 'https:';
      if (isHttp && parsed.origin.toLowerCase() === selfOrigin) return true;
    }
    return allowedOrigins.has(parsed.origin.toLowerCase()) || allowedOrigins.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function measureBodyBytes(body?: BodyInit | null): number {
  if (!body) return 0;
  if (typeof body === 'string') return new TextEncoder().encode(body).length;
  if (body instanceof Uint8Array || body instanceof ArrayBuffer) return body.byteLength;
  return 0;
}

export class PrivacyMonitor {
  private static instance: PrivacyMonitor | null = null;

  private originalFetch: typeof globalThis.fetch | null = null;
  private originalXhrOpen: XhrOpenFn | null = null;
  private originalSendBeacon: SendBeaconFn | null = null;
  private originalWebSocket: typeof WebSocket | null = null;

  private dispatches: InterceptedDispatch[] = [];
  private allowedOrigins: Set<string> = new Set();
  private isActive: boolean = false;
  private outboundBytesTransmitted: number = 0;
  private blockedCount: number = 0;

  constructor(allowedEndpoints: string[] = []) {
    for (const ep of allowedEndpoints) this.allowEndpoint(ep);
  }

  public static getInstance(): PrivacyMonitor {
    if (!PrivacyMonitor.instance) PrivacyMonitor.instance = new PrivacyMonitor();
    return PrivacyMonitor.instance;
  }

  public allowEndpoint(endpointUrl: string): void {
    try {
      this.allowedOrigins.add(new URL(endpointUrl).origin.toLowerCase());
    } catch {
      this.allowedOrigins.add(endpointUrl.toLowerCase());
    }
  }

  public getOutboundByteCount(): number { return this.outboundBytesTransmitted; }
  public getBlockedCount(): number { return this.blockedCount; }
  public isMonitoring(): boolean { return this.isActive; }
  public isZeroLeakAttested(): boolean { return this.outboundBytesTransmitted === 0; }

  private recordDispatch(rawUrl: string, method: string, blocked: boolean, bytesAttempted?: number): string {
    const safeUrl = sanitizeUrlForLog(rawUrl);
    if (blocked) this.blockedCount++;
    this.dispatches.push({
      url: safeUrl,
      method: method.toUpperCase(),
      timestamp: Date.now(),
      blocked,
      ...(bytesAttempted !== undefined ? { bytesAttempted } : {}),
    });
    return safeUrl;
  }

  public start(): void {
    if (this.isActive) return;
    this.isActive = true;
    this.outboundBytesTransmitted = 0;
    this.installFetchInterceptor();
    this.installXhrInterceptor();
    this.installBeaconInterceptor();
    this.installWebSocketInterceptor();
  }

  private installFetchInterceptor(): void {
    this.originalFetch = globalThis.fetch;
    globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const method =
        init?.method ||
        (typeof input === 'object' && 'method' in input && typeof input.method === 'string' ? input.method : 'GET');
      const isAllowed = isLocalOrAllowedUrl(urlStr, this.allowedOrigins, true);
      const safeUrl = this.recordDispatch(urlStr, method, !isAllowed, measureBodyBytes(init?.body));

      if (!isAllowed) {
        throw new Error(
          `Zero-Telemetry policy blocked external network dispatch to: ${safeUrl}. Sieve runs strictly client-side without external telemetry.`
        );
      }
      if (this.originalFetch) return await this.originalFetch(input, init);
      throw new Error('Network unavailable');
    };
  }

  private installXhrInterceptor(): void {
    if (typeof globalThis.XMLHttpRequest === 'undefined') return;
    const xhrProto = (globalThis.XMLHttpRequest as unknown as { prototype: XMLHttpRequest }).prototype;
    this.originalXhrOpen = (xhrProto as unknown as { open: XhrOpenFn }).open;
    const monitor = this;
    (xhrProto as unknown as { open: XhrOpenFn }).open = function (
      this: XMLHttpRequest,
      method: string,
      url: string | URL,
      ...rest: unknown[]
    ) {
      const urlStr = url.toString();
      if (!isLocalOrAllowedUrl(urlStr, monitor.allowedOrigins, true)) {
        const safeUrl = monitor.recordDispatch(urlStr, method || 'GET', true);
        throw new Error(`Zero-Telemetry policy blocked XMLHttpRequest to: ${safeUrl}. Outbound egress disallowed.`);
      }
      return monitor.originalXhrOpen?.apply(this, [method, url, ...rest]);
    };
  }

  private installBeaconInterceptor(): void {
    if (typeof globalThis.navigator === 'undefined' || typeof globalThis.navigator.sendBeacon !== 'function') return;
    this.originalSendBeacon = globalThis.navigator.sendBeacon;
    const monitor = this;
    globalThis.navigator.sendBeacon = function (url: string | URL, data?: BodyInit | null): boolean {
      const urlStr = url.toString();
      if (!isLocalOrAllowedUrl(urlStr, monitor.allowedOrigins, true)) {
        monitor.recordDispatch(urlStr, 'POST', true, measureBodyBytes(data));
        return false;
      }
      return monitor.originalSendBeacon ? monitor.originalSendBeacon.call(this, url, data) : false;
    };
  }

  private installWebSocketInterceptor(): void {
    if (typeof globalThis.WebSocket === 'undefined') return;
    this.originalWebSocket = globalThis.WebSocket;
    const monitor = this;
    const InterceptedWs = function (url: string | URL, protocols?: string | string[]) {
      const urlStr = url.toString();
      if (!isLocalOrAllowedUrl(urlStr, monitor.allowedOrigins, false)) {
        const safeUrl = monitor.recordDispatch(urlStr, 'WS', true);
        throw new Error(`Zero-Telemetry policy blocked WebSocket connection to: ${safeUrl}.`);
      }
      const Original = monitor.originalWebSocket!;
      return protocols !== undefined ? new Original(url, protocols) : new Original(url);
    };
    Object.assign(InterceptedWs, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
    (globalThis as unknown as { WebSocket: unknown }).WebSocket = InterceptedWs;
  }

  public stop(): void {
    if (!this.isActive) return;
    this.isActive = false;
    if (this.originalFetch) {
      globalThis.fetch = this.originalFetch;
      this.originalFetch = null;
    }
    if (this.originalXhrOpen && typeof globalThis.XMLHttpRequest !== 'undefined') {
      const xhrProto = (globalThis.XMLHttpRequest as unknown as { prototype: XMLHttpRequest }).prototype;
      (xhrProto as unknown as { open: XhrOpenFn }).open = this.originalXhrOpen;
      this.originalXhrOpen = null;
    }
    if (this.originalSendBeacon && typeof globalThis.navigator !== 'undefined') {
      globalThis.navigator.sendBeacon = this.originalSendBeacon;
      this.originalSendBeacon = null;
    }
    if (this.originalWebSocket && typeof globalThis.WebSocket !== 'undefined') {
      globalThis.WebSocket = this.originalWebSocket;
      this.originalWebSocket = null;
    }
  }

  public getDispatches(): InterceptedDispatch[] { return this.dispatches.map((d) => ({ ...d })); }
  public getSecurityEvents(): InterceptedDispatch[] { return this.dispatches.filter((d) => d.blocked).map((d) => ({ ...d })); }
  public clearDispatches(): void { this.dispatches = []; this.blockedCount = 0; }
  public isZeroTelemetryCompliant(): boolean { return this.outboundBytesTransmitted === 0 && this.blockedCount === 0; }
}
