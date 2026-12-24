import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export class CollectTrafficEventDto {
  @IsString()
  @MaxLength(64)
  visitor_id: string;

  @IsString()
  @MaxLength(64)
  session_id: string;

  @IsOptional()
  @IsIn(['PAGEVIEW', 'VIEW_PRODUCT', 'BEGIN_CHECKOUT', 'HEARTBEAT'])
  event_type?: 'PAGEVIEW' | 'VIEW_PRODUCT' | 'BEGIN_CHECKOUT' | 'HEARTBEAT';

  @IsString()
  @MaxLength(500)
  path: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  product_slug?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  referrer?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  utm_source?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  utm_medium?: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  utm_campaign?: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  utm_content?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  current_host?: string;
}
