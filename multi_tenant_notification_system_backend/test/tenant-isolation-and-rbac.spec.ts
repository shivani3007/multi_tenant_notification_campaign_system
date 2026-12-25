import {
  ExecutionContext,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Model, Types } from 'mongoose';
import { CampaignEventsService } from '../src/campaigns/campaign-events.service';
import { CampaignsController } from '../src/campaigns/campaigns.controller';
import { CampaignsService } from '../src/campaigns/campaigns.service';
import { Campaign } from '../src/campaigns/schemas/campaign.schema';
import { ROLES_KEY } from '../src/common/decorators/roles.decorator';
import { Role } from '../src/common/enums/role.enum';
import { RolesGuard } from '../src/common/guards/roles.guard';
import { TenantGuard } from '../src/common/guards/tenant.guard';
import { tenantByIdFilter } from '../src/common/utils/tenant-scope.util';
import { ContactsService } from '../src/contacts/contacts.service';
import { Contact } from '../src/contacts/schemas/contact.schema';
import { DeliveriesService } from '../src/deliveries/deliveries.service';
import { QueueService } from '../src/queue/queue.service';

function createMockContext(input: {
  user?: { organisationId: string; role: Role };
  params?: Record<string, unknown>;
  query?: Record<string, unknown>;
  body?: Record<string, unknown>;
  handler?: (...args: never[]) => unknown;
}): ExecutionContext {
  const request = {
    user: input.user,
    params: input.params ?? {},
    query: input.query ?? {},
    body: input.body ?? {},
  };

  return {
    switchToHttp: () => ({
      getRequest: () => request,
    }),
    getHandler: () => input.handler ?? (() => undefined),
    getClass: () => CampaignsController,
  } as unknown as ExecutionContext;
}

describe('Scenario 3 (Tenant Isolation) & Scenario 5 (RBAC)', () => {
  const orgA = new Types.ObjectId().toString();
  const orgB = new Types.ObjectId().toString();

  describe('Scenario 3: TenantGuard & Service Isolation', () => {
    const reflector = {
      getAllAndOverride: jest.fn(() => false),
    } as unknown as Reflector;
    const tenantGuard = new TenantGuard(reflector);

    it('blocks spoofed organisationId in body, query, or params with 403', () => {
      const user = { organisationId: orgA, role: Role.ORG_ADMIN };

      expect(() =>
        tenantGuard.canActivate(
          createMockContext({ user, body: { organisationId: orgB } }),
        ),
      ).toThrow(ForbiddenException);

      expect(() =>
        tenantGuard.canActivate(
          createMockContext({ user, query: { organisationId: orgB } }),
        ),
      ).toThrow(ForbiddenException);

      expect(() =>
        tenantGuard.canActivate(
          createMockContext({ user, params: { organisationId: orgB } }),
        ),
      ).toThrow(ForbiddenException);
    });

    it('allows requests when organisationId is omitted or matches JWT org', () => {
      const user = { organisationId: orgA, role: Role.ORG_ADMIN };

      expect(tenantGuard.canActivate(createMockContext({ user }))).toBe(true);
      expect(
        tenantGuard.canActivate(
          createMockContext({ user, query: { organisationId: orgA } }),
        ),
      ).toBe(true);
    });

    it('ContactsService scopes lookups strictly to the caller organisation', async () => {
      const orgBContactId = new Types.ObjectId().toString();
      const findOne = jest.fn(() => ({
        exec: jest.fn(async () => null),
      }));
      const contactModel = { findOne } as unknown as Model<Contact>;
      const contactsService = new ContactsService(contactModel);

      const result = await contactsService.findByIdForOrg(orgA, orgBContactId);

      expect(result).toBeNull();
      expect(findOne).toHaveBeenCalledWith(
        tenantByIdFilter<Contact>(orgA, orgBContactId),
      );
    });

    it('CampaignsService throws NotFoundException when Org A requests Org B campaign', async () => {
      const orgBCampaignId = new Types.ObjectId().toString();
      const findOne = jest.fn(() => ({
        exec: jest.fn(async () => null),
      }));
      const campaignModel = { findOne } as unknown as Model<Campaign>;
      const campaignsService = new CampaignsService(
        campaignModel,
        {} as ContactsService,
        {} as DeliveriesService,
        {} as QueueService,
        {} as CampaignEventsService,
      );

      await expect(
        campaignsService.getById(orgA, orgBCampaignId),
      ).rejects.toThrow(NotFoundException);
      expect(findOne).toHaveBeenCalledWith(
        tenantByIdFilter<Campaign>(orgA, orgBCampaignId),
      );
    });
  });

  describe('Scenario 5: RBAC (ADMIN vs MEMBER)', () => {
    const reflector = new Reflector();
    const rolesGuard = new RolesGuard(reflector);

    it('marks launch, pause, resume, and cancel as ADMIN-only (Role.ORG_ADMIN)', () => {
      const adminHandlers = [
        CampaignsController.prototype.launch,
        CampaignsController.prototype.pause,
        CampaignsController.prototype.resume,
        CampaignsController.prototype.cancel,
      ];

      for (const handler of adminHandlers) {
        const roles = reflector.get<Role[]>(ROLES_KEY, handler);
        expect(roles).toEqual([Role.ORG_ADMIN]);
      }

      const createRoles = reflector.get<Role[] | undefined>(
        ROLES_KEY,
        CampaignsController.prototype.create,
      );
      expect(createRoles).toBeUndefined();
    });

    it('forbids MEMBER from launching a campaign', () => {
      const context = createMockContext({
        user: { organisationId: orgA, role: Role.ORG_MEMBER },
        handler: CampaignsController.prototype.launch,
      });

      expect(() => rolesGuard.canActivate(context)).toThrow(ForbiddenException);
    });

    it('allows ADMIN to launch a campaign', () => {
      const context = createMockContext({
        user: { organisationId: orgA, role: Role.ORG_ADMIN },
        handler: CampaignsController.prototype.launch,
      });

      expect(rolesGuard.canActivate(context)).toBe(true);
    });
  });
});
