import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';
import { Campaign } from '../../campaigns/schemas/campaign.schema';
import { Contact } from '../../contacts/schemas/contact.schema';
import { Organisation } from '../../organisations/schemas/organisation.schema';
import { DeliveryStatus } from '../enums/delivery-status.enum';

export type DeliveryDocument = HydratedDocument<Delivery>;

@Schema({ timestamps: true, collection: 'deliveries' })
export class Delivery {
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: Organisation.name,
    required: true,
  })
  organisationId: Types.ObjectId;

  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: Campaign.name,
    required: true,
  })
  campaignId: Types.ObjectId;

  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: Contact.name,
    required: true,
  })
  contactId: Types.ObjectId;

  @Prop({ required: true })
  idempotencyKey: string;

  @Prop({
    type: String,
    enum: DeliveryStatus,
    default: DeliveryStatus.QUEUED,
  })
  status: DeliveryStatus;

  @Prop({ type: Number, default: 0 })
  attempts: number;

  @Prop({ type: Number, default: 5 })
  maxAttempts: number;

  @Prop({ type: Date })
  nextRetryAt?: Date;

  @Prop({ type: Date })
  lockedAt?: Date;

  @Prop({ type: String })
  lastError?: string;

  @Prop({ type: String })
  skipReason?: string;

  @Prop({ type: String })
  renderedMessage?: string;

  @Prop({ type: Date })
  sentAt?: Date;

  @Prop({ type: String })
  providerMessageId?: string;
}

export const DeliverySchema = SchemaFactory.createForClass(Delivery);

DeliverySchema.index({ idempotencyKey: 1 }, { unique: true });
DeliverySchema.index({ campaignId: 1, status: 1 });
DeliverySchema.index({ organisationId: 1, campaignId: 1 });
DeliverySchema.index({ status: 1, lockedAt: 1 });
