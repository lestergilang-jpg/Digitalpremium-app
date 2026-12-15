import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import type {
  FlashSaleDiscountType,
  FlashSaleItemType,
} from 'src/database/models/flash-sale-item.model';

export class FlashSaleItemDto {
  @IsIn(['VARIANT', 'BUNDLE'])
  item_type: FlashSaleItemType;

  @IsOptional()
  @IsString()
  product_variant_id?: string | null;

  @IsOptional()
  @IsString()
  product_bundle_id?: string | null;

  @IsIn(['FIXED_PRICE', 'PERCENT', 'FIXED_AMOUNT'])
  discount_type: FlashSaleDiscountType;

  @IsNumber()
  @Min(0)
  discount_value: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  quota?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  sort_order?: number;
}

export class CreateFlashSaleDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  title: string;

  @IsOptional()
  @IsString()
  description?: string | null;

  @IsOptional()
  @IsBoolean()
  start_now?: boolean;

  @IsOptional()
  @IsDateString()
  start_at?: string;

  @IsOptional()
  @IsDateString()
  end_at?: string;

  @IsOptional()
  @IsNumber()
  @Min(0.1)
  duration_hours?: number;

  @IsOptional()
  @IsBoolean()
  is_active?: boolean;

  @IsOptional()
  @IsBoolean()
  allow_promo?: boolean;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => FlashSaleItemDto)
  items: FlashSaleItemDto[];
}

export class UpdateFlashSaleDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  title?: string;

  @IsOptional()
  @IsString()
  description?: string | null;

  @IsOptional()
  @IsBoolean()
  start_now?: boolean;

  @IsOptional()
  @IsDateString()
  start_at?: string;

  @IsOptional()
  @IsDateString()
  end_at?: string;

  @IsOptional()
  @IsNumber()
  @Min(0.1)
  duration_hours?: number;

  @IsOptional()
  @IsBoolean()
  is_active?: boolean;

  @IsOptional()
  @IsBoolean()
  allow_promo?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => FlashSaleItemDto)
  items?: FlashSaleItemDto[];
}

export class ToggleFlashSaleDto {
  @IsBoolean()
  is_active: boolean;
}
