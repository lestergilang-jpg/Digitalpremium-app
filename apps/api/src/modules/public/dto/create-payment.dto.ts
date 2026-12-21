import { IsEmail, IsIn, IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class CreatePaymentDto {
  @IsString()
  @IsNotEmpty()
  product_variant_id: string;

  @IsString()
  @IsNotEmpty()
  buyer_name: string;

  @IsEmail({}, { message: 'mohon isi email dengan benar' })
  @IsNotEmpty()
  buyer_email: string;

  @IsString()
  @IsNotEmpty()
  buyer_whatsapp: string;

  @IsString()
  @IsOptional()
  promo_code?: string;

  @IsString()
  @IsOptional()
  flash_sale_item_id?: string;

  @IsOptional()
  @IsIn(['WALLET', 'GATEWAY'])
  payment_method?: 'WALLET' | 'GATEWAY';
}
