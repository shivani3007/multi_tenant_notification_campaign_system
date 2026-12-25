import { BadRequestException } from '@nestjs/common';
import { FilterQuery, Types } from 'mongoose';

export function toObjectId(id: string, label = 'ID'): Types.ObjectId {
  if (!Types.ObjectId.isValid(id)) {
    throw new BadRequestException(`Invalid ${label}`);
  }
  return new Types.ObjectId(id);
}

export function tenantFilter<T extends { organisationId: Types.ObjectId }>(
  organisationId: string,
  extra: FilterQuery<T> = {},
): FilterQuery<T> {
  return {
    ...extra,
    organisationId: toObjectId(organisationId, 'organisationId'),
  };
}

export function tenantByIdFilter<T extends { organisationId: Types.ObjectId }>(
  organisationId: string,
  documentId: string,
): FilterQuery<T> | null {
  if (!Types.ObjectId.isValid(documentId)) {
    return null;
  }

  return {
    _id: new Types.ObjectId(documentId),
    organisationId: toObjectId(organisationId, 'organisationId'),
  };
}
