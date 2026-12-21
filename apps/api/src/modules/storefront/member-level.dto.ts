import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class CreateMemberLevelDto {
  @IsOptional()
  @IsString()
  @MaxLength(40)
  code?: string;

  @IsString()
  @IsNotEmpty({ message: 'Nama level wajib diisi' })
  @MaxLength(80)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string | null;

  @IsInt()
  @Min(0)
  min_orders: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  max_orders?: number | null;

  @IsNumber()
  @Min(0)
  @Max(50)
  discount_percent: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  max_discount_amount?: number | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(500)
  review_bonus_percent?: number;

  @IsOptional()
  @IsBoolean()
  allow_stack_promo?: boolean;

  @IsOptional()
  @IsBoolean()
  allow_stack_flash_sale?: boolean;

  @IsOptional()
  @IsIn(['white', 'slate', 'amber', 'emerald', 'violet', 'blue'])
  badge_theme?: 'white' | 'slate' | 'amber' | 'emerald' | 'violet' | 'blue';

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  custom_benefits?: string[];

  @IsOptional()
  @IsInt()
  @Min(1)
  sort_order?: number;

  @IsOptional()
  @IsBoolean()
  is_active?: boolean;
}

export class UpdateMemberLevelDto {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  min_orders?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  max_orders?: number | null;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(50)
  discount_percent?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  max_discount_amount?: number | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(500)
  review_bonus_percent?: number;

  @IsOptional()
  @IsBoolean()
  allow_stack_promo?: boolean;

  @IsOptional()
  @IsBoolean()
  allow_stack_flash_sale?: boolean;

  @IsOptional()
  @IsIn(['white', 'slate', 'amber', 'emerald', 'violet', 'blue'])
  badge_theme?: 'white' | 'slate' | 'amber' | 'emerald' | 'violet' | 'blue';

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  custom_benefits?: string[];

  @IsOptional()
  @IsInt()
  @Min(1)
  sort_order?: number;

  @IsOptional()
  @IsBoolean()
  is_active?: boolean;
}

export class UpdateMemberLevelRulesDto {
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsIn(['VOUCHER', 'ORDER'])
  count_basis?: 'VOUCHER' | 'ORDER';

  @IsOptional()
  @IsInt()
  @Min(0)
  min_paid_amount_to_count?: number;

  @IsOptional()
  @IsBoolean()
  inactivity_downgrade_enabled?: boolean;

  @IsOptional()
  @IsInt()
  @Min(7)
  @Max(365)
  inactivity_downgrade_days?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(30)
  inactivity_warning_days?: number;

  @IsOptional()
  @IsIn(['INSTANT_REACTIVATE', 'STRICT_STEP'])
  inactivity_recovery_mode?: 'INSTANT_REACTIVATE' | 'STRICT_STEP';
}

export class OverrideCustomerLevelDto {
  @IsOptional()
  @IsString()
  manual_member_level_id?: string | null;

  @IsOptional()
  @IsBoolean()
  manual_level_exempt_downgrade?: boolean;

  @IsOptional()
  @IsBoolean()
  reset_penalty?: boolean;
}
