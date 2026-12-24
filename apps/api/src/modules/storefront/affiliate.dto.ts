import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class BindReferralDto {
  @IsString()
  @MaxLength(32)
  referral_code: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  visitor_id?: string;
}

export class UpdateAffiliateCodeDto {
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{4,16}$/, {
    message: 'Kode referral harus 4–16 karakter (huruf, angka, - atau _)',
  })
  referral_code: string;
}

export class UpdateAffiliateConfigDto {
  @IsBoolean()
  enabled: boolean;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(50)
  first_order_percent: number;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(50)
  repeat_order_percent: number;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1000000)
  max_commission_points: number;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(10000000)
  min_order_amount: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(365)
  point_duration_days?: number | null;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100000)
  referee_bonus_points: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(365)
  referee_bonus_duration_days?: number | null;

  @IsOptional()
  @IsBoolean()
  allow_custom_code_once?: boolean;
}
