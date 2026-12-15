import { IsEmail, IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class CreateBundlePaymentDto {
  @IsString()
  @IsNotEmpty({ message: 'ID paket bundle wajib diisi' })
  bundle_id: string;

  @IsString()
  @IsNotEmpty({ message: 'Nama pembeli wajib diisi' })
  buyer_name: string;

  @IsEmail({}, { message: 'mohon isi email dengan benar' })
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
}
