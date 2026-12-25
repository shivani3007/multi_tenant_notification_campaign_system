import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type OrganisationDocument = HydratedDocument<Organisation>;

@Schema({ timestamps: true, collection: 'organisations' })
export class Organisation {
  @Prop({ required: true, trim: true })
  name: string;

  @Prop({ required: true, lowercase: true, trim: true })
  slug: string;
}

export const OrganisationSchema = SchemaFactory.createForClass(Organisation);

OrganisationSchema.index({ slug: 1 }, { unique: true });
