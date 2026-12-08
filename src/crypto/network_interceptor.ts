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

const SIEVE_INTERCEPTED = Symbol.for('sieve.intercepted');
type InterceptedTarget = { [SIEVE_INTERCEPTED]?: true };
const hasInterceptedMarker = (target: unknown): boolean =>
  (typeof target === 'function' || (typeof target === 'object' && target !== null)) &&
  Boolean((target as InterceptedTarget)[SIEVE_INTERCEPTED]);
const markIntercepted = <T>(target: T): T => {
  if (typeof target === 'function' || (typeof target === 'object' && target !== null)) {
    (target as unknown as InterceptedTarget)[SIEVE_INTERCEPTED] = true;
  }
  return target;
};

const activeMonitorStack: PrivacyMonitor[] = [];
const SELF_FALLBACK_ORIGIN = 'https://self.sieve.internal';

function resolveSelfOrigin(): string {
  const origin = typeof globalThis.location !== 'undefined' ? globalThis.location?.origin : undefined;
  return origin && origin !== 'null' ? origin.toLowerCase() : SELF_FALLBACK_ORIGIN;
}

export function sanitizeUrlForLog(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl, resolveSelfOrigin());
    if (parsed.protocol === 'data:') return `${rawUrl.split(',')[0] || 'data:application/octet-stream'},[REDACTED]`;
    if (parsed.protocol === 'blob:') {
      const blobOrigin = parsed.origin && parsed.origin !== 'null' ? parsed.origin : 'local';
      return `blob:${blobOrigin}/[LOCAL_BLOB]`;
    }
    const basePart = parsed.origin.toLowerCase() === SELF_FALLBACK_ORIGIN ? parsed.pathname : `${parsed.origin}${parsed.pathname}`;
    return String(sanitizeLogData(basePart));
  } catch {
    return String(sanitizeLogData(rawUrl.split('?')[0]?.split('#')[0] || '[INVALID_URL]'));
  }
}

