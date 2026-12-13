import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

export class ClaimRefundPromoDto {
  @IsString()
  @IsNotEmpty({ message: 'Verifikasi nomor WhatsApp atau email wajib diisi' })
  verification: string;

  @IsString()
  @IsNotEmpty({ message: 'Alasan atau kendala pengajuan refund wajib diisi' })
  @MaxLength(500, { message: 'Alasan maksimal 500 karakter' })
  reason: string;
}

export class RevealRefundPromoDto {
  @IsString()
  @IsNotEmpty({ message: 'Verifikasi nomor WhatsApp atau email wajib diisi' })
  verification: string;
}

export class ProcessRefundRequestDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}
