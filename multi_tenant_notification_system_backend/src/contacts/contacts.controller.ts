import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { CurrentOrgId } from '../common/decorators/current-org.decorator';
import { ContactsService } from './contacts.service';
import { CreateContactDto } from './dto/create-contact.dto';
import { ListContactsQueryDto } from './dto/list-contacts-query.dto';
import { UpdateOptOutDto } from './dto/update-opt-out.dto';
import { ContactDocument } from './schemas/contact.schema';

@Controller('contacts')
export class ContactsController {
  constructor(private readonly contactsService: ContactsService) {}

  @Get()
  async list(
    @CurrentOrgId() organisationId: string,
    @Query() query: ListContactsQueryDto,
  ): Promise<ContactDocument[]> {
    return this.contactsService.list(organisationId, query.tag);
  }

  @Post()
  async create(
    @CurrentOrgId() organisationId: string,
    @Body() dto: CreateContactDto,
  ): Promise<ContactDocument> {
    return this.contactsService.create(organisationId, dto);
  }

  @Patch(':id/opt-out')
  async updateOptOut(
    @CurrentOrgId() organisationId: string,
    @Param('id') contactId: string,
    @Body() dto: UpdateOptOutDto,
  ): Promise<ContactDocument> {
    return this.contactsService.setOptOut(
      organisationId,
      contactId,
      dto.optedOut,
    );
  }
}
