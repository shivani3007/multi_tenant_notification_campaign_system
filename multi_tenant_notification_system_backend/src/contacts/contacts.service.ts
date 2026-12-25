import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { FilterQuery, Model } from 'mongoose';
import {
  tenantByIdFilter,
  tenantFilter,
  toObjectId,
} from '../common/utils/tenant-scope.util';
import { CreateContactDto } from './dto/create-contact.dto';
import { Contact, ContactDocument } from './schemas/contact.schema';

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code: unknown }).code === 11000
  );
}

@Injectable()
export class ContactsService {
  constructor(
    @InjectModel(Contact.name)
    private readonly contactModel: Model<Contact>,
  ) {}

  async create(
    organisationId: string,
    dto: CreateContactDto,
  ): Promise<ContactDocument> {
    const normalizedEmail = dto.email.toLowerCase().trim();
    const normalizedTags = (dto.tags ?? [])
      .map((tag) => tag.trim())
      .filter((tag) => tag.length > 0);

    try {
      return await this.contactModel.create({
        organisationId: toObjectId(organisationId, 'organisationId'),
        name: dto.name.trim(),
        email: normalizedEmail,
        tags: Array.from(new Set(normalizedTags)),
        optedOut: dto.optedOut ?? false,
        attributes: dto.attributes ?? {},
      });
    } catch (error: unknown) {
      if (isDuplicateKeyError(error)) {
        throw new ConflictException(
          'A contact with this email already exists in your organisation',
        );
      }
      throw error;
    }
  }

  async list(
    organisationId: string,
    tag?: string,
  ): Promise<ContactDocument[]> {
    const extra: FilterQuery<Contact> = {};
    const trimmedTag = tag?.trim();
    if (trimmedTag) {
      extra.tags = trimmedTag;
    }

    return this.contactModel
      .find(tenantFilter<Contact>(organisationId, extra))
      .sort({ createdAt: -1 })
      .exec();
  }

  async findByIdForOrg(
    organisationId: string,
    contactId: string,
  ): Promise<ContactDocument | null> {
    const filter = tenantByIdFilter<Contact>(organisationId, contactId);
    if (!filter) {
      return null;
    }
    return this.contactModel.findOne(filter).exec();
  }

  async findByTagsForOrg(
    organisationId: string,
    tags: string[],
  ): Promise<ContactDocument[]> {
    const cleanedTags = tags
      .map((tag) => tag.trim())
      .filter((tag) => tag.length > 0);
    const extra: FilterQuery<Contact> =
      cleanedTags.length > 0 ? { tags: { $in: cleanedTags } } : {};

    return this.contactModel
      .find(tenantFilter<Contact>(organisationId, extra))
      .exec();
  }

  async setOptOut(
    organisationId: string,
    contactId: string,
    optedOut: boolean,
  ): Promise<ContactDocument> {
    const filter = tenantByIdFilter<Contact>(organisationId, contactId);
    if (!filter) {
      throw new NotFoundException('Contact not found');
    }

    const updated = await this.contactModel
      .findOneAndUpdate(filter, { $set: { optedOut } }, { new: true })
      .exec();

    if (!updated) {
      throw new NotFoundException('Contact not found');
    }

    return updated;
  }
}
