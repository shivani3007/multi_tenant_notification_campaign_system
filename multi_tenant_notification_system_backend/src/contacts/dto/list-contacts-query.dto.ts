import { IsOptional, IsString } from 'class-validator';

export class ListContactsQueryDto {
  @IsOptional()
  @IsString()
  tag?: string;
}
