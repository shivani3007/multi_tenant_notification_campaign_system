import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';
import { Role } from '../../common/enums/role.enum';
import { Organisation } from '../../organisations/schemas/organisation.schema';

export type UserDocument = HydratedDocument<User>;

@Schema({ timestamps: true, collection: 'users' })
export class User {
  @Prop({ required: true, trim: true })
  name: string;

  @Prop({ required: true, lowercase: true, trim: true })
  email: string;

  @Prop({ required: true, select: false })
  passwordHash: string;

  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: Organisation.name,
    required: true,
  })
  organisationId: Types.ObjectId;

  @Prop({ type: String, enum: Role, required: true, default: Role.ORG_MEMBER })
  role: Role;
}

export const UserSchema = SchemaFactory.createForClass(User);

UserSchema.index({ email: 1 }, { unique: true });
UserSchema.index({ organisationId: 1 });
