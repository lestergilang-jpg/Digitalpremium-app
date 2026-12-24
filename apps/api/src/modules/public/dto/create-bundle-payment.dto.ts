import { IsBoolean, IsEmail, IsIn, IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { IsAllowedCheckoutEmail } from '../email-domain.util';

export class CreateBundlePaymentDto {
  @IsString()
  @IsNotEmpty({ message: 'ID paket bundle wajib diisi' })
  bundle_id: string;

  @IsString()
  @IsNotEmpty({ message: 'Nama pembeli wajib diisi' })
  buyer_name: string;

  @IsEmail({}, { message: 'mohon isi email dengan benar' })
  @IsAllowedCheckoutEmail()
  @IsNotEmpty({ message: 'Email pembeli wajib diisi' })
  buyer_email: string;

  @IsString()
  @IsNotEmpty({ message: 'Nomor WhatsApp wajib diisi' })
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
  @IsString()
  traffic_session_id?: string;

  @IsOptional()
  @IsString()
  referral_code?: string;

  @IsOptional()
  @IsString()
  traffic_visitor_id?: string;
}
