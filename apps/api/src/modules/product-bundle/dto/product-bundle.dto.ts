import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class ProductBundleItemDto {
  @IsString()
  @IsNotEmpty({ message: 'Varian produk wajib dipilih' })
  product_variant_id: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  quantity?: number;
}

export class CreateProductBundleDto {
  @IsString()
  @IsNotEmpty({ message: 'Nama paket bundle wajib diisi' })
  @MaxLength(150)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  slug?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsInt()
  @Min(0)
  bundle_price: number;

  @IsOptional()
  @IsBoolean()
  is_active?: boolean;

  @IsOptional()
  @IsBoolean()
  allow_promo?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  badge_text?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  sort_order?: number;

  @IsOptional()
  @IsDateString()
  start_date?: string | null;

  @IsOptional()
  @IsDateString()
  end_date?: string | null;

  @IsArray()
  @ArrayMinSize(1, { message: 'Bundle minimal berisi 1 jenis varian (total 2 item)' })
  @ValidateNested({ each: true })
  @Type(() => ProductBundleItemDto)
  items: ProductBundleItemDto[];
}

export class UpdateProductBundleDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  name?: string;

  @IsOptional()
  @IsString()
  description?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  bundle_price?: number;

  @IsOptional()
  @IsBoolean()
  is_active?: boolean;

  @IsOptional()
  @IsBoolean()
  allow_promo?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  badge_text?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  sort_order?: number;

  @IsOptional()
  @IsDateString()
  start_date?: string | null;

  @IsOptional()
  @IsDateString()
  end_date?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => ProductBundleItemDto)
  items?: ProductBundleItemDto[];
}

export class ReorderProductBundlesDto {
  @IsArray()
  @IsString({ each: true })
  ordered_ids: string[];
}
