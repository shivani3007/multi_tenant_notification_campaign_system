export type UserRole = 'ADMIN' | 'MEMBER';

export type CampaignStatus =
  | 'DRAFT'
  | 'RUNNING'
  | 'PAUSED'
  | 'COMPLETED'
  | 'CANCELLED';

export type DeliveryStatus =
  | 'QUEUED'
  | 'PROCESSING'
  | 'RETRYING'
  | 'SENT'
  | 'FAILED'
  | 'SKIPPED'
  | 'CANCELLED';

export interface AuthenticatedUser {
  userId: string;
  email: string;
  name: string;
  organisationId: string;
  role: UserRole;
}

export interface LoginResponse {
  accessToken: string;
  user: AuthenticatedUser;
}

export interface Contact {
  _id: string;
  organisationId: string;
  name: string;
  email: string;
  tags: string[];
  optedOut: boolean;
  attributes: Record<string, string>;
  createdAt: string;
  updatedAt: string;
}

export interface CreateContactPayload {
  name: string;
  email: string;
  tags: string[];
  optedOut?: boolean;
  attributes?: Record<string, string>;
}

export interface CampaignCounters {
  total: number;
  queued: number;
  sent: number;
  failed: number;
  skipped: number;
  retrying: number;
}

export interface Campaign {
  _id: string;
  organisationId: string;
  createdBy: string;
  name: string;
  messageTemplate: string;
  targetTags: string[];
  status: CampaignStatus;
  counters: CampaignCounters;
  launchedAt?: string;
  pausedAt?: string;
  completedAt?: string;
  cancelledAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreateCampaignPayload {
  name: string;
  messageTemplate: string;
  targetTags?: string[];
}

export interface PopulatedContactRef {
  _id: string;
  name: string;
  email: string;
  optedOut: boolean;
}

export interface Delivery {
  _id: string;
  organisationId: string;
  campaignId: string;
  contactId: PopulatedContactRef | string;
  idempotencyKey: string;
  status: DeliveryStatus;
  attempts: number;
  maxAttempts: number;
  nextRetryAt?: string;
  lastError?: string;
  skipReason?: string;
  renderedMessage?: string;
  sentAt?: string;
  providerMessageId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PaginatedDeliveries {
  items: Delivery[];
  total: number;
  page: number;
  limit: number;
}

export interface CampaignProgressEvent {
  campaignId: string;
  organisationId: string;
  status: CampaignStatus;
  counters: CampaignCounters;
  updatedAt: string;
}
