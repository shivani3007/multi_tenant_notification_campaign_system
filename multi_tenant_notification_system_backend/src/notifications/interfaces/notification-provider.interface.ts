export interface SendNotificationInput {
  idempotencyKey: string;
  to: string;
  message: string;
}

export interface SendNotificationResult {
  providerMessageId: string;
  deduplicated: boolean;
}

export interface NotificationProvider {
  send(input: SendNotificationInput): Promise<SendNotificationResult>;
}
