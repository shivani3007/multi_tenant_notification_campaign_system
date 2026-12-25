import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { AuthenticatedUser } from '../interfaces/authenticated-user.interface';

function collectOrganisationIds(source: unknown): string[] {
  if (!source || typeof source !== 'object') {
    return [];
  }

  if (Array.isArray(source)) {
    return source.flatMap((item) => collectOrganisationIds(item));
  }

  const record = source as Record<string, unknown>;
  const raw = record.organisationId;
  if (raw === undefined || raw === null) {
    return [];
  }

  if (typeof raw === 'string') {
    return [raw];
  }

  if (Array.isArray(raw)) {
    return raw.filter((item): item is string => typeof item === 'string');
  }

  return [String(raw)];
}

@Injectable()
export class TenantGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (isPublic) {
      return true;
    }

    const request = context
      .switchToHttp()
      .getRequest<Request & { user?: AuthenticatedUser }>();
    const userOrgId = request.user?.organisationId;

    if (!userOrgId) {
      throw new UnauthorizedException('Organisation context is missing');
    }

    const requestedOrgIds = [
      ...collectOrganisationIds(request.params),
      ...collectOrganisationIds(request.query),
      ...collectOrganisationIds(request.body),
    ];

    const hasCrossTenantAttempt = requestedOrgIds.some(
      (orgId) => orgId !== userOrgId,
    );

    if (hasCrossTenantAttempt) {
      throw new ForbiddenException(
        'Cross-organisation access is not permitted',
      );
    }

    return true;
  }
}
