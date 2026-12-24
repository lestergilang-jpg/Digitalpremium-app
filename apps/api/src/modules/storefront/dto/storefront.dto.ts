import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

export class GoogleIdTokenDto {
  @IsString()
  @IsNotEmpty({ message: 'Google credential token wajib diisi' })
  credential: string;
}

export class ExchangeCodeDto {
  @IsString()
  @IsNotEmpty()
  code: string;
}

export class UpdateCustomerProfileDto {
  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' && value.trim() === ''
      ? undefined
      : typeof value === 'string'
        ? value.trim()
        : value,
  )
  @IsString()
  @MinLength(2, { message: 'Nama tampilan minimal 2 karakter' })
  @MaxLength(120, { message: 'Nama tampilan maksimal 120 karakter' })
  full_name?: string;

  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' && value.trim() === ''
      ? undefined
      : typeof value === 'string'
        ? value.trim()
        : value,
  )
  @IsString()
  @MaxLength(32)
  whatsapp?: string;
}

export class CartItemInputDto {
  @IsIn(['VARIANT', 'BUNDLE'])
  item_type: 'VARIANT' | 'BUNDLE';

  @IsOptional()
  @IsString()
  product_variant_id?: string;

  @IsOptional()
  @IsString()
  product_bundle_id?: string;

  @IsInt()
  @Min(1)
  @Max(20)
  quantity: number;
}

export class MergeCartDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CartItemInputDto)
  items: CartItemInputDto[];
}

export class CreateTopupDto {
  @IsInt()
  @Min(10000, { message: 'Minimal top up saldo adalah Rp 10.000' })
  @Max(10000000, { message: 'Maksimal top up saldo dalam sekali transaksi adalah Rp 10.000.000' })
  amount: number;
}

export class CheckoutCartDto {
  @IsOptional()
  @IsString()
  buyer_name?: string;

  @IsOptional()
  @IsEmail({}, { message: 'Format email tidak valid' })
  buyer_email?: string;

  @IsOptional()
  @IsString()
  buyer_whatsapp?: string;

  @IsOptional()
  @IsString()
  traffic_session_id?: string;

  @IsOptional()
  @IsString()
  referral_code?: string;

  @IsOptional()
  @IsString()
  traffic_visitor_id?: string;

  @IsIn(['WALLET', 'GATEWAY', 'SPLIT'])
  payment_method: 'WALLET' | 'GATEWAY' | 'SPLIT';

  @IsOptional()
  @IsBoolean()
  use_points?: boolean;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  cart_item_ids?: string[];
}

export class CreateProductReviewDto {
  @IsString()
  @IsNotEmpty({ message: 'voucher_id wajib diisi' })
  voucher_id: string;

  @IsInt()
  @Min(1)
  @Max(5)
  rating: number;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  comment?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  quick_tags?: string[];

  @IsOptional()
  @IsBoolean()
  is_anonymous?: boolean;

  @IsOptional()
  @IsIn(['LIFETIME', '7D', '3D'])
  reward_option?: 'LIFETIME' | '7D' | '3D';
}

export class ModerateReviewDto {
  @IsOptional()
  @IsBoolean()
  is_hidden?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  admin_reply?: string;
}
