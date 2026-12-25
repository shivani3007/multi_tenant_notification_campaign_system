import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';
import { Organisation } from '../../organisations/schemas/organisation.schema';

export type ContactDocument = HydratedDocument<Contact>;

@Schema({ timestamps: true, collection: 'contacts' })
export class Contact {
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: Organisation.name,
    required: true,
  })
  organisationId: Types.ObjectId;

  @Prop({ required: true, trim: true })
  name: string;

  @Prop({ required: true, lowercase: true, trim: true })
  email: string;

  @Prop({ type: [String], default: [] })
  tags: string[];

  @Prop({ type: Boolean, default: false })
  optedOut: boolean;

  @Prop({ type: Map, of: String, default: {} })
  attributes: Map<string, string>;
}

export const ContactSchema = SchemaFactory.createForClass(Contact);

ContactSchema.index({ organisationId: 1, email: 1 }, { unique: true });
ContactSchema.index({ organisationId: 1, tags: 1 });
