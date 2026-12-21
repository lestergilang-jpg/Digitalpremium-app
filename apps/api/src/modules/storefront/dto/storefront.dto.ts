import { Type } from 'class-transformer';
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
  @IsString()
  @MaxLength(120)
  full_name?: string;

  @IsOptional()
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
  @IsString()
  @IsNotEmpty({ message: 'Nama lengkap wajib diisi' })
  buyer_name: string;

  @IsEmail({}, { message: 'Format email tidak valid' })
  @IsNotEmpty()
  buyer_email: string;

  @IsString()
  @IsNotEmpty({ message: 'Nomor WhatsApp wajib diisi' })
  buyer_whatsapp: string;

  @IsIn(['WALLET', 'GATEWAY', 'SPLIT'])
  payment_method: 'WALLET' | 'GATEWAY' | 'SPLIT';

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
