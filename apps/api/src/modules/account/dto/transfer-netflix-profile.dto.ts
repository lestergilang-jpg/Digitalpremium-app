import { IsBoolean, IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class TransferNetflixProfileDto {
  @IsString()
  @IsNotEmpty({ message: 'profileGuid wajib diisi' })
  profileGuid: string;

  @IsOptional()
  @IsString()
  profileName?: string;

  @IsString()
  @IsNotEmpty({ message: 'targetAccountId wajib diisi' })
  targetAccountId: string;

  @IsOptional()
  @IsString()
  deleteTargetProfileGuid?: string;

  @IsOptional()
  @IsBoolean()
  skipTargetSlotPrecheck?: boolean;

  @IsOptional()
  @IsBoolean()
  removeSourcePinFirst?: boolean;
}