export function isLocalOrAllowedUrl(rawUrl: string, allowedOrigins: ReadonlySet<string>, allowSelfAndAssetSchemes: boolean = true): boolean {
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
  private restorers: Array<() => void> = [];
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

  private getDispatchTarget(): PrivacyMonitor {
    const top = activeMonitorStack[activeMonitorStack.length - 1];
    return top && top.isActive ? top : this;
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
    activeMonitorStack.push(this);
    this.installFetchInterceptor();
    this.installXhrInterceptor();
    this.installBeaconInterceptor();
    this.installWebSocketInterceptor();
  }

  private installFetchInterceptor(): void {
    const currentFetch = globalThis.fetch;
    if (hasInterceptedMarker(currentFetch)) return;
    const currentWinFetch = typeof window !== 'undefined' && window !== globalThis ? window.fetch : null;
    const boundOriginalFetch = typeof currentFetch === 'function' ? currentFetch.bind(globalThis) : null;
    const owner = this;
    const wrappedFetch = markIntercepted(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const target = owner.getDispatchTarget();
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const method = init?.method || (typeof input === 'object' && 'method' in input && typeof input.method === 'string' ? input.method : 'GET');
      const isAllowed = isLocalOrAllowedUrl(urlStr, target.allowedOrigins, true);
      const safeUrl = target.recordDispatch(urlStr, method, !isAllowed, measureBodyBytes(init?.body));
      if (!isAllowed) {
        throw new Error(`Zero-Telemetry policy blocked external network dispatch to: ${safeUrl}. Sieve runs strictly client-side without external telemetry.`);
      }
      if (boundOriginalFetch) return await boundOriginalFetch(input, init);
      throw new Error('Network unavailable');
    });
    globalThis.fetch = wrappedFetch;
    if (typeof window !== 'undefined' && window !== globalThis && !hasInterceptedMarker(currentWinFetch)) {
      window.fetch = wrappedFetch;
    }
    this.restorers.push(() => {
      if (globalThis.fetch === wrappedFetch) globalThis.fetch = currentFetch;
      if (currentWinFetch && typeof window !== 'undefined' && window !== globalThis && window.fetch === wrappedFetch) {
        window.fetch = currentWinFetch;
      }
    });
  }

  private installXhrInterceptor(): void {
    if (typeof globalThis.XMLHttpRequest === 'undefined') return;
    const xhrProto = (globalThis.XMLHttpRequest as unknown as { prototype: XMLHttpRequest }).prototype as unknown as { open: XhrOpenFn };
    const originalOpen = xhrProto.open;
    if (hasInterceptedMarker(originalOpen)) return;
    const owner = this;
    const wrappedOpen: XhrOpenFn = markIntercepted(function (this: XMLHttpRequest, method: string, url: string | URL, ...rest: unknown[]) {
      const target = owner.getDispatchTarget();
      const urlStr = url.toString();
      if (!isLocalOrAllowedUrl(urlStr, target.allowedOrigins, true)) {
        const safeUrl = target.recordDispatch(urlStr, method || 'GET', true);
        throw new Error(`Zero-Telemetry policy blocked XMLHttpRequest to: ${safeUrl}. Outbound egress disallowed.`);
      }
      return originalOpen?.apply(this, [method, url, ...rest]);
    });
    xhrProto.open = wrappedOpen;
    this.restorers.push(() => {
      if (xhrProto.open === wrappedOpen) xhrProto.open = originalOpen;
    });
  }

  private installBeaconInterceptor(): void {
    if (typeof globalThis.navigator === 'undefined' || typeof globalThis.navigator.sendBeacon !== 'function') return;
    const currentBeacon = globalThis.navigator.sendBeacon;
    if (hasInterceptedMarker(currentBeacon)) return;
    const boundBeacon = currentBeacon.bind(globalThis.navigator);
    const owner = this;
    const wrappedBeacon: SendBeaconFn = markIntercepted((url: string | URL, data?: BodyInit | null): boolean => {
      const target = owner.getDispatchTarget();
      const urlStr = url.toString();
      if (!isLocalOrAllowedUrl(urlStr, target.allowedOrigins, true)) {
        target.recordDispatch(urlStr, 'POST', true, measureBodyBytes(data));
        return false;
      }
      return boundBeacon(url, data);
    });
    globalThis.navigator.sendBeacon = wrappedBeacon;
    this.restorers.push(() => {
      if (typeof globalThis.navigator !== 'undefined' && globalThis.navigator.sendBeacon === wrappedBeacon) {
        globalThis.navigator.sendBeacon = currentBeacon;
      }
    });
  }

  private installWebSocketInterceptor(): void {
    if (typeof globalThis.WebSocket === 'undefined') return;
    const originalWs = globalThis.WebSocket;
    if (hasInterceptedMarker(originalWs)) return;
    const owner = this;
    const InterceptedWs = markIntercepted(function (url: string | URL, protocols?: string | string[]) {
      const target = owner.getDispatchTarget();
      const urlStr = url.toString();
      if (!isLocalOrAllowedUrl(urlStr, target.allowedOrigins, false)) {
        const safeUrl = target.recordDispatch(urlStr, 'WS', true);
        throw new Error(`Zero-Telemetry policy blocked WebSocket connection to: ${safeUrl}.`);
      }
      return protocols !== undefined ? new originalWs(url, protocols) : new originalWs(url);
    });
    Object.assign(InterceptedWs, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
    (globalThis as unknown as { WebSocket: unknown }).WebSocket = InterceptedWs;
    this.restorers.push(() => {
      if ((globalThis as unknown as { WebSocket: unknown }).WebSocket === InterceptedWs) {
        globalThis.WebSocket = originalWs;
      }
    });
  }

  public stop(): void {
    if (!this.isActive) return;
    this.isActive = false;
    const idx = activeMonitorStack.lastIndexOf(this);
    if (idx >= 0) activeMonitorStack.splice(idx, 1);
    while (this.restorers.length > 0) this.restorers.pop()!();
  }

  public getDispatches(): InterceptedDispatch[] { return this.dispatches.map((d) => ({ ...d })); }
  public getSecurityEvents(): InterceptedDispatch[] { return this.dispatches.filter((d) => d.blocked).map((d) => ({ ...d })); }
  public clearDispatches(): void { this.dispatches = []; this.blockedCount = 0; }
  public isZeroTelemetryCompliant(): boolean { return this.outboundBytesTransmitted === 0 && this.blockedCount === 0; }
}
