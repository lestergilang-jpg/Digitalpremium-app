import { IsBoolean, IsEmail, IsIn, IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { IsAllowedCheckoutEmail } from '../email-domain.util';

export class CreatePaymentDto {
  @IsString()
  @IsNotEmpty()
  product_variant_id: string;

  @IsString()
  @IsNotEmpty()
  buyer_name: string;

  @IsEmail({}, { message: 'mohon isi email dengan benar' })
  @IsAllowedCheckoutEmail()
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

  @IsOptional()
  @IsBoolean()
  use_points?: boolean;

  @IsOptional()
  @IsIn(['NEW', 'RENEW_TRANSFER'])
  renewal_mode?: 'NEW' | 'RENEW_TRANSFER';

  @IsOptional()
  @IsString()
  renewal_source_voucher_id?: string;

  @IsOptional()
  @IsString()
  traffic_session_id?: string;

  @IsOptional()
  @IsString()
  referral_code?: string;

  @IsOptional()
  @IsString()
  traffic_visitor_id?: string;
}
