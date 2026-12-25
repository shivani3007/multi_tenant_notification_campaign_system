'use client';

import { useEffect, useRef, useState } from 'react';
import { API_BASE_URL, getStoredToken } from './api';
import { CampaignProgressEvent, CampaignStatus } from './types';

export type StreamConnectionState =
  | 'idle'
  | 'connecting'
  | 'live'
  | 'reconnecting'
  | 'closed';

const TERMINAL_STATUSES = new Set<CampaignStatus>(['COMPLETED', 'CANCELLED']);

interface UseCampaignStreamOptions {
  campaignId: string;
  enabled: boolean;
  onEvent: (event: CampaignProgressEvent) => void;
  onFallbackRefresh?: () => void;
}

/**
 * Streams campaign progress updates via fetch() SSE so Authorization: Bearer <jwt>
 * headers are sent cleanly without exposing tokens in query parameters.
 */
export function useCampaignStream({
  campaignId,
  enabled,
  onEvent,
  onFallbackRefresh,
}: UseCampaignStreamOptions): StreamConnectionState {
  const [connectionState, setConnectionState] =
    useState<StreamConnectionState>('idle');

  const onEventRef = useRef(onEvent);
  const onFallbackRefreshRef = useRef(onFallbackRefresh);

  useEffect(() => {
    onEventRef.current = onEvent;
  }, [onEvent]);

  useEffect(() => {
    onFallbackRefreshRef.current = onFallbackRefresh;
  }, [onFallbackRefresh]);

  useEffect(() => {
    if (!enabled || !campaignId) {
      setConnectionState('closed');
      return;
    }

    const token = getStoredToken();
    if (!token) {
      setConnectionState('idle');
      return;
    }

    let cancelled = false;
    let reconnectAttempt = 0;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let activeController: AbortController | null = null;

    const scheduleReconnect = () => {
      if (cancelled) return;
      reconnectAttempt += 1;
      setConnectionState('reconnecting');
      onFallbackRefreshRef.current?.();
      const delayMs = Math.min(1000 * 2 ** (reconnectAttempt - 1), 10_000);
      reconnectTimer = setTimeout(() => {
        void connect();
      }, delayMs);
    };

    const connect = async () => {
      if (cancelled) return;

      activeController = new AbortController();
      setConnectionState(reconnectAttempt === 0 ? 'connecting' : 'reconnecting');

      try {
        const response = await fetch(
          `${API_BASE_URL}/campaigns/${campaignId}/events`,
          {
            method: 'GET',
            headers: {
              Authorization: `Bearer ${token}`,
              Accept: 'text/event-stream',
            },
            signal: activeController.signal,
            cache: 'no-store',
          },
        );

        if (!response.ok || !response.body) {
          if (response.status === 401 || response.status === 403 || response.status === 404) {
            setConnectionState('closed');
            return;
          }
          scheduleReconnect();
          return;
        }

        reconnectAttempt = 0;
        setConnectionState('live');

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let receivedTerminal = false;

        while (!cancelled) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const blocks = buffer.split(/\r?\n\r?\n/);
          buffer = blocks.pop() ?? '';

          for (const block of blocks) {
            const lines = block.split(/\r?\n/);
            const dataLines: string[] = [];

            for (const line of lines) {
              if (line.startsWith('data:')) {
                dataLines.push(line.slice(5).trim());
              }
            }

            if (dataLines.length === 0) continue;

            try {
              const payload = JSON.parse(
                dataLines.join('\n'),
              ) as CampaignProgressEvent;
              onEventRef.current(payload);

              if (TERMINAL_STATUSES.has(payload.status)) {
                receivedTerminal = true;
              }
            } catch {
              // ignore malformed chunk
            }
          }

          if (receivedTerminal) {
            setConnectionState('closed');
            await reader.cancel().catch(() => undefined);
            return;
          }
        }

        if (!cancelled && !receivedTerminal) {
          scheduleReconnect();
        }
      } catch (error: unknown) {
        if (
          cancelled ||
          (error instanceof DOMException && error.name === 'AbortError')
        ) {
          return;
        }
        scheduleReconnect();
      }
    };

    void connect();

    return () => {
      cancelled = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      activeController?.abort();
    };
  }, [campaignId, enabled]);

  return connectionState;
}
