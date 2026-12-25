import { IsBoolean } from 'class-validator';

export class UpdateOptOutDto {
  @IsBoolean()
  optedOut: boolean;
}
