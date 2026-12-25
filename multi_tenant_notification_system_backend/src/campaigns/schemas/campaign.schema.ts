import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';
import { Organisation } from '../../organisations/schemas/organisation.schema';
import { User } from '../../users/schemas/user.schema';
import { CampaignStatus } from '../enums/campaign-status.enum';

export type CampaignDocument = HydratedDocument<Campaign>;

@Schema({ _id: false })
export class CampaignCounters {
  @Prop({ type: Number, default: 0 })
  total: number;

  @Prop({ type: Number, default: 0 })
  queued: number;

  @Prop({ type: Number, default: 0 })
  sent: number;

  @Prop({ type: Number, default: 0 })
  failed: number;

  @Prop({ type: Number, default: 0 })
  skipped: number;

  @Prop({ type: Number, default: 0 })
  retrying: number;
}

export const CampaignCountersSchema =
  SchemaFactory.createForClass(CampaignCounters);

@Schema({ timestamps: true, collection: 'campaigns' })
export class Campaign {
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: Organisation.name,
    required: true,
  })
  organisationId: Types.ObjectId;

  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: User.name,
    required: true,
  })
  createdBy: Types.ObjectId;

  @Prop({ required: true, trim: true })
  name: string;

  @Prop({ required: true })
  messageTemplate: string;

  @Prop({ type: [String], default: [] })
  targetTags: string[];

  @Prop({
    type: String,
    enum: CampaignStatus,
    default: CampaignStatus.DRAFT,
  })
  status: CampaignStatus;

  @Prop({ type: CampaignCountersSchema, default: () => ({}) })
  counters: CampaignCounters;

  @Prop({ type: Date })
  launchedAt?: Date;

  @Prop({ type: Date })
  pausedAt?: Date;

  @Prop({ type: Date })
  completedAt?: Date;

  @Prop({ type: Date })
  cancelledAt?: Date;
}

export const CampaignSchema = SchemaFactory.createForClass(Campaign);

CampaignSchema.index({ organisationId: 1, name: 1 }, { unique: true });
CampaignSchema.index({ organisationId: 1, status: 1 });
