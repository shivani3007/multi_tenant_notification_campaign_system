import {
  AuthenticatedUser,
  Campaign,
  Contact,
  CreateCampaignPayload,
  CreateContactPayload,
  DeliveryStatus,
  LoginResponse,
  PaginatedDeliveries,
} from './types';

export const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001'
).replace(/\/$/, '');

const TOKEN_STORAGE_KEY = 'relay_access_token';

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function getStoredToken(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
  } catch {
    // ignore storage quota errors
  }
}

export function clearStoredToken(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {
    // ignore
  }
}

function parseErrorMessage(body: unknown, fallback: string): string {
  if (body && typeof body === 'object' && 'message' in body) {
    const msg = (body as { message: unknown }).message;
    if (Array.isArray(msg)) {
      return msg.map(String).join(', ');
    }
    if (typeof msg === 'string' && msg.trim().length > 0) {
      return msg;
    }
  }
  return fallback;
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit & { token?: string | null } = {},
): Promise<T> {
  const { token, headers: customHeaders, ...rest } = options;
  const authToken = token !== undefined ? token : getStoredToken();

  const headers = new Headers(customHeaders);
  if (rest.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (authToken) {
    headers.set('Authorization', `Bearer ${authToken}`);
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...rest,
      headers,
    });
  } catch {
    throw new ApiError(
      'Unable to reach the Relay API server. Check that the backend is running.',
      0,
    );
  }

  const contentType = response.headers.get('content-type') || '';
  const isJson = contentType.includes('application/json');
  const body = isJson ? await response.json().catch(() => null) : null;

  if (!response.ok) {
    if (response.status === 401 && path !== '/auth/login') {
      clearStoredToken();
    }
    const fallback = `Request failed (${response.status})`;
    throw new ApiError(parseErrorMessage(body, fallback), response.status);
  }

  return body as T;
}

export const api = {
  login(email: string, password: string): Promise<LoginResponse> {
    return apiFetch<LoginResponse>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
      token: null,
    });
  },

  getMe(token?: string): Promise<AuthenticatedUser> {
    return apiFetch<AuthenticatedUser>('/auth/me', { token });
  },

  listContacts(tag?: string): Promise<Contact[]> {
    const query = tag?.trim()
      ? `?tag=${encodeURIComponent(tag.trim())}`
      : '';
    return apiFetch<Contact[]>(`/contacts${query}`);
  },

  createContact(payload: CreateContactPayload): Promise<Contact> {
    return apiFetch<Contact>('/contacts', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateContactOptOut(contactId: string, optedOut: boolean): Promise<Contact> {
    return apiFetch<Contact>(`/contacts/${contactId}/opt-out`, {
      method: 'PATCH',
      body: JSON.stringify({ optedOut }),
    });
  },

  listCampaigns(): Promise<Campaign[]> {
    return apiFetch<Campaign[]>('/campaigns');
  },

  createCampaign(payload: CreateCampaignPayload): Promise<Campaign> {
    return apiFetch<Campaign>('/campaigns', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getCampaign(campaignId: string): Promise<Campaign> {
    return apiFetch<Campaign>(`/campaigns/${campaignId}`);
  },

  getCampaignDeliveries(
    campaignId: string,
    params: { status?: DeliveryStatus; page?: number; limit?: number } = {},
  ): Promise<PaginatedDeliveries> {
    const search = new URLSearchParams();
    if (params.status) search.set('status', params.status);
    if (params.page) search.set('page', String(params.page));
    if (params.limit) search.set('limit', String(params.limit));
    const qs = search.toString();
    return apiFetch<PaginatedDeliveries>(
      `/campaigns/${campaignId}/deliveries${qs ? `?${qs}` : ''}`,
    );
  },

  launchCampaign(campaignId: string): Promise<Campaign> {
    return apiFetch<Campaign>(`/campaigns/${campaignId}/launch`, {
      method: 'POST',
    });
  },

  pauseCampaign(campaignId: string): Promise<Campaign> {
    return apiFetch<Campaign>(`/campaigns/${campaignId}/pause`, {
      method: 'POST',
    });
  },

  resumeCampaign(campaignId: string): Promise<Campaign> {
    return apiFetch<Campaign>(`/campaigns/${campaignId}/resume`, {
      method: 'POST',
    });
  },

  cancelCampaign(campaignId: string): Promise<Campaign> {
    return apiFetch<Campaign>(`/campaigns/${campaignId}/cancel`, {
      method: 'POST',
    });
  },
};
